/** Servers, invites, membership, roles and channels. */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { one, query, transaction } from '../db.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { ALL_PERMS, DEFAULT_PERMS, Perm, serverAccess, channelAccess } from '../lib/permissions.js';
import { route } from '../lib/route.js';
import { publicUser } from '../lib/serialize.js';
import { serverChanged, syncRooms, toUser } from '../realtime/io.js';

const name = z.string().trim().min(1).max(50);
const inviteCode = () => randomBytes(9).toString('base64url');
const channelName = z.string().trim().min(1).max(32);
const slug = (type: string, n: string) => (type === 'text' ? n.toLowerCase().replace(/\s+/g, '-') : n);

route({
  method: 'get', path: '/servers', summary: 'Servers I belong to',
  handler: async ({ userId }) => query(
    `SELECT s.id, s.name, s.owner_id AS "ownerId" FROM servers s
       JOIN server_members m ON m.server_id = s.id WHERE m.user_id = $1 ORDER BY m.joined_at`, [userId]),
});

route({
  method: 'post', path: '/servers', summary: 'Create a server with default channels', body: z.object({ name }),
  handler: async ({ userId, body }) => {
    const server = await transaction(async (c) => {
      const s = (await c.query('INSERT INTO servers (name, owner_id, invite_code) VALUES ($1,$2,$3) RETURNING id, name, owner_id AS "ownerId"',
        [body.name, userId, inviteCode()])).rows[0];
      await c.query('INSERT INTO server_members (server_id, user_id) VALUES ($1,$2)', [s.id, userId]);
      await c.query(`INSERT INTO roles (server_id, name, permissions, position, is_default) VALUES ($1,'@everyone',$2,0,true)`, [s.id, DEFAULT_PERMS]);
      await c.query(`INSERT INTO channels (server_id, type, name) VALUES ($1,'text','general'), ($1,'voice','Lounge')`, [s.id]);
      return s;
    });
    await syncRooms(userId);
    return server;
  },
});

route({
  method: 'get', path: '/servers/:serverId', summary: 'Channels, roles, members and my permissions',
  handler: async ({ userId, params: { serverId } }) => {
    const access = await serverAccess(userId, serverId);
    const [server, channels, roles, members] = await Promise.all([
      one('SELECT id, name, owner_id AS "ownerId", invite_code AS "inviteCode" FROM servers WHERE id = $1', [serverId]),
      access.perms & Perm.VIEW_CHANNELS
        ? query(`SELECT id, server_id AS "serverId", type, name FROM channels WHERE server_id = $1 ORDER BY type, created_at, name`, [serverId])
        : [],
      query('SELECT id, name, color, permissions, position, is_default AS "isDefault" FROM roles WHERE server_id = $1 ORDER BY position DESC', [serverId]),
      query(
        `SELECT u.*, ARRAY(SELECT role_id FROM member_roles mr WHERE mr.server_id = m.server_id AND mr.user_id = u.id) AS role_ids
           FROM server_members m JOIN users u ON u.id = m.user_id WHERE m.server_id = $1 ORDER BY u.display_name`, [serverId]),
    ]);
    return {
      ...server, channels, roles,
      members: members.map((m) => ({ ...publicUser(m), roleIds: m.role_ids })),
      myPermissions: access.perms,
      myTopPosition: access.isOwner ? 1_000_000 : access.topPosition,
    };
  },
});

route({
  method: 'patch', path: '/servers/:serverId', summary: 'Rename a server', body: z.object({ name }),
  handler: async ({ userId, params: { serverId }, body }) => {
    await serverAccess(userId, serverId, Perm.MANAGE_SERVER);
    await query('UPDATE servers SET name = $2 WHERE id = $1', [serverId, body.name]);
    await serverChanged(serverId);
  },
});

route({
  method: 'delete', path: '/servers/:serverId', summary: 'Delete a server (owner only)',
  handler: async ({ userId, params: { serverId } }) => {
    if (!(await serverAccess(userId, serverId)).isOwner) throw forbidden('Only the owner can delete a server');
    const members = await query<{ user_id: string }>('SELECT user_id FROM server_members WHERE server_id = $1', [serverId]);
    await query('DELETE FROM servers WHERE id = $1', [serverId]);
    for (const m of members) { await syncRooms(m.user_id); toUser(m.user_id, 'server:changed', { serverId }); }
  },
});

route({
  method: 'post', path: '/servers/:serverId/invite', summary: 'Replace the invite code',
  handler: async ({ userId, params: { serverId } }) => {
    await serverAccess(userId, serverId, Perm.MANAGE_SERVER);
    const row = await one('UPDATE servers SET invite_code = $2 WHERE id = $1 RETURNING invite_code AS "inviteCode"', [serverId, inviteCode()]);
    await serverChanged(serverId);
    return row;
  },
});

route({
  method: 'post', path: '/invites/join', summary: 'Join a server with an invite code', body: z.object({ code: z.string().trim().min(1).max(32) }),
  handler: async ({ userId, body }) => {
    const server = await one('SELECT id, name, owner_id AS "ownerId" FROM servers WHERE invite_code = $1', [body.code]);
    if (!server) throw notFound('Invite code not found');
    await query('INSERT INTO server_members (server_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [server.id, userId]);
    await serverChanged(server.id);
    return server;
  },
});

async function removeMember(serverId: string, userId: string) {
  await query('DELETE FROM server_members WHERE server_id = $1 AND user_id = $2', [serverId, userId]);
  await serverChanged(serverId, [userId]);
}

route({
  method: 'delete', path: '/servers/:serverId/membership', summary: 'Leave a server',
  handler: async ({ userId, params: { serverId } }) => {
    if ((await serverAccess(userId, serverId)).isOwner) throw badRequest('Owners must delete the server instead of leaving');
    await removeMember(serverId, userId);
  },
});

route({
  method: 'delete', path: '/servers/:serverId/members/:userId', summary: 'Kick a member',
  handler: async ({ userId, params }) => {
    const me = await serverAccess(userId, params.serverId, Perm.KICK_MEMBERS);
    const target = await serverAccess(params.userId, params.serverId);
    if (target.isOwner || target.topPosition >= me.topPosition) throw forbidden('That member ranks at or above you');
    await removeMember(params.serverId, params.userId);
  },
});

/* ---------- Roles. Rule: you can only manage what ranks below you, and only grant what you hold. ---------- */
const roleBody = z.object({
  name: z.string().trim().min(1).max(32),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  permissions: z.number().int().min(0).max(ALL_PERMS),
  position: z.number().int().min(1).max(100),
});

async function editableRole(userId: string, serverId: string, roleId: string) {
  const me = await serverAccess(userId, serverId, Perm.MANAGE_ROLES);
  const role = await one('SELECT * FROM roles WHERE id = $1 AND server_id = $2', [roleId, serverId]);
  if (!role) throw notFound('Role not found');
  if (!me.isOwner && role.position >= me.topPosition) throw forbidden('That role ranks at or above yours');
  return { me, role };
}
function assertGrantable(me: { perms: number; topPosition: number; isOwner: boolean }, perms = 0, position = 0) {
  if (perms & ~me.perms) throw forbidden('You cannot grant permissions you do not have');
  if (!me.isOwner && position >= me.topPosition) throw forbidden('Position must be below your highest role');
}

route({
  method: 'post', path: '/servers/:serverId/roles', summary: 'Create a role', body: roleBody,
  handler: async ({ userId, params: { serverId }, body }) => {
    assertGrantable(await serverAccess(userId, serverId, Perm.MANAGE_ROLES), body.permissions, body.position);
    const role = await one('INSERT INTO roles (server_id, name, color, permissions, position) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [serverId, body.name, body.color, body.permissions, body.position]);
    await serverChanged(serverId);
    return role;
  },
});

route({
  method: 'patch', path: '/servers/:serverId/roles/:roleId', summary: 'Edit a role', body: roleBody.partial(),
  handler: async ({ userId, params, body }) => {
    const { me, role } = await editableRole(userId, params.serverId, params.roleId);
    // Only newly added bits need to be held by the editor.
    assertGrantable(me, (body.permissions ?? 0) & ~role.permissions, body.position);
    const fixed = role.is_default;
    await query('UPDATE roles SET name = $2, color = $3, permissions = $4, position = $5 WHERE id = $1',
      [role.id, fixed ? role.name : body.name ?? role.name, body.color ?? role.color, body.permissions ?? role.permissions, fixed ? 0 : body.position ?? role.position]);
    await serverChanged(params.serverId);
  },
});

route({
  method: 'delete', path: '/servers/:serverId/roles/:roleId', summary: 'Delete a role',
  handler: async ({ userId, params }) => {
    const { role } = await editableRole(userId, params.serverId, params.roleId);
    if (role.is_default) throw badRequest('@everyone cannot be deleted');
    await query('DELETE FROM roles WHERE id = $1', [role.id]);
    await serverChanged(params.serverId);
  },
});

for (const method of ['put', 'delete'] as const) {
  route({
    method, path: '/servers/:serverId/members/:userId/roles/:roleId', summary: method === 'put' ? 'Assign a role' : 'Remove a role',
    handler: async ({ userId, params }) => {
      const { me, role } = await editableRole(userId, params.serverId, params.roleId);
      if (role.is_default) throw badRequest('@everyone applies to all members');
      if (method === 'put') assertGrantable(me, role.permissions);
      await serverAccess(params.userId, params.serverId); // target must be a member
      const sql = method === 'put'
        ? 'INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING'
        : 'DELETE FROM member_roles WHERE server_id = $1 AND user_id = $2 AND role_id = $3';
      await query(sql, [params.serverId, params.userId, params.roleId]);
      await serverChanged(params.serverId);
    },
  });
}

/* ---------- Channels ---------- */
route({
  method: 'post', path: '/servers/:serverId/channels', summary: 'Create a text or voice channel',
  body: z.object({ name: channelName, type: z.enum(['text', 'voice']) }),
  handler: async ({ userId, params: { serverId }, body }) => {
    await serverAccess(userId, serverId, Perm.MANAGE_CHANNELS);
    const channel = await one('INSERT INTO channels (server_id, type, name) VALUES ($1,$2,$3) RETURNING id, server_id AS "serverId", type, name',
      [serverId, body.type, slug(body.type, body.name)]);
    await serverChanged(serverId);
    return channel;
  },
});

async function manageableChannel(userId: string, channelId: string) {
  const { channel } = await channelAccess(userId, channelId);
  if (!channel.server_id) throw forbidden('Direct messages cannot be changed');
  await serverAccess(userId, channel.server_id, Perm.MANAGE_CHANNELS);
  return channel;
}

route({
  method: 'patch', path: '/channels/:channelId', summary: 'Rename a channel', body: z.object({ name: channelName }),
  handler: async ({ userId, params: { channelId }, body }) => {
    const ch = await manageableChannel(userId, channelId);
    await query('UPDATE channels SET name = $2 WHERE id = $1', [channelId, slug(ch.type, body.name)]);
    await serverChanged(ch.server_id!);
  },
});

route({
  method: 'delete', path: '/channels/:channelId', summary: 'Delete a channel',
  handler: async ({ userId, params: { channelId } }) => {
    const ch = await manageableChannel(userId, channelId);
    await query('DELETE FROM channels WHERE id = $1', [channelId]);
    await serverChanged(ch.server_id!);
  },
});
