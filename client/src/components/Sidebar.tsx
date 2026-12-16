/** Server rail + channel or DM list + the signed-in user's panel. */
import { api } from '../lib/api';
import { joinVoice, leaveVoice, toggleMute } from '../lib/voice';
import { useStore } from '../store';
import { Perm, type Channel } from '../types';
import { Avatar, Icon, icons } from './ui';

export function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* private mode */ }
}

export default function Sidebar() {
  const s = useStore();
  const can = (p: number) => !!s.details && (s.details.myPermissions & p) !== 0;
  const open = (id: string) => { s.set({ drawer: false }); void s.run(() => s.openChannel(id)); };
  const rowClass = (active: boolean) => `flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${active ? 'bg-hover text-ink' : 'text-muted hover:bg-hover hover:text-ink'}`;
  const railClass = (active: boolean) => `grid h-12 w-12 shrink-0 place-items-center font-bold transition-[border-radius] ${active ? 'rounded-2xl bg-accent text-on-accent' : 'rounded-3xl bg-base hover:rounded-2xl'}`;

  const voiceName = (userId: string) => s.details?.members.find((m) => m.id === userId)?.displayName ?? 'Someone';
  const channelRow = (c: Channel) => (
    <li key={c.id}>
      <button className={rowClass(c.id === s.channelId || c.id === s.voice.channelId)}
        onClick={() => (c.type === 'voice' ? void s.run(() => joinVoice(c.id)) : open(c.id))}>
        {c.type === 'voice' ? <Icon d={icons.volume} size={16} /> : <span className="w-4 text-center font-mono">#</span>}
        <span className={`truncate ${s.unread[c.id] ? 'font-bold text-ink' : ''}`}>{c.name}</span>
        {s.unread[c.id] && <span aria-label="unread" className="ml-auto h-2 w-2 rounded-full bg-accent" />}
      </button>
      {c.type === 'voice' && s.voice.rooms[c.id]?.map((m) => <p key={m.socketId} className="ml-8 truncate text-sm text-muted">🎙 {voiceName(m.userId)}</p>)}
    </li>
  );

  return (
    <aside className={`fixed inset-y-0 left-0 z-30 flex w-80 max-w-[88vw] transition-transform md:static md:translate-x-0 ${s.drawer ? '' : '-translate-x-full'}`}>
      <nav aria-label="Servers" className="flex w-[72px] flex-col items-center gap-2 overflow-y-auto bg-rail py-3">
        <button className={railClass(!s.serverId)} onClick={() => void s.run(() => s.selectServer(null))} aria-label="Direct messages"><Icon d={icons.chat} /></button>
        <hr className="w-8 border-line" />
        {s.servers.map((v) => (
          <button key={v.id} title={v.name} aria-label={v.name} className={railClass(v.id === s.serverId)} onClick={() => void s.run(() => s.selectServer(v.id))}>
            {v.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
          </button>
        ))}
        <button className={railClass(false)} onClick={() => s.set({ modal: 'create' })} aria-label="Create or join a server"><Icon d={icons.plus} /></button>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col bg-side">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-3 font-bold">
          <span className="truncate">{s.serverId ? s.details?.name ?? '…' : 'Direct messages'}</span>
          {s.serverId ? (
            <button className="btn-ghost" onClick={() => s.set({ modal: 'settings' })} aria-label="Server settings"><Icon d={icons.gear} size={18} /></button>
          ) : (
            <button className="btn-ghost" onClick={() => s.set({ modal: 'people' })} aria-label="New message"><Icon d={icons.plus} size={18} /></button>
          )}
        </header>

        <div className="flex-1 overflow-y-auto p-2">
          {s.serverId ? (
            (['text', 'voice'] as const).map((type) => (
              <section key={type} className="mb-4">
                <h3 className="flex items-center justify-between px-2 text-xs font-semibold text-muted">
                  {type === 'text' ? 'Text channels' : 'Voice channels'}
                  {can(Perm.MANAGE_CHANNELS) && <button onClick={() => s.set({ modal: 'channel' })} aria-label={`Add ${type} channel`}><Icon d={icons.plus} size={14} /></button>}
                </h3>
                <ul className="mt-1 space-y-0.5">{s.details?.channels.filter((c) => c.type === type).map(channelRow)}</ul>
              </section>
            ))
          ) : (
            <ul className="space-y-0.5">
              {s.dms.map((d) => (
                <li key={d.id}>
                  <button className={rowClass(d.id === s.channelId)} onClick={() => open(d.id)}>
                    <Avatar user={d.user} size={32} status />
                    <span className={`truncate ${s.unread[d.id] ? 'font-bold text-ink' : ''}`}>{d.user.displayName}</span>
                    {s.unread[d.id] && <span aria-label="unread" className="ml-auto h-2 w-2 rounded-full bg-accent" />}
                  </button>
                </li>
              ))}
              {!s.dms.length && <li className="p-2 text-sm text-muted">No conversations yet. Press + to find someone.</li>}
            </ul>
          )}
        </div>

        {s.voice.channelId && (
          <div className="flex items-center gap-1 border-t border-line px-3 py-2 text-sm">
            <span className="mr-auto font-semibold text-accent">● Voice connected</span>
            <button className="btn-ghost" onClick={toggleMute}>{s.voice.muted ? 'Unmute' : 'Mute'}</button>
            <button className="btn-ghost text-danger" onClick={leaveVoice}>Leave</button>
          </div>
        )}
        {s.me && (
          <footer className="flex items-center gap-2 border-t border-line p-2">
            <button className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 text-left hover:bg-hover" onClick={() => s.set({ modal: 'profile' })}>
              <Avatar user={{ ...s.me, presence: s.me.status === 'invisible' ? 'offline' : s.me.status }} size={34} status />
              <span className="min-w-0"><span className="block truncate text-sm font-semibold">{s.me.displayName}</span><span className="block truncate text-xs text-muted">@{s.me.username}</span></span>
            </button>
            <button className="btn-ghost" onClick={toggleTheme} aria-label="Toggle light or dark theme"><Icon d={icons.sun} size={18} /></button>
            <button className="btn-ghost text-xs" onClick={() => void s.run(async () => { await api('/auth/logout', 'POST'); location.reload(); })}>Log out</button>
          </footer>
        )}
      </div>
    </aside>
  );
}
