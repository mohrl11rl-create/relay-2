/** Right-hand column: member list, search and notification inbox. */
import { useState } from 'react';
import { api } from '../lib/api';
import { useStore } from '../store';
import type { Member, Message } from '../types';
import { Avatar } from './ui';

const shell = 'fixed inset-y-0 right-0 z-20 w-72 max-w-[88vw] overflow-y-auto border-l border-line bg-side p-3 lg:static';

function Result({ message, note, unread }: { message: Message; note?: string; unread?: boolean }) {
  const { jumpTo, run } = useStore();
  return (
    <li>
      <button className={`w-full rounded-lg border p-2 text-left hover:bg-hover ${unread ? 'border-accent' : 'border-line'}`} onClick={() => void run(() => jumpTo(message))}>
        {note && <span className="block text-xs text-accent">{note}</span>}
        <span className="text-sm font-semibold">{message.author.displayName}</span>
        <span className="ml-2 text-xs text-muted">{new Date(message.createdAt).toLocaleDateString()}</span>
        <span className="line-clamp-3 block text-sm break-words">{message.content || 'Attachment'}</span>
      </button>
    </li>
  );
}

function Search() {
  const [results, setResults] = useState<Message[] | null>(null);
  const [here, setHere] = useState(false);
  const { channelId, run, set } = useStore();
  return (
    <aside className={shell}>
      <div className="flex justify-between"><h2 className="font-bold">Search messages</h2><button onClick={() => set({ panel: null })} aria-label="Close">✕</button></div>
      <form className="mt-2 space-y-2" onSubmit={(e) => {
        e.preventDefault();
        const q = String(new FormData(e.currentTarget).get('q'));
        const scope = here && channelId ? `&channelId=${channelId}` : '';
        void run(async () => setResults(await api(`/search/messages?q=${encodeURIComponent(q)}${scope}`)));
      }}>
        <input className="field" name="q" minLength={2} required autoFocus placeholder="Press Enter to search" aria-label="Search text" />
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={here} onChange={(e) => setHere(e.target.checked)} /> Only this conversation</label>
      </form>
      <ul className="mt-3 space-y-2">{results?.slice().reverse().map((m) => <Result key={m.id} message={m} />)}</ul>
      {results?.length === 0 && <p className="mt-3 text-sm text-muted">No messages match.</p>}
    </aside>
  );
}

function Inbox() {
  const { notices, run, set, loadNotices } = useStore();
  const verb = { mention: 'mentioned you', reply: 'replied to you', dm: 'sent you a message' };
  return (
    <aside className={shell}>
      <div className="flex justify-between"><h2 className="font-bold">Notifications</h2><button onClick={() => set({ panel: null })} aria-label="Close">✕</button></div>
      <button className="btn-ghost" onClick={() => void run(async () => { await api('/notifications/read', 'POST'); await loadNotices(); })}>Mark all read</button>
      <ul className="mt-2 space-y-2">{notices.map((n) => n.message && <Result key={n.id} message={n.message} note={verb[n.type]} unread={!n.read} />)}</ul>
      {!notices.length && <p className="text-sm text-muted">Mentions, replies and direct messages show up here.</p>}
    </aside>
  );
}

function Members() {
  const { details, me, run, selectServer, openChannel, set, loadDms } = useStore();
  if (!details) return null;
  const message = (m: Member) => m.id !== me?.id && void run(async () => {
    const dm = await api('/dms', 'POST', { userId: m.id });
    await selectServer(null);
    await loadDms();
    await openChannel(dm.id);
    set({ membersOpen: false });
  });
  const group = (label: string, members: Member[]) => (
    <section className="mb-4">
      <h3 className="text-xs font-semibold text-muted">{label} — {members.length}</h3>
      <ul>{members.map((m) => (
        <li key={m.id}>
          <button onClick={() => message(m)} title={m.id === me?.id ? 'You' : `Message ${m.displayName}`}
            className={`flex w-full items-center gap-2 rounded-lg p-1.5 text-left hover:bg-hover ${m.presence === 'offline' ? 'opacity-50' : ''}`}>
            <Avatar user={m} size={32} status />
            <span className="min-w-0"><span className="block truncate" style={{ color: details.roles.find((r) => m.roleIds.includes(r.id))?.color }}>{m.displayName}{m.id === details.ownerId && ' 👑'}</span>
              {m.bio && <span className="block truncate text-xs text-muted">{m.bio}</span>}</span>
          </button>
        </li>
      ))}</ul>
    </section>
  );
  return (
    <aside className={shell} aria-label="Members">
      <button className="mb-2 lg:hidden" onClick={() => set({ membersOpen: false })}>✕ Close</button>
      {group('Online', details.members.filter((m) => m.presence !== 'offline'))}
      {group('Offline', details.members.filter((m) => m.presence === 'offline'))}
    </aside>
  );
}

export default function Panels() {
  const { panel, membersOpen } = useStore();
  if (panel === 'search') return <Search />;
  if (panel === 'inbox') return <Inbox />;
  return membersOpen ? <Members /> : null;
}
