import { memo, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useStore } from '../store';
import type { Message } from '../types';
import { Avatar } from './ui';

const EMOJI = ['👍', '❤️', '😂', '🎉', '👀', '✅', '🔥', '😮', '😢', '🙏'];

/** Text is rendered as React nodes (never innerHTML), so it cannot inject markup. */
function rich(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s<]+|(?<![\w@])@\w{3,32})/g).map((part, i) => {
    if (/^https?:\/\//.test(part)) return <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-accent underline">{part}</a>;
    if (/^@\w{3,32}$/.test(part)) return <span key={i} className="rounded bg-mention px-1 font-medium">{part}</span>;
    return part;
  });
}

interface Props { message: Message; meId: string; canModerate: boolean; canSend: boolean; onReply: (m: Message) => void; color?: string; focused: boolean }

function MessageItem({ message: m, meId, canModerate, canSend, onReply, color, focused }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const run = useStore((s) => s.run);
  const viewProfile = useStore((s) => s.viewProfile);
  const mine = m.author.id === meId;

  const react = (emoji: string) => {
    setPicking(false);
    const reacted = m.reactions.find((r) => r.emoji === emoji)?.userIds.includes(meId);
    void run(() => api(`/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`, reacted ? 'DELETE' : 'PUT'));
  };
  const save = async () => {
    if (editing?.trim() && (await run(() => api(`/messages/${m.id}`, 'PATCH', { content: editing })))) setEditing(null);
  };

  return (
    <li id={`m-${m.id}`} tabIndex={0} className={`message group relative flex gap-3 px-4 py-2 hover:bg-side focus:bg-side ${focused ? 'bg-mention' : ''}`}>
      <button className="message-avatar shrink-0 self-start" onClick={() => viewProfile(m.author.id)} aria-label={`View ${m.author.displayName}'s profile`}><Avatar user={m.author} /></button>
      <div className="min-w-0 flex-1">
        {m.replyTo && <p className="truncate text-xs text-muted">↪ <b>{m.replyTo.author}</b> {m.replyTo.content || 'attachment'}</p>}
        <p className="flex flex-wrap items-baseline gap-x-2">
          <button className="font-semibold hover:underline" style={{ color }} onClick={() => viewProfile(m.author.id)}>{m.author.displayName}</button>
          <time className="text-xs text-muted" dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</time>
        </p>
        {editing !== null ? (
          <div>
            <textarea className="field" value={editing} autoFocus maxLength={4000} aria-label="Edit message" onChange={(e) => setEditing(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditing(null);
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void save(); }
              }} />
            <button className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn" onClick={() => void save()}>Save</button>
          </div>
        ) : (
          m.content && <p className="break-words whitespace-pre-wrap">{rich(m.content)}{m.editedAt && <span className="ml-1 text-xs text-muted">(edited)</span>}</p>
        )}
        {m.attachments.map((a) => a.mime.startsWith('image/') ? (
          <a key={a.id} href={a.url} target="_blank" rel="noreferrer" className="mt-1 block w-fit">
            <img src={a.url} alt={a.name} className="max-h-72 max-w-full rounded-lg border border-line" />
          </a>
        ) : (
          <a key={a.id} href={a.url} className="mt-1 block w-fit max-w-full truncate rounded-lg border border-line bg-raised px-3 py-2 text-sm">
            📄 {a.name} <span className="text-muted">({Math.ceil(a.size / 1024)} KB)</span>
          </a>
        ))}
        {!!m.reactions.length && (
          <div className="mt-1 flex flex-wrap gap-1">
            {m.reactions.map((r) => (
              <button key={r.emoji} onClick={() => react(r.emoji)} aria-pressed={r.userIds.includes(meId)}
                className={`rounded-full border px-2 text-sm ${r.userIds.includes(meId) ? 'border-accent bg-raised' : 'border-line'}`}>
                {r.emoji} {r.userIds.length}
              </button>
            ))}
          </div>
        )}
      </div>
      {/* Revealed on hover, or by tapping the message (focus) on touch screens. */}
      <div className="invisible absolute -top-3 right-3 z-10 flex rounded-lg border border-line bg-base shadow group-focus-within:visible group-hover:visible">
        <button className="btn-ghost" onClick={() => setPicking(!picking)} aria-label="React">☺</button>
        {canSend && <button className="btn-ghost" onClick={() => onReply(m)}>Reply</button>}
        {mine && <button className="btn-ghost" onClick={() => setEditing(m.content)}>Edit</button>}
        {(mine || canModerate) && <button className="btn-ghost text-danger" onClick={() => confirm('Delete this message?') && void run(() => api(`/messages/${m.id}`, 'DELETE'))}>Delete</button>}
      </div>
      {picking && (
        <div className="absolute top-6 right-3 z-20 grid grid-cols-5 gap-1 rounded-xl border border-line bg-base p-2 shadow-lg">
          {EMOJI.map((e) => <button key={e} className="btn-ghost text-lg" onClick={() => react(e)}>{e}</button>)}
        </div>
      )}
    </li>
  );
}
export default memo(MessageItem);
