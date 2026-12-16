import { useEffect, useRef, type ReactNode } from 'react';
import { useStore } from '../store';
import type { Presence, User } from '../types';

const dot: Record<Presence, string> = { online: 'bg-emerald-500', idle: 'bg-amber-400', dnd: 'bg-rose-500', offline: 'bg-slate-500' };
const label: Record<Presence, string> = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', offline: 'Offline' };

export function Avatar({ user, size = 40, status = false }: { user: User; size?: number; status?: boolean }) {
  const hue = [...user.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 360;
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {user.avatarUrl ? (
        <img src={user.avatarUrl} alt="" className="h-full w-full rounded-full object-cover" />
      ) : (
        <span aria-hidden className="grid h-full w-full place-items-center rounded-full font-semibold text-white" style={{ background: `hsl(${hue} 45% 45%)`, fontSize: size * 0.42 }}>
          {user.displayName[0]?.toUpperCase()}
        </span>
      )}
      {status && <span title={label[user.presence]} aria-label={label[user.presence]} className={`absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full ring-2 ring-side ${dot[user.presence]}`} />}
    </span>
  );
}

/** Native <dialog> gives focus trapping and Escape-to-close for free. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const error = useStore((s) => s.error);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto max-h-[90dvh] w-[min(32rem,94vw)] rounded-2xl border border-line bg-base p-0 text-ink">
      <header className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="text-lg font-bold">{title}</h2>
        <button className="btn-ghost" onClick={onClose} aria-label="Close">✕</button>
      </header>
      <div className="space-y-4 p-5">
        {error && <p role="alert" className="text-sm whitespace-pre-wrap text-danger">{error}</p>}
        {children}
      </div>
    </dialog>
  );
}

export const Icon = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);
export const icons = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.3-4.3',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9m4.3 13a2 2 0 0 0 3.4 0',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm13 10v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  plus: 'M12 5v14M5 12h14',
  volume: 'M11 5 6 9H2v6h4l5 4V5zm4.5 3.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  clip: 'm21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8L15 6',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4',
  gear: 'M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6',
};
