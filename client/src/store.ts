import { create } from 'zustand';
import { api } from './lib/api';
import type { Dm, Me, Message, Notice, Server, ServerDetails } from './types';

export type Modal = null | 'create' | 'channel' | 'settings' | 'profile' | 'people' | 'appearance' | 'view';
export type Panel = null | 'search' | 'inbox';

interface State {
  me: Me | null;
  servers: Server[];
  serverId: string | null; // null = direct messages
  details: ServerDetails | null;
  dms: Dm[];
  channelId: string | null;
  messages: Message[];
  hasMore: boolean;
  historical: boolean; // viewing an old slice reached from search or the inbox
  focusId: string | null;
  unread: Record<string, boolean>;
  typing: Record<string, number>; // userId -> expiry timestamp, current channel only
  notices: Notice[];
  modal: Modal;
  viewId: string | null; // whose profile card is open
  panel: Panel;
  drawer: boolean;
  membersOpen: boolean;
  error: string | null;
  voice: { channelId: string | null; muted: boolean; rooms: Record<string, { socketId: string; userId: string }[]> };

  set: (patch: Partial<State>) => void;
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
  loadServers: () => Promise<void>;
  loadDms: () => Promise<void>;
  loadNotices: () => Promise<void>;
  selectServer: (id: string | null) => Promise<void>;
  refreshDetails: () => Promise<void>;
  openChannel: (id: string | null, focusId?: string) => Promise<void>;
  loadOlder: () => Promise<void>;
  jumpTo: (m: Message) => Promise<void>;
  viewProfile: (userId: string) => void;
}

const PAGE = 50;

export const useStore = create<State>((set, get) => ({
  me: null, servers: [], serverId: null, details: null, dms: [], channelId: null, messages: [], hasMore: false,
  historical: false, focusId: null, unread: {}, typing: {}, notices: [], modal: null, viewId: null, panel: null, drawer: true,
  membersOpen: false, error: null, voice: { channelId: null, muted: false, rooms: {} },

  set: (patch) => set(patch),
  /** Wraps user actions so failures surface in one toast. */
  run: async (fn) => {
    try { await fn(); set({ error: null }); return true; } catch (e) { set({ error: (e as Error).message }); return false; }
  },

  loadServers: async () => set({ servers: await api('/servers') }),
  loadDms: async () => set({ dms: await api('/dms') }),
  loadNotices: async () => set({ notices: await api('/notifications') }),

  selectServer: async (id) => {
    set({ serverId: id, details: null, channelId: null, messages: [], membersOpen: false });
    if (id) await get().refreshDetails();
  },

  refreshDetails: async () => {
    const id = get().serverId;
    if (!id) return;
    try {
      const details = await api<ServerDetails>(`/servers/${id}`);
      if (get().serverId !== id) return; // user moved on while we were loading
      set({ details });
      if (!details.channels.some((c) => c.id === get().channelId)) {
        await get().openChannel(details.channels.find((c) => c.type === 'text')?.id ?? null);
      }
    } catch {
      set({ serverId: null, details: null, channelId: null, messages: [] }); // kicked or deleted
      await get().loadServers();
    }
  },

  openChannel: async (id, focusId) => {
    set((s) => ({ channelId: id, messages: [], typing: {}, hasMore: false, historical: !!focusId, focusId: focusId ?? null, unread: id ? { ...s.unread, [id]: false } : s.unread }));
    if (!id) return;
    const before = focusId ? `?before=${BigInt(focusId) + 1n}` : '';
    const messages = await api<Message[]>(`/channels/${id}/messages${before}`);
    if (get().channelId === id) set({ messages, hasMore: messages.length === PAGE });
  },

  loadOlder: async () => {
    const { channelId, messages } = get();
    if (!channelId || !messages.length) return;
    const older = await api<Message[]>(`/channels/${channelId}/messages?before=${messages[0].id}`);
    if (get().channelId === channelId) set({ messages: [...older, ...get().messages], hasMore: older.length === PAGE });
  },

  viewProfile: (userId) => set({ viewId: userId, modal: 'view' }),

  jumpTo: async (m) => {
    const dm = get().dms.some((d) => d.id === m.channelId);
    let serverId: string | null = null;
    if (!dm) {
      for (const s of get().servers) {
        const d = await api<ServerDetails>(`/servers/${s.id}`);
        if (d.channels.some((c) => c.id === m.channelId)) { serverId = s.id; set({ details: d }); break; }
      }
    }
    set({ serverId, panel: null, drawer: false, ...(serverId ? {} : { details: null }) });
    await get().openChannel(m.channelId, m.id);
  },
}));
