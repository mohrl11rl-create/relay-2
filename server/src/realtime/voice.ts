/**
 * Voice channels use a WebRTC mesh: audio flows peer to peer and the server only
 * relays signalling. Good for roughly 6-8 people; use an SFU beyond that.
 */
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { channelAccess, Perm } from '../lib/permissions.js';

const MAX_PEERS = 8;
const rooms = new Map<string, Map<string, string>>(); // channelId -> socketId -> userId

const members = (channelId: string) => [...(rooms.get(channelId) ?? [])].map(([socketId, userId]) => ({ socketId, userId }));
const publish = (io: Server, channelId: string) =>
  io.to(`channel:${channelId}`).emit('voice:state', { channelId, members: members(channelId) });

export async function joinVoice(io: Server, socket: Socket, raw: unknown) {
  const { channelId } = z.object({ channelId: z.uuid() }).parse(raw);
  const { channel } = await channelAccess(socket.data.userId, channelId, Perm.CONNECT_VOICE);
  if (channel.type !== 'voice') throw new Error('not a voice channel');
  leaveVoice(io, socket);
  const room = rooms.get(channelId) ?? new Map<string, string>();
  if (room.size >= MAX_PEERS) return void socket.emit('voice:error', 'Voice channel is full');
  const peers = members(channelId);
  room.set(socket.id, socket.data.userId);
  rooms.set(channelId, room);
  socket.data.voiceChannel = channelId;
  socket.emit('voice:joined', { channelId, peers }); // the newcomer sends the offers
  publish(io, channelId);
}

export function leaveVoice(io: Server, socket: Socket) {
  const channelId: string | undefined = socket.data.voiceChannel;
  if (!channelId) return;
  socket.data.voiceChannel = undefined;
  const room = rooms.get(channelId);
  room?.delete(socket.id);
  if (room && !room.size) rooms.delete(channelId);
  socket.emit('voice:left');
  socket.to(`channel:${channelId}`).emit('voice:peer-left', { socketId: socket.id });
  publish(io, channelId);
}

export function relaySignal(io: Server, socket: Socket, raw: unknown) {
  const parsed = z.object({ to: z.string().max(64), signal: z.record(z.string(), z.unknown()) }).safeParse(raw);
  const channelId: string | undefined = socket.data.voiceChannel;
  // Only peers in the same voice room may exchange signals.
  if (!parsed.success || !channelId || !rooms.get(channelId)?.has(parsed.data.to)) return;
  io.to(parsed.data.to).emit('voice:signal', { from: socket.id, signal: parsed.data.signal });
}

export function sendVoiceState(socket: Socket, channelIds: string[]) {
  for (const id of channelIds) if (rooms.has(id)) socket.emit('voice:state', { channelId: id, members: members(id) });
}
