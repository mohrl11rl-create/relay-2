import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { socket } from '../lib/socket';
import { useStore } from '../store';
import { Perm, type Attachment, type Message } from '../types';
import MessageItem from './MessageItem';
import { Icon, icons } from './ui';

function Composer({ channelId, placeholder, canAttach, reply, clearReply }: { channelId: string; placeholder: string; canAttach: boolean; reply: Message | null; clearReply: () => void }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const run = useStore((s) => s.run);

  async function upload(list: FileList | File[]) {
    setBusy(true);
    await run(async () => {
      for (const file of [...list].slice(0, 5 - files.length)) {
        const form = new FormData();
        form.set('file', file);
        const uploaded = await api<Attachment>('/files', 'POST', form);
        setFiles((f) => [...f, uploaded]);
      }
    });
    setBusy(false);
  }
  async function send() {
    if ((!text.trim() && !files.length) || busy) return;
    setBusy(true);
    const ok = await run(() => api(`/channels/${channelId}/messages`, 'POST', { content: text, replyToId: reply?.id, attachmentIds: files.map((f) => f.id) }));
    if (ok) { setText(''); setFiles([]); clearReply(); }
    setBusy(false);
  }

  return (
    <div className="px-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">
      {reply && <p className="flex justify-between rounded-t-lg bg-raised px-3 py-1 text-sm text-muted"><span className="truncate">Replying to <b>{reply.author.displayName}</b></span><button onClick={clearReply} aria-label="Cancel reply">✕</button></p>}
      {!!files.length && (
        <ul className="flex flex-wrap gap-2 bg-raised px-3 py-2 text-sm">
          {files.map((f) => <li key={f.id} className="rounded border border-line px-2">{f.name} <button aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x.id !== f.id))}>✕</button></li>)}
        </ul>
      )}
      <div className="flex items-end gap-2 rounded-xl border border-line bg-raised p-2 focus-within:border-accent">
        {canAttach && (
          <label className="cursor-pointer p-1.5 text-muted hover:text-ink" aria-label="Attach files">
            <Icon d={icons.clip} />
            <input type="file" multiple hidden onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ''; }} />
          </label>
        )}
        <textarea className="max-h-40 min-w-0 flex-1 resize-none bg-transparent py-1 text-base focus-visible:!outline-none [field-sizing:content]" rows={1} maxLength={4000}
          value={text} placeholder={placeholder} aria-label={placeholder}
          onChange={(e) => { setText(e.target.value); socket.emit('typing', { channelId }); }}
          onPaste={(e) => { if (canAttach && e.clipboardData.files.length) { e.preventDefault(); void upload(e.clipboardData.files); } }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <button className="btn" disabled={busy || (!text.trim() && !files.length)} onClick={() => void send()}>Send</button>
      </div>
    </div>
  );
}

export default function Chat() {
  const s = useStore();
  const [reply, setReply] = useState<Message | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // stay at the bottom unless the reader scrolled up

  const channel = s.details?.channels.find((c) => c.id === s.channelId);
  const dm = s.dms.find((d) => d.id === s.channelId);
  const title = channel?.name ?? dm?.user.displayName;
  const perms = dm ? Perm.SEND_MESSAGES | Perm.ATTACH_FILES : s.details?.myPermissions ?? 0;

  useEffect(() => { setReply(null); pinned.current = true; }, [s.channelId]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (s.focusId) document.getElementById(`m-${s.focusId}`)?.scrollIntoView({ block: 'center' });
    else if (pinned.current) el.scrollTop = el.scrollHeight;
  }, [s.messages, s.focusId]);

  const colorOf = useCallback((userId: string) => {
    const ids = s.details?.members.find((m) => m.id === userId)?.roleIds ?? [];
    return s.details?.roles.find((r) => ids.includes(r.id))?.color; // roles arrive highest first
  }, [s.details]);

  async function older() {
    const el = list.current!;
    const fromBottom = el.scrollHeight - el.scrollTop;
    pinned.current = false;
    await s.run(s.loadOlder);
    requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - fromBottom; });
  }

  const typers = Object.keys(s.typing).filter((id) => id !== s.me?.id)
    .map((id) => s.details?.members.find((m) => m.id === id)?.displayName ?? dm?.user.displayName).filter(Boolean);
  const unreadCount = s.notices.filter((n) => !n.read).length;

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-base">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <button className="btn-ghost md:hidden" onClick={() => s.set({ drawer: true })} aria-label="Open navigation"><Icon d={icons.menu} /></button>
        <h1 className="mr-auto truncate font-bold">
          {dm ? <button className="hover:underline" onClick={() => s.viewProfile(dm.user.id)}>@ {title}</button> : title ? `# ${title}` : 'Relay'}
        </h1>
        <button className="btn-ghost" onClick={() => s.set({ panel: s.panel === 'search' ? null : 'search' })} aria-label="Search"><Icon d={icons.search} /></button>
        <button className="btn-ghost relative" aria-label={`Notifications, ${unreadCount} unread`}
          onClick={() => {
            if (window.Notification?.permission === 'default') void Notification.requestPermission();
            s.set({ panel: s.panel === 'inbox' ? null : 'inbox' });
          }}>
          <Icon d={icons.bell} />
          {unreadCount > 0 && <span className="absolute -top-0.5 -right-0.5 rounded-full bg-danger px-1 text-[10px] font-bold text-white">{unreadCount}</span>}
        </button>
        {s.details && <button className="btn-ghost" onClick={() => s.set({ membersOpen: !s.membersOpen })} aria-label="Toggle member list"><Icon d={icons.users} /></button>}
      </header>

      {!title ? (
        <div className="grid flex-1 place-items-center p-8 text-center text-muted">
          <p>{s.servers.length || s.dms.length ? 'Pick a channel or conversation to start talking.' : 'Create a server with the + button, or join one with an invite code.'}</p>
        </div>
      ) : (
        <>
          <div ref={list} className="min-h-0 flex-1 overflow-y-auto py-2"
            onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
            {s.hasMore ? <button className="btn-ghost mx-auto block" onClick={() => void older()}>Load older messages</button>
              : <p className="px-4 py-3 text-sm text-muted">This is the start of {channel ? `#${title}` : `your conversation with ${title}`}.</p>}
            <ul>
              {s.messages.map((m) => (
                <MessageItem key={m.id} message={m} meId={s.me!.id} color={colorOf(m.author.id)} focused={m.id === s.focusId}
                  canModerate={!dm && (perms & Perm.MANAGE_MESSAGES) !== 0} canSend={(perms & Perm.SEND_MESSAGES) !== 0} onReply={setReply} />
              ))}
            </ul>
          </div>
          {s.historical && <button className="bg-raised py-1 text-sm" onClick={() => void s.run(() => s.openChannel(s.channelId))}>You are viewing older messages. Jump to the latest ↓</button>}
          <p aria-live="polite" className="h-5 px-4 text-xs text-muted">{typers.length ? `${typers.join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…` : ''}</p>
          {perms & Perm.SEND_MESSAGES ? (
            <Composer key={s.channelId} channelId={s.channelId!} placeholder={`Message ${channel ? '#' : '@'}${title}`}
              canAttach={(perms & Perm.ATTACH_FILES) !== 0} reply={reply} clearReply={() => setReply(null)} />
          ) : <p className="p-4 text-center text-muted">You do not have permission to send messages here.</p>}
        </>
      )}
    </main>
  );
}
