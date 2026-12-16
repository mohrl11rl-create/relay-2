import { z } from 'zod';
import { one, query } from '../db.js';
import { notFound } from '../lib/errors.js';
import { route } from '../lib/route.js';
import { publicUser } from '../lib/serialize.js';
import { broadcastPresence } from '../realtime/io.js';

export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

route({
  method: 'get', path: '/auth/me', summary: 'Current user',
  handler: async ({ userId }) => {
    const u = await one('SELECT * FROM users WHERE id = $1', [userId]);
    if (!u) throw notFound();
    return { ...publicUser(u), email: u.email, status: u.status };
  },
});

route({
  method: 'patch', path: '/users/me', summary: 'Update profile and status',
  body: z.object({
    displayName: z.string().trim().min(1).max(32).optional(),
    bio: z.string().max(190).optional(),
    status: z.enum(['online', 'idle', 'dnd', 'invisible']).optional(),
  }),
  handler: async ({ userId, body }) => {
    const u = await one(
      `UPDATE users SET display_name = COALESCE($2, display_name), bio = COALESCE($3, bio), status = COALESCE($4, status)
        WHERE id = $1 RETURNING *`, [userId, body.displayName, body.bio, body.status]);
    await broadcastPresence(userId, true);
    return { ...publicUser(u), email: u.email, status: u.status };
  },
});

route({
  method: 'get', path: '/users/search', summary: 'Find users by name',
  query: z.object({ q: z.string().trim().min(2).max(32) }),
  handler: async ({ userId, query: q }) => {
    const rows = await query(
      `SELECT * FROM users WHERE id <> $1 AND (username::text ILIKE $2 OR display_name ILIKE $2) ORDER BY username LIMIT 20`,
      [userId, likePattern(q.q)]);
    return rows.map(publicUser);
  },
});
