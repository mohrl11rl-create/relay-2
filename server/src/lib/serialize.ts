/** Database rows -> public API shapes. Never return raw user rows (they hold password hashes). */
import { query } from '../db.js';
import { signedFileUrl } from './tokens.js';
import { presenceOf } from '../realtime/presence.js';

export const publicUser = (u: any) => ({
  id: u.id as string,
  username: u.username as string,
  displayName: u.display_name as string,
  avatarUrl: u.avatar_id ? signedFileUrl(u.avatar_id) : null,
  bio: (u.bio ?? '') as string,
  pronouns: (u.pronouns ?? '') as string,
  customStatus: (u.custom_status ?? '') as string,
  accentColor: (u.accent_color ?? null) as string | null,
  bannerColor: (u.banner_color ?? null) as string | null,
  bannerUrl: u.banner_id ? signedFileUrl(u.banner_id) : null,
  presence: presenceOf(u.id, u.status),
});

export async function loadMessages(ids: string[]) {
  if (!ids.length) return [];
  const [rows, files, reactions] = await Promise.all([
    query(
      `SELECT m.*, u.username, u.display_name, u.avatar_id, u.status, u.bio,
              u.pronouns, u.custom_status, u.accent_color, u.banner_color, u.banner_id,
              p.content AS reply_content, pu.display_name AS reply_author
         FROM messages m
         JOIN users u ON u.id = m.author_id
         LEFT JOIN messages p ON p.id = m.reply_to_id
         LEFT JOIN users pu ON pu.id = p.author_id
        WHERE m.id = ANY($1::bigint[]) ORDER BY m.id`, [ids]),
    query('SELECT id, message_id, name, mime, size FROM attachments WHERE message_id = ANY($1::bigint[]) ORDER BY created_at', [ids]),
    query(
      `SELECT message_id, emoji, array_agg(user_id ORDER BY created_at) AS user_ids
         FROM reactions WHERE message_id = ANY($1::bigint[])
        GROUP BY message_id, emoji ORDER BY min(created_at)`, [ids]),
  ]);
  return rows.map((m) => ({
    id: m.id as string,
    channelId: m.channel_id as string,
    author: publicUser({ ...m, id: m.author_id }),
    content: m.content as string,
    createdAt: m.created_at as Date,
    editedAt: m.edited_at as Date | null,
    replyTo: m.reply_to_id ? { id: m.reply_to_id, author: m.reply_author, content: String(m.reply_content).slice(0, 120) } : null,
    attachments: files.filter((f) => f.message_id === m.id).map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, url: signedFileUrl(f.id) })),
    reactions: reactions.filter((r) => r.message_id === m.id).map((r) => ({ emoji: r.emoji, userIds: r.user_ids })),
  }));
}
