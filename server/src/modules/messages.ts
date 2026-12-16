/** Messages, reactions, direct messages, search and notifications. */
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, query, transaction } from '../db.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { channelAccess, Perm, visibleChannelIds } from '../lib/permissions.js';
import { route } from '../lib/route.js';
import { loadMessages, publicUser } from '../lib/serialize.js';
import { syncRooms, toChannel, toUser } from '../realtime/io.js';
import { likePattern } from './users.js';

const sendLimit = rateLimit({ windowMs: 10_000, limit: 15, keyGenerator: (req) => req.userId!, skip: () => config.NODE_ENV === 'test', message: { error: 'You are sending messages too quickly' } });

async function messageAccess(userId: string, messageId: string) {
  const msg = await one('SELECT * FROM messages WHERE id = $1', [messageId]);
  if (!msg) throw notFound('Message not found');
  return { msg, ...(await channelAccess(userId, msg.channel_id)) };
}

async function broadcastUpdate(messageId: string) {
  const [m] = await loadMessages([messageId]);
  if (m) toChannel(m.channelId, 'message:update', m);
  return m;
}

/** Creates notifications for DMs, replies and @mentions (only for people who can read the channel). */
async function notify(message: Awaited<ReturnType<typeof loadMessages>>[number], channel: { id: string; server_id: string | null }, perms: number, replyAuthor?: string) {
  const targets = new Map<string, 'dm' | 'reply' | 'mention'>();
  if (!channel.server_id) {
    for (const r of await query('SELECT user_id FROM dm_members WHERE channel_id = $1', [channel.id])) targets.set(r.user_id, 'dm');
  } else {
    const names = [...message.content.matchAll(/(?<![\w@])@(\w{3,32})/g)].map((m) => m[1].toLowerCase());
    if (names.length) {
      const everyone = names.includes('everyone') && (perms & Perm.MENTION_EVERYONE) !== 0;
      const rows = await query(
        `SELECT u.id FROM server_members m JOIN users u ON u.id = m.user_id
          WHERE m.server_id = $1 AND ($3 OR lower(u.username::text) = ANY($2)) LIMIT 500`, [channel.server_id, names, everyone]);
      for (const r of rows) targets.set(r.id, 'mention');
    }
  }
  if (replyAuthor) targets.set(replyAuthor, 'reply');
  targets.delete(message.author.id);
  for (const [userId, type] of targets) {
    try { await channelAccess(userId, channel.id); } catch { continue; }
    const n = await one('INSERT INTO notifications (user_id, type, message_id) VALUES ($1,$2,$3) RETURNING id, type, created_at AS "createdAt"', [userId, type, message.id]);
    toUser(userId, 'notification:new', { ...n, read: false, message });
  }
}

route({
  method: 'get', path: '/channels/:channelId/messages', summary: 'Message history, newest page first (cursor: before)',
  query: z.object({ before: z.string().regex(/^\d{1,18}$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
  handler: async ({ userId, params: { channelId }, query: q }) => {
    await channelAccess(userId, channelId);
    const ids = await query<{ id: string }>(
      'SELECT id FROM messages WHERE channel_id = $1 AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $3',
      [channelId, q.before ?? null, q.limit]);
    return loadMessages(ids.map((r) => r.id));
  },
});

route({
  method: 'post', path: '/channels/:channelId/messages', summary: 'Send a message or reply', use: [sendLimit],
  body: z.object({
    content: z.string().trim().max(4000).default(''),
    replyToId: z.string().regex(/^\d{1,18}$/).optional(),
    attachmentIds: z.array(z.uuid()).max(5).default([]),
  }).refine((b) => b.content || b.attachmentIds.length, 'Message is empty'),
  handler: async ({ userId, params: { channelId }, body }) => {
    const { channel, perms } = await channelAccess(userId, channelId, Perm.SEND_MESSAGES);
    if (channel.type === 'voice') throw badRequest('Voice channels have no text chat');
    if (body.attachmentIds.length && !(perms & Perm.ATTACH_FILES)) throw forbidden('You cannot attach files here');

    let replyAuthor: string | undefined;
    if (body.replyToId) {
      const parent = await one('SELECT author_id FROM messages WHERE id = $1 AND channel_id = $2', [body.replyToId, channelId]);
      if (!parent) throw badRequest('Reply target is not in this channel');
      replyAuthor = parent.author_id;
    }
    const id = await transaction(async (c) => {
      const { rows } = await c.query('INSERT INTO messages (channel_id, author_id, content, reply_to_id) VALUES ($1,$2,$3,$4) RETURNING id',
        [channelId, userId, body.content, body.replyToId ?? null]);
      if (body.attachmentIds.length) {
        // Only your own, not-yet-used uploads can be attached.
        const res = await c.query(
          'UPDATE attachments SET message_id = $1 WHERE id = ANY($2::uuid[]) AND uploader_id = $3 AND message_id IS NULL AND NOT is_avatar',
          [rows[0].id, body.attachmentIds, userId]);
        if (res.rowCount !== body.attachmentIds.length) throw badRequest('Invalid attachment');
      }
      return rows[0].id as string;
    });
    const [message] = await loadMessages([id]);
    toChannel(channelId, 'message:new', message);
    await notify(message, channel, perms, replyAuthor);
    return message;
  },
});

route({
  method: 'patch', path: '/messages/:messageId', summary: 'Edit my message', body: z.object({ content: z.string().trim().min(1).max(4000) }),
  handler: async ({ userId, params: { messageId }, body }) => {
    const { msg, perms } = await messageAccess(userId, messageId);
    if (msg.author_id !== userId || !(perms & Perm.SEND_MESSAGES)) throw forbidden('You can only edit your own messages');
    await query('UPDATE messages SET content = $2, edited_at = now() WHERE id = $1', [messageId, body.content]);
    return broadcastUpdate(messageId);
  },
});

route({
  method: 'delete', path: '/messages/:messageId', summary: 'Delete a message (author or moderator)',
  handler: async ({ userId, params: { messageId } }) => {
    const { msg, perms } = await messageAccess(userId, messageId);
    if (msg.author_id !== userId && !(perms & Perm.MANAGE_MESSAGES)) throw forbidden();
    await query('DELETE FROM messages WHERE id = $1', [messageId]);
    toChannel(msg.channel_id, 'message:delete', { id: messageId, channelId: msg.channel_id });
  },
});

const emojiParam = z.string().max(16).regex(/^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u, 'Not an emoji');
for (const method of ['put', 'delete'] as const) {
  route({
    method, path: '/messages/:messageId/reactions/:emoji', summary: method === 'put' ? 'Add a reaction' : 'Remove my reaction',
    handler: async ({ userId, params }) => {
      const emoji = emojiParam.parse(params.emoji);
      const { perms } = await messageAccess(userId, params.messageId);
      if (method === 'put') {
        if (!(perms & Perm.ADD_REACTIONS)) throw forbidden();
        const count = await one('SELECT count(DISTINCT emoji)::int AS n FROM reactions WHERE message_id = $1 AND emoji <> $2', [params.messageId, emoji]);
        if (count.n >= 20) throw badRequest('Too many different reactions');
        await query('INSERT INTO reactions (message_id, user_id, emoji) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [params.messageId, userId, emoji]);
      } else {
        await query('DELETE FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3', [params.messageId, userId, emoji]);
      }
      await broadcastUpdate(params.messageId);
    },
  });
}

route({
  method: 'get', path: '/dms', summary: 'My direct message conversations',
  handler: async ({ userId }) => {
    const rows = await query(
      `SELECT c.id AS channel_id, u.* FROM dm_members me
         JOIN channels c ON c.id = me.channel_id
         JOIN dm_members them ON them.channel_id = c.id AND them.user_id <> $1
         JOIN users u ON u.id = them.user_id
        WHERE me.user_id = $1
        ORDER BY (SELECT max(id) FROM messages WHERE channel_id = c.id) DESC NULLS LAST`, [userId]);
    return rows.map((r) => ({ id: r.channel_id, user: publicUser(r) }));
  },
});

route({
  method: 'post', path: '/dms', summary: 'Open (or reuse) a direct message', body: z.object({ userId: z.uuid() }),
  handler: async ({ userId, body }) => {
    if (body.userId === userId) throw badRequest('You cannot message yourself');
    const other = await one('SELECT * FROM users WHERE id = $1', [body.userId]);
    if (!other) throw notFound('User not found');
    const key = [userId, body.userId].sort().join(':');
    const id = await transaction(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO channels (type, dm_key) VALUES ('dm', $1) ON CONFLICT (dm_key) DO UPDATE SET dm_key = EXCLUDED.dm_key RETURNING id`, [key]);
      await c.query('INSERT INTO dm_members (channel_id, user_id) VALUES ($1,$2), ($1,$3) ON CONFLICT DO NOTHING', [rows[0].id, userId, body.userId]);
      return rows[0].id as string;
    });
    await Promise.all([syncRooms(userId), syncRooms(body.userId)]);
    toUser(body.userId, 'dm:changed', {});
    return { id, user: publicUser(other) };
  },
});

route({
  method: 'get', path: '/search/messages', summary: 'Search messages I can read',
  query: z.object({ q: z.string().trim().min(2).max(100), channelId: z.uuid().optional(), serverId: z.uuid().optional() }),
  handler: async ({ userId, query: q }) => {
    const visible = await visibleChannelIds(userId); // permission filter happens before searching
    const rows = await query<{ id: string }>(
      `SELECT m.id FROM messages m JOIN channels c ON c.id = m.channel_id
        WHERE m.channel_id = ANY($1::uuid[]) AND m.content ILIKE $2
          AND ($3::uuid IS NULL OR m.channel_id = $3) AND ($4::uuid IS NULL OR c.server_id = $4)
        ORDER BY m.id DESC LIMIT 30`,
      [visible, likePattern(q.q), q.channelId ?? null, q.serverId ?? null]);
    return (await loadMessages(rows.map((r) => r.id))).reverse();
  },
});

route({
  method: 'get', path: '/notifications', summary: 'My latest notifications',
  handler: async ({ userId }) => {
    const visible = await visibleChannelIds(userId); // hide content from channels I lost access to
    const rows = await query(
      `SELECT n.id, n.type, n.created_at AS "createdAt", n.read_at IS NOT NULL AS read, n.message_id
         FROM notifications n JOIN messages m ON m.id = n.message_id
        WHERE n.user_id = $1 AND m.channel_id = ANY($2::uuid[]) ORDER BY n.id DESC LIMIT 30`, [userId, visible]);
    const messages = await loadMessages(rows.map((r) => r.message_id));
    return rows.map(({ message_id, ...n }) => ({ ...n, message: messages.find((m) => m.id === message_id) }));
  },
});

route({
  method: 'post', path: '/notifications/read', summary: 'Mark all notifications read',
  handler: async ({ userId }) => { await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [userId]); },
});
