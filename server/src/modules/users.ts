import { z } from 'zod';
import { one, query } from '../db.js';
import { notFound } from '../lib/errors.js';
import { route } from '../lib/route.js';
import { publicUser } from '../lib/serialize.js';
import { broadcastPresence } from '../realtime/io.js';

export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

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
    pronouns: z.string().trim().max(40).optional(),
    customStatus: z.string().trim().max(80).optional(),
    // Strict hex only: these values end up in CSS. null restores the default.
    accentColor: hexColor.nullable().optional(),
    bannerColor: hexColor.nullable().optional(),
  }),
  handler: async ({ userId, body }) => {
    // Only the fields that were sent are changed. Column names come from this fixed map, never from input.
    const columns = {
      displayName: 'display_name', bio: 'bio', status: 'status', pronouns: 'pronouns',
      customStatus: 'custom_status', accentColor: 'accent_color', bannerColor: 'banner_color',
    } as const;
    const keys = (Object.keys(columns) as (keyof typeof columns)[]).filter((k) => body[k] !== undefined);
    const u = keys.length
      ? await one(`UPDATE users SET ${keys.map((k, i) => `${columns[k]} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
          [userId, ...keys.map((k) => body[k])])
      : await one('SELECT * FROM users WHERE id = $1', [userId]);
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

route({
  method: 'get', path: '/users/:userId/profile', summary: 'Public profile and servers we share',
  handler: async ({ userId, params }) => {
    const u = await one('SELECT * FROM users WHERE id = $1', [params.userId]);
    if (!u) throw notFound('User not found');
    const mutualServers = await query(
      `SELECT s.id, s.name FROM servers s
         JOIN server_members a ON a.server_id = s.id AND a.user_id = $1
         JOIN server_members b ON b.server_id = s.id AND b.user_id = $2
        ORDER BY s.name`, [userId, params.userId]);
    return { ...publicUser(u), createdAt: u.created_at, mutualServers };
  },
});
