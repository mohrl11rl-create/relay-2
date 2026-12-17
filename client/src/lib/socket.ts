import { io } from 'socket.io-client';
import { useStore } from '../store';
import type { Message, Notice } from '../types';
import { api, getToken, refreshSession } from './api';
import { bindVoiceEvents, teardown } from './voice';

// The auth callback runs on every (re)connect, so it always sends the current token.
export const socket = io({ autoConnect: false, auth: (cb) => cb({ token: getToken() }) });

const get = useStore.getState;
const set = useStore.setState;

async function reconnectWithFreshToken() {
  if (await refreshSession()) socket.connect();
  else location.reload();
}

export function connectSocket() {
  if (socket.hasListeners('ready')) return void socket.connect();

  // Runs on first connect and after every reconnect, to recover anything missed.
  socket.on('ready', () => {
    const s = get();
    void s.run(async () => {
      await Promise.all([s.loadServers(), s.loadDms(), s.loadNotices()]);
      await s.refreshDetails();
      if (s.channelId && !s.historical) await get().openChannel(s.channelId);
    });
  });
  socket.on('disconnect', (reason) => {
    teardown();
    set((s) => ({ voice: { ...s.voice, rooms: {} } }));
    if (reason === 'io server disconnect') void reconnectWithFreshToken(); // token expired
  });
  socket.on('connect_error', (e) => { if (e.message === 'unauthorized') setTimeout(reconnectWithFreshToken, 1000); });

  socket.on('message:new', (m: Message) => {
    const s = get();
    const own = m.author.id === s.me?.id;
    if (m.channelId === s.channelId) {
      if (!s.historical && !s.messages.some((x) => x.id === m.id)) {
        const { [m.author.id]: _, ...typing } = s.typing;
        set({ messages: [...s.messages, m], typing });
      }
    } else if (!own) {
      set({ unread: { ...s.unread, [m.channelId]: true } });
    }
    if (s.dms.some((d) => d.id === m.channelId)) void s.loadDms();
  });
  socket.on('message:update', (m: Message) => set((s) => ({
    messages: s.messages.map((x) => (x.id === m.id ? m
      : x.replyTo?.id === m.id ? { ...x, replyTo: { ...x.replyTo, content: m.content.slice(0, 120) } } : x)),
  })));
  socket.on('message:delete', ({ id }) => set((s) => ({
    messages: s.messages.filter((x) => x.id !== id).map((x) => (x.replyTo?.id === id ? { ...x, replyTo: null } : x)),
  })));
  socket.on('typing', ({ channelId, userId }) => {
    if (channelId !== get().channelId) return;
    set((s) => ({ typing: { ...s.typing, [userId]: Date.now() + 3000 } }));
    setTimeout(() => set((s) => ({ typing: Object.fromEntries(Object.entries(s.typing).filter(([, t]) => t > Date.now())) })), 3100);
  });
  socket.on('presence', ({ userId, presence }) => set((s) => ({
    details: s.details && { ...s.details, members: s.details.members.map((m) => (m.id === userId ? { ...m, presence } : m)) },
    dms: s.dms.map((d) => (d.user.id === userId ? { ...d, user: { ...d.user, presence } } : d)),
  })));
  socket.on('server:changed', ({ serverId }) => {
    const s = get();
    void s.run(async () => { await s.loadServers(); if (s.serverId === serverId) await s.refreshDetails(); });
  });
  socket.on('user:changed', ({ userId }) => {
    const s = get();
    void s.run(async () => {
      const [profile] = await Promise.all([api(`/users/${userId}/profile`), s.loadDms(), s.refreshDetails()]);
      set((st) => ({ messages: st.messages.map((m) => (m.author.id === userId ? { ...m, author: profile } : m)) }));
    });
  });
  socket.on('dm:changed', () => void get().loadDms());
  socket.on('notification:new', (n: Notice) => {
    set((s) => ({ notices: [n, ...s.notices].slice(0, 30) }));
    if (document.hidden && get().me?.status !== 'dnd' && window.Notification?.permission === 'granted') {
      new Notification(n.message.author.displayName, { body: n.message.content || 'Sent an attachment', tag: n.id });
    }
  });
  bindVoiceEvents();
  socket.connect();
}
