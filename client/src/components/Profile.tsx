/** Profile card, the viewer popup and the editor with a live preview. */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useStore } from '../store';
import type { Me, Profile, User } from '../types';
import { Avatar, Modal } from './ui';

const DEFAULT_BANNER = '#3b6fd6';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section><h4 className="label">{title}</h4>{children}</section>;
}

export function ProfileCard({ user, since, children }: { user: User; since?: string; children?: ReactNode }) {
  const accent = user.accentColor;
  return (
    // The accent is mixed lightly into the theme background so text stays readable with any color.
    <div className="overflow-hidden rounded-xl border-2 border-line" style={accent ? { borderColor: accent, background: `color-mix(in srgb, ${accent} 16%, var(--base))` } : undefined}>
      <div className="h-28 bg-cover bg-center" style={{ backgroundColor: user.bannerColor ?? accent ?? DEFAULT_BANNER, backgroundImage: user.bannerUrl ? `url("${user.bannerUrl}")` : undefined }} />
      <div className="space-y-3 p-4 pt-0">
        <div className="-mt-10 w-fit rounded-full border-4 border-base"><Avatar user={user} size={80} status /></div>
        <div>
          <h3 className="text-xl font-bold break-words">{user.displayName || 'Unnamed'}</h3>
          <p className="text-sm text-muted">@{user.username}{user.pronouns && ` · ${user.pronouns}`}</p>
        </div>
        {user.customStatus && <p className="rounded-lg bg-raised px-3 py-2 text-sm break-words">{user.customStatus}</p>}
        {user.bio && <Section title="About me"><p className="text-sm break-words whitespace-pre-wrap">{user.bio}</p></Section>}
        {since && <Section title="Member since"><p className="text-sm">{new Date(since).toLocaleDateString([], { dateStyle: 'medium' })}</p></Section>}
        {children}
      </div>
    </div>
  );
}

export function ViewProfile({ close }: { close: () => void }) {
  const { viewId, me, details, run, selectServer, loadDms, openChannel, set } = useStore();
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => { void run(async () => setProfile(await api(`/users/${viewId}/profile`))); }, [viewId, run]);

  const member = details?.members.find((m) => m.id === viewId);
  const roles = details?.roles.filter((r) => member?.roleIds.includes(r.id)) ?? [];
  const message = () => void run(async () => {
    const dm = await api('/dms', 'POST', { userId: viewId });
    await selectServer(null);
    await loadDms();
    await openChannel(dm.id);
    set({ membersOpen: false, drawer: false });
    close();
  });

  return (
    <Modal title="Profile" onClose={close}>
      {!profile ? <p className="text-muted">Loading…</p> : (
        <ProfileCard user={{ ...profile, customStatus: profile.presence === 'offline' ? '' : profile.customStatus }} since={profile.createdAt}>
          {!!roles.length && (
            <Section title="Roles">
              <ul className="flex flex-wrap gap-1">{roles.map((r) => (
                <li key={r.id} className="flex items-center gap-1.5 rounded-md bg-raised px-2 py-0.5 text-xs"><span className="h-2 w-2 rounded-full" style={{ background: r.color }} />{r.name}</li>
              ))}</ul>
            </Section>
          )}
          {viewId !== me?.id && !!profile.mutualServers.length && <Section title="Servers in common"><p className="text-sm">{profile.mutualServers.map((s) => s.name).join(', ')}</p></Section>}
          {viewId === me?.id
            ? <button className="btn w-full" onClick={() => set({ modal: 'profile' })}>Edit profile</button>
            : <button className="btn w-full" onClick={message}>Send message</button>}
        </ProfileCard>
      )}
    </Modal>
  );
}

function ImagePicker({ kind, hasImage }: { kind: 'avatar' | 'banner'; hasImage: boolean }) {
  const { run, set } = useStore();
  const save = (method: 'PUT' | 'DELETE', body?: FormData) => void run(async () => {
    const user = await api<User>(`/users/me/${kind}`, method, body);
    const me = useStore.getState().me!;
    set({ me: { ...me, avatarUrl: user.avatarUrl, bannerUrl: user.bannerUrl } });
  });
  return (
    <div className="flex items-center gap-2">
      <label className="btn-ghost cursor-pointer border border-line">
        Upload {kind}
        <input type="file" className="sr-only" accept="image/png,image/jpeg,image/gif,image/webp" aria-label={`Upload ${kind}`} onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          const form = new FormData();
          form.set('file', file);
          save('PUT', form);
        }} />
      </label>
      {hasImage && <button type="button" className="btn-ghost text-danger" onClick={() => save('DELETE')}>Remove</button>}
    </div>
  );
}

export function EditProfile({ close }: { close: () => void }) {
  const { me, run, set } = useStore();
  const [draft, setDraft] = useState(() => ({
    displayName: me!.displayName, pronouns: me!.pronouns, customStatus: me!.customStatus, bio: me!.bio,
    status: me!.status, bannerColor: me!.bannerColor, accentColor: me!.accentColor,
  }));
  const patch = (p: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...p }));

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => { set({ me: await api<Me>('/users/me', 'PATCH', draft) }); close(); });
  }
  const text = (key: 'displayName' | 'pronouns' | 'customStatus', label: string, max: number, placeholder = '') => (
    <label className="block"><span className="label">{label}</span>
      <input className="field" value={draft[key]} maxLength={max} placeholder={placeholder} required={key === 'displayName'} onChange={(e) => patch({ [key]: e.target.value })} />
    </label>
  );
  const color = (key: 'bannerColor' | 'accentColor', label: string) => (
    <div><span className="label">{label}</span>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={label} className="h-9 w-14" value={draft[key] ?? DEFAULT_BANNER} onChange={(e) => patch({ [key]: e.target.value })} />
        {draft[key] && <button type="button" className="btn-ghost" onClick={() => patch({ [key]: null })}>Default</button>}
      </div>
    </div>
  );

  return (
    <Modal title="Edit profile" onClose={close}>
      <form className="space-y-4" onSubmit={submit}>
        <ImagePicker kind="avatar" hasImage={!!me!.avatarUrl} />
        <ImagePicker kind="banner" hasImage={!!me!.bannerUrl} />
        {text('displayName', 'Display name', 32)}
        {text('pronouns', 'Pronouns', 40)}
        {text('customStatus', 'Custom status', 80, "What are you up to?")}
        <label className="block"><span className="label">About me</span>
          <textarea className="field" rows={3} maxLength={190} value={draft.bio} onChange={(e) => patch({ bio: e.target.value })} />
        </label>
        <label className="block"><span className="label">Online status</span>
          <select className="field" value={draft.status} onChange={(e) => patch({ status: e.target.value as Me['status'] })}>
            <option value="online">Online</option><option value="idle">Idle</option><option value="dnd">Do not disturb</option><option value="invisible">Invisible</option>
          </select>
        </label>
        <div className="flex gap-8">{color('bannerColor', 'Banner color')}{color('accentColor', 'Profile color')}</div>
        <Section title="Preview">
          <ProfileCard user={{ ...me!, ...draft, presence: draft.status === 'invisible' ? 'offline' : draft.status }} />
        </Section>
        <button className="btn w-full">Save profile</button>
      </form>
    </Modal>
  );
}
