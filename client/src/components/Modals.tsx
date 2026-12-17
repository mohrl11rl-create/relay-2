import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useStore } from '../store';
import { Perm, type Me, type Role, type ServerDetails, type User } from '../types';
import AppearanceModal from './AppearanceModal';
import { Avatar, Modal } from './ui';

const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };

function CreateServer({ close }: { close: () => void }) {
  const { run, loadServers, selectServer } = useStore();
  const enter = (request: () => Promise<{ id: string }>) => void run(async () => {
    const server = await request();
    await loadServers();
    await selectServer(server.id);
    close();
  });
  return (
    <Modal title="Add a server" onClose={close}>
      <form className="flex items-end gap-2" onSubmit={(e) => { const v = values(e); enter(() => api('/servers', 'POST', v)); }}>
        <label className="flex-1"><span className="label">Create a new server</span><input className="field" name="name" required maxLength={50} placeholder="Server name" /></label>
        <button className="btn">Create</button>
      </form>
      <form className="flex items-end gap-2" onSubmit={(e) => { const v = values(e); enter(() => api('/invites/join', 'POST', v)); }}>
        <label className="flex-1"><span className="label">Or join with an invite code</span><input className="field" name="code" required maxLength={32} /></label>
        <button className="btn">Join</button>
      </form>
    </Modal>
  );
}

function CreateChannel({ close }: { close: () => void }) {
  const { run, serverId } = useStore();
  return (
    <Modal title="Create channel" onClose={close}>
      <form className="space-y-3" onSubmit={(e) => { const v = values(e); void run(async () => { await api(`/servers/${serverId}/channels`, 'POST', v); close(); }); }}>
        <label className="block"><span className="label">Name</span><input className="field" name="name" required maxLength={32} /></label>
        <label className="block"><span className="label">Type</span>
          <select className="field" name="type"><option value="text">Text</option><option value="voice">Voice</option></select>
        </label>
        <button className="btn">Create channel</button>
      </form>
    </Modal>
  );
}

function RoleEditor({ details, role }: { details: ServerDetails; role?: Role }) {
  const run = useStore((s) => s.run);
  const locked = !!role && role.position >= details.myTopPosition;
  return (
    <form className="space-y-2 rounded-lg border border-line p-3" onSubmit={(e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const data = new FormData(form);
      const body = {
        name: role?.isDefault ? role.name : String(data.get('name')),
        color: String(data.get('color')),
        permissions: data.getAll('perm').reduce<number>((n, p) => n | Number(p), 0),
        position: role?.isDefault ? undefined : Number(data.get('position')),
      };
      void run(async () => {
        await api(`/servers/${details.id}/roles${role ? `/${role.id}` : ''}`, role ? 'PATCH' : 'POST', body);
        if (!role) form.reset();
      });
    }}>
      <fieldset disabled={locked} className="space-y-2">
        <div className="flex gap-2">
          <input className="field" name="name" defaultValue={role?.name} disabled={role?.isDefault} required placeholder="New role name" aria-label="Role name" />
          <input type="color" name="color" defaultValue={role?.color ?? '#0d9488'} aria-label="Role color" className="h-10 w-12" />
          {!role?.isDefault && <input className="field !w-20" type="number" name="position" min={1} max={100} defaultValue={role?.position ?? 1} aria-label="Rank (higher outranks)" title="Rank (higher outranks)" />}
        </div>
        <div className="grid grid-cols-2 gap-1 text-xs">
          {Object.entries(Perm).map(([name, bit]) => (
            <label key={name} className="flex gap-1.5"><input type="checkbox" name="perm" value={bit} defaultChecked={!!role && (role.permissions & bit) !== 0} />{name.replaceAll('_', ' ').toLowerCase()}</label>
          ))}
        </div>
        <button className="btn">{role ? 'Save role' : 'Create role'}</button>
        {role && !role.isDefault && <button type="button" className="btn-ghost text-danger" onClick={() => confirm(`Delete role ${role.name}?`) && void run(() => api(`/servers/${details.id}/roles/${role.id}`, 'DELETE'))}>Delete</button>}
      </fieldset>
    </form>
  );
}

function ServerSettings({ close }: { close: () => void }) {
  const { details, me, run, selectServer, loadServers, channelId } = useStore();
  const [tab, setTab] = useState<'overview' | 'roles' | 'members'>('overview');
  if (!details) return null;
  const can = (p: number) => (details.myPermissions & p) !== 0;
  const owner = details.ownerId === me?.id;
  const channel = details.channels.find((c) => c.id === channelId);
  const exit = (method: string, path: string) => void run(async () => { await api(path, method); await selectServer(null); await loadServers(); close(); });

  return (
    <Modal title={details.name} onClose={close}>
      <div role="tablist" className="flex gap-1">
        {(['overview', 'roles', 'members'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={t === tab} className={`btn-ghost capitalize ${t === tab ? 'bg-raised font-semibold' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      {tab === 'overview' && (
        <div className="space-y-4">
          <p className="text-sm">Invite code: <code className="rounded bg-raised px-2 py-1 select-all">{details.inviteCode}</code>
            {can(Perm.MANAGE_SERVER) && <button className="btn-ghost" onClick={() => void run(() => api(`/servers/${details.id}/invite`, 'POST'))}>New code</button>}</p>
          {can(Perm.MANAGE_SERVER) && (
            <form className="flex gap-2" onSubmit={(e) => { const v = values(e); void run(async () => { await api(`/servers/${details.id}`, 'PATCH', v); }); }}>
              <input className="field" name="name" defaultValue={details.name} required maxLength={50} aria-label="Server name" /><button className="btn">Rename</button>
            </form>
          )}
          {can(Perm.MANAGE_CHANNELS) && channel && (
            <form key={channel.id} className="flex flex-wrap gap-2" onSubmit={(e) => { const v = values(e); void run(() => api(`/channels/${channel.id}`, 'PATCH', v)); }}>
              <span className="label w-full">Current channel</span>
              <input className="field !w-auto flex-1" name="name" defaultValue={channel.name} required maxLength={32} aria-label="Channel name" /><button className="btn">Rename</button>
              <button type="button" className="btn-ghost text-danger" onClick={() => confirm(`Delete #${channel.name} and its messages?`) && void run(() => api(`/channels/${channel.id}`, 'DELETE'))}>Delete</button>
            </form>
          )}
          {can(Perm.MANAGE_CHANNELS) && details.channels.filter((c) => c.type === 'voice').map((c) => (
            <p key={c.id} className="flex justify-between text-sm">🔊 {c.name}<button className="text-danger" onClick={() => confirm(`Delete ${c.name}?`) && void run(() => api(`/channels/${c.id}`, 'DELETE'))}>Delete</button></p>
          ))}
          {owner
            ? <button className="btn-ghost text-danger" onClick={() => confirm('Delete this server and everything in it?') && exit('DELETE', `/servers/${details.id}`)}>Delete server</button>
            : <button className="btn-ghost text-danger" onClick={() => confirm('Leave this server?') && exit('DELETE', `/servers/${details.id}/membership`)}>Leave server</button>}
        </div>
      )}
      {tab === 'roles' && (can(Perm.MANAGE_ROLES) ? (
        <div className="space-y-3">{details.roles.map((r) => <RoleEditor key={r.id} details={details} role={r} />)}<RoleEditor details={details} /></div>
      ) : <p className="text-muted">You need the Manage Roles permission.</p>)}
      {tab === 'members' && (
        <ul className="space-y-2">
          {details.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2">
              <Avatar user={m} size={28} /><span className="mr-auto">{m.displayName}</span>
              {can(Perm.MANAGE_ROLES) && details.roles.filter((r) => !r.isDefault).map((r) => (
                <label key={r.id} className="flex gap-1 text-xs">
                  <input type="checkbox" checked={m.roleIds.includes(r.id)} disabled={r.position >= details.myTopPosition}
                    onChange={(e) => void run(() => api(`/servers/${details.id}/members/${m.id}/roles/${r.id}`, e.target.checked ? 'PUT' : 'DELETE'))} />{r.name}
                </label>
              ))}
              {can(Perm.KICK_MEMBERS) && m.id !== me?.id && m.id !== details.ownerId && (
                <button className="text-sm text-danger" onClick={() => confirm(`Kick ${m.displayName}?`) && void run(() => api(`/servers/${details.id}/members/${m.id}`, 'DELETE'))}>Kick</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function Profile({ close }: { close: () => void }) {
  const { me, run, set } = useStore();
  if (!me) return null;
  return (
    <Modal title="Your profile" onClose={close}>
      <label className="flex cursor-pointer items-center gap-3">
        <Avatar user={me} size={72} /><span className="btn-ghost border border-line">Change avatar</span>
        <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const form = new FormData();
          form.set('file', file);
          void run(async () => { const u = await api<User>('/users/me/avatar', 'PUT', form); set({ me: { ...me, avatarUrl: u.avatarUrl } }); });
        }} />
      </label>
      <form className="space-y-3" onSubmit={(e) => { const v = values(e); void run(async () => { set({ me: await api<Me>('/users/me', 'PATCH', v) }); close(); }); }}>
        <label className="block"><span className="label">Display name</span><input className="field" name="displayName" defaultValue={me.displayName} required maxLength={32} /></label>
        <label className="block"><span className="label">About me</span><input className="field" name="bio" defaultValue={me.bio} maxLength={190} /></label>
        <label className="block"><span className="label">Status</span>
          <select className="field" name="status" defaultValue={me.status}>
            <option value="online">Online</option><option value="idle">Idle</option><option value="dnd">Do not disturb</option><option value="invisible">Invisible</option>
          </select>
        </label>
        <button className="btn">Save</button>
      </form>
    </Modal>
  );
}

function People({ close }: { close: () => void }) {
  const { run, loadDms, openChannel, set } = useStore();
  const [users, setUsers] = useState<User[] | null>(null);
  return (
    <Modal title="Find people" onClose={close}>
      <input className="field" autoFocus placeholder="Type at least 2 characters of a name" aria-label="Search users"
        onChange={(e) => {
          const q = e.target.value.trim();
          if (q.length >= 2) void run(async () => setUsers(await api(`/users/search?q=${encodeURIComponent(q)}`)));
          else setUsers(null);
        }} />
      <ul>{users?.map((u) => (
        <li key={u.id}>
          <button className="flex w-full items-center gap-2 rounded-lg p-2 text-left hover:bg-hover" onClick={() => void run(async () => {
            const dm = await api('/dms', 'POST', { userId: u.id });
            await loadDms();
            await openChannel(dm.id);
            set({ drawer: false });
            close();
          })}>
            <Avatar user={u} size={32} status />{u.displayName} <span className="text-sm text-muted">@{u.username}</span>
          </button>
        </li>
      ))}</ul>
      {users?.length === 0 && <p className="text-sm text-muted">No one found.</p>}
    </Modal>
  );
}

export default function Modals() {
  const { modal, set } = useStore();
  if (!modal) return null;
  const Component = { create: CreateServer, channel: CreateChannel, settings: ServerSettings, profile: Profile, people: People, appearance: AppearanceModal }[modal];
  return <Component close={() => set({ modal: null, error: null })} />;
}
