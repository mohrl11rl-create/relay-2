import { one, query } from '../db.js';
import { forbidden, notFound } from './errors.js';

export const Perm = {
  VIEW_CHANNELS: 1 << 0,
  SEND_MESSAGES: 1 << 1,
  ATTACH_FILES: 1 << 2,
  ADD_REACTIONS: 1 << 3,
  CONNECT_VOICE: 1 << 4,
  MENTION_EVERYONE: 1 << 5,
  MANAGE_MESSAGES: 1 << 6,
  MANAGE_CHANNELS: 1 << 7,
  MANAGE_ROLES: 1 << 8,
  MANAGE_SERVER: 1 << 9,
  KICK_MEMBERS: 1 << 10,
  ADMINISTRATOR: 1 << 11,
} as const;

export const ALL_PERMS = Object.values(Perm).reduce((a, b) => a | b, 0);
export const DEFAULT_PERMS = Perm.VIEW_CHANNELS | Perm.SEND_MESSAGES | Perm.ATTACH_FILES | Perm.ADD_REACTIONS | Perm.CONNECT_VOICE;
const DM_PERMS = DEFAULT_PERMS;

export interface Access { isOwner: boolean; perms: number; topPosition: number }

/** Non-members get 404 so that private server ids are not confirmed to exist. */
export async function serverAccess(userId: string, serverId: string, required = 0): Promise<Access> {
  const row = await one(
    `SELECT s.owner_id = $1 AS is_owner,
            COALESCE(bit_or(r.permissions), 0) AS perms,
            COALESCE(max(r.position), 0) AS top
       FROM server_members m
       JOIN servers s ON s.id = m.server_id
       LEFT JOIN roles r ON r.server_id = s.id AND (r.is_default OR EXISTS (
            SELECT 1 FROM member_roles mr WHERE mr.role_id = r.id AND mr.user_id = m.user_id))
      WHERE m.user_id = $1 AND m.server_id = $2
      GROUP BY s.owner_id`,
    [userId, serverId],
  );
  if (!row) throw notFound('Server not found');
  const full = row.is_owner || (row.perms & Perm.ADMINISTRATOR) !== 0;
  const access: Access = { isOwner: row.is_owner, perms: full ? ALL_PERMS : row.perms, topPosition: row.is_owner ? Number.MAX_SAFE_INTEGER : row.top };
  if ((access.perms & required) !== required) throw forbidden();
  return access;
}

export interface ChannelRow { id: string; server_id: string | null; type: 'text' | 'voice' | 'dm'; name: string }

export async function channelAccess(userId: string, channelId: string, required = 0) {
  const channel = await one<ChannelRow>('SELECT id, server_id, type, name FROM channels WHERE id = $1', [channelId]);
  if (!channel) throw notFound('Channel not found');
  let perms: number;
  if (channel.type === 'dm') {
    const member = await one('SELECT 1 FROM dm_members WHERE channel_id = $1 AND user_id = $2', [channelId, userId]);
    if (!member) throw notFound('Channel not found');
    perms = DM_PERMS;
  } else {
    perms = (await serverAccess(userId, channel.server_id!, Perm.VIEW_CHANNELS)).perms;
  }
  if ((perms & required) !== required) throw forbidden();
  return { channel, perms };
}

/** Every channel the user may read. Used for socket rooms and search scoping. */
export async function visibleChannelIds(userId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `SELECT channel_id AS id FROM dm_members WHERE user_id = $1
     UNION
     SELECT c.id FROM channels c
       JOIN servers s ON s.id = c.server_id
       JOIN server_members m ON m.server_id = s.id AND m.user_id = $1
      WHERE s.owner_id = $1 OR EXISTS (
        SELECT 1 FROM roles r
         WHERE r.server_id = s.id AND (r.permissions & $2) <> 0
           AND (r.is_default OR EXISTS (SELECT 1 FROM member_roles mr WHERE mr.role_id = r.id AND mr.user_id = $1)))`,
    [userId, Perm.VIEW_CHANNELS | Perm.ADMINISTRATOR],
  );
  return rows.map((r) => r.id);
}
