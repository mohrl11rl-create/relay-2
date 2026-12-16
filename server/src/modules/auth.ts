import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, query } from '../db.js';
import { conflict, unauthorized } from '../lib/errors.js';
import { route } from '../lib/route.js';
import { publicUser } from '../lib/serialize.js';
import { hashToken, newOpaqueToken, signAccessToken } from '../lib/tokens.js';

const COOKIE = 'refresh_token';
const REFRESH_DAYS = 30;
const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: config.COOKIE_SECURE === 'true', path: '/api/auth' };
const limiter = rateLimit({ windowMs: 60_000, limit: 10, skip: () => config.NODE_ENV === 'test', message: { error: 'Too many attempts, wait a minute' } });

// bcrypt only reads the first 72 bytes, so longer passwords are rejected rather than truncated.
const password = z.string().min(8).refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long');
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', 12);

async function startSession(res: Response, user: any, familyId: string = randomUUID()) {
  const refresh = newOpaqueToken();
  await query(
    `INSERT INTO refresh_tokens (token_hash, user_id, family_id, expires_at) VALUES ($1,$2,$3, now() + make_interval(days => $4))`,
    [hashToken(refresh), user.id, familyId, REFRESH_DAYS]);
  res.cookie(COOKIE, refresh, { ...cookieOptions, maxAge: REFRESH_DAYS * 86_400_000 });
  return { accessToken: signAccessToken(user.id), user: { ...publicUser(user), email: user.email, status: user.status } };
}

route({
  method: 'post', path: '/auth/register', summary: 'Create an account', public: true, use: [limiter],
  body: z.object({
    email: z.email().max(254),
    username: z.string().regex(/^[a-zA-Z0-9_]{3,32}$/, '3-32 letters, numbers or underscores'),
    displayName: z.string().trim().min(1).max(32).optional(),
    password,
  }),
  handler: async ({ res, body }) => {
    const hash = await bcrypt.hash(body.password, 12);
    const user = await one(
      `INSERT INTO users (email, username, display_name, password_hash) VALUES ($1,$2,$3,$4)
       ON CONFLICT DO NOTHING RETURNING *`,
      [body.email, body.username, body.displayName ?? body.username, hash]);
    if (!user) throw conflict('Email or username is already taken');
    return startSession(res, user);
  },
});

route({
  method: 'post', path: '/auth/login', summary: 'Log in', public: true, use: [limiter],
  body: z.object({ email: z.string().max(254), password: z.string().max(200) }),
  handler: async ({ res, body }) => {
    const user = await one('SELECT * FROM users WHERE email = $1', [body.email]);
    // Always run bcrypt so response time does not reveal whether the email exists.
    const ok = await bcrypt.compare(body.password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok) throw unauthorized('Wrong email or password');
    return startSession(res, user);
  },
});

route({
  method: 'post', path: '/auth/refresh', summary: 'Rotate the refresh cookie and get a new access token', public: true,
  handler: async ({ req, res }) => {
    const token: string | undefined = req.cookies?.[COOKIE];
    if (!token) throw unauthorized();
    const hash = hashToken(token);
    // Atomic claim: only one request can ever consume a given token.
    const claimed = await one(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING user_id, family_id`, [hash]);
    if (!claimed) {
      // A revoked token being replayed suggests theft: end the whole session family.
      await query(`UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND family_id =
                     (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`, [hash]);
      res.clearCookie(COOKIE, cookieOptions);
      throw unauthorized('Session expired');
    }
    const user = await one('SELECT * FROM users WHERE id = $1', [claimed.user_id]);
    return startSession(res, user, claimed.family_id);
  },
});

route({
  method: 'post', path: '/auth/logout', summary: 'Revoke the session', public: true,
  handler: async ({ req, res }) => {
    const token: string | undefined = req.cookies?.[COOKIE];
    if (token) {
      await query(`UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND family_id =
                     (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`, [hashToken(token)]);
    }
    res.clearCookie(COOKIE, cookieOptions);
  },
});
