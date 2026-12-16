/**
 * Socket.io is mostly server -> client. All writes go through REST so there is
 * exactly one validated, rate-limited path into the database. Sockets accept only
 * ephemeral events: typing and voice signalling.
 */
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { z } from 'zod';
import { config } from '../config.js';
import { one, query } from '../db.js';
import { channelAccess, Perm, visibleChannelIds } from '../lib/permissions.js';
import { verifyAccessToken } from '../lib/tokens.js';
import { addConnection, presenceOf, removeConnection } from './presence.js';
import { joinVoice, leaveVoice, relaySignal, sendVoiceState } from './voice.js';

let io: Server | undefined;

export const toChannel = (channelId: string, event: string, data: unknown) => io?.to(`channel:${channelId}`).emit(event, data);
export const toUser = (userId: string, event: string, data: unknown) => io?.to(`user:${userId}`).emit(event, data);

/** Recompute a user's rooms after any membership or permission change. */
export async function syncRooms(userId: string) {
  if (!io) return;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  if (!sockets.length) return;
  const allowed = new Set((await visibleChannelIds(userId)).map((id) => `channel:${id}`));
  for (const s of sockets) {
    for (const room of s.rooms) {
      if (room.startsWith('channel:') && !allowed.has(room)) s.leave(room);
    }
    s.join([...allowed]);
    const voice = s.data.voiceChannel as string | undefined;
    if (voice && !allowed.has(`channel:${voice}`)) {
      const live = io.sockets.sockets.get(s.id);
      if (live) leaveVoice(io, live);
    }
  }
}

/** Sync every member of a server, then tell them to refetch it. */
export async function serverChanged(serverId: string, extraUserIds: string[] = []) {
  const members = await query<{ user_id: string }>('SELECT user_id FROM server_members WHERE server_id = $1', [serverId]);
  for (const id of new Set([...members.map((m) => m.user_id), ...extraUserIds])) {
    await syncRooms(id);
    toUser(id, 'server:changed', { serverId });
  }
}

/** Presence is only shared with people who have a server or DM in common. */
export async function broadcastPresence(userId: string, profileChanged = false) {
  const user = await one('SELECT status FROM users WHERE id = $1', [userId]);
  if (!user) return;
  const peers = await query<{ user_id: string }>(
    `SELECT b.user_id FROM server_members a JOIN server_members b USING (server_id) WHERE a.user_id = $1
     UNION SELECT b.user_id FROM dm_members a JOIN dm_members b USING (channel_id) WHERE a.user_id = $1
     UNION SELECT $1::uuid`, [userId]);
  const rooms = peers.map((p) => `user:${p.user_id}`);
  io?.to(rooms).emit('presence', { userId, presence: presenceOf(userId, user.status) });
  if (profileChanged) io?.to(rooms).emit('user:changed', { userId });
}

export function initRealtime(http: HttpServer) {
  io = new Server(http, { cors: { origin: config.CLIENT_ORIGIN, credentials: true }, maxHttpBufferSize: 64 * 1024 });

  io.use((socket, next) => {
    try {
      const { userId, exp } = verifyAccessToken(String(socket.handshake.auth?.token));
      socket.data.userId = userId;
      socket.data.exp = exp;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const userId: string = socket.data.userId;
    // A socket must not outlive its token; the client reconnects with a fresh one.
    const expiry = setTimeout(() => socket.disconnect(true), socket.data.exp * 1000 - Date.now());
    const firstTab = addConnection(userId);

    // Register handlers synchronously, before any await, so early events are not lost.
    let lastTyping = 0;
    socket.on('typing', async (raw) => {
      const parsed = z.object({ channelId: z.uuid() }).safeParse(raw);
      if (!parsed.success || Date.now() - lastTyping < 1500) return;
      lastTyping = Date.now();
      const { channelId } = parsed.data;
      try {
        await channelAccess(userId, channelId, Perm.SEND_MESSAGES);
        socket.to(`channel:${channelId}`).emit('typing', { channelId, userId });
      } catch { /* no access: ignore */ }
    });
    socket.on('voice:join', (raw) => void joinVoice(io!, socket, raw).catch(() => socket.emit('voice:error', 'Cannot join this channel')));
    socket.on('voice:leave', () => leaveVoice(io!, socket));
    socket.on('voice:signal', (raw) => relaySignal(io!, socket, raw));

    socket.on('disconnect', () => {
      clearTimeout(expiry);
      leaveVoice(io!, socket);
      if (removeConnection(userId)) void broadcastPresence(userId).catch(console.error);
    });

    void (async () => {
      await socket.join(`user:${userId}`);
      const channels = await visibleChannelIds(userId);
      await socket.join(channels.map((id) => `channel:${id}`));
      socket.emit('ready');
      sendVoiceState(socket, channels);
      if (firstTab) await broadcastPresence(userId);
    })().catch((err) => { console.error(err); socket.disconnect(true); });
  });
  return io;
}
