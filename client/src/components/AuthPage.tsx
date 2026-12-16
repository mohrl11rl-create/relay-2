import { useState, type FormEvent } from 'react';
import { api, setToken } from '../lib/api';
import { useStore } from '../store';

export default function AuthPage() {
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const { run, error, set } = useStore();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    await run(async () => {
      const session = await api(`/auth/${register ? 'register' : 'login'}`, 'POST', data);
      setToken(session.accessToken);
      set({ me: session.user });
    });
    setBusy(false);
  }

  return (
    <main className="grid h-full place-items-center overflow-y-auto bg-rail p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-base p-7 shadow-xl">
        <div>
          <p className="font-mono text-sm font-bold tracking-widest text-accent">◗ RELAY</p>
          <h1 className="mt-2 text-2xl font-bold">{register ? 'Create your account' : 'Welcome back'}</h1>
        </div>
        <label className="block"><span className="label">Email</span><input className="field" name="email" type="email" required autoComplete="email" /></label>
        {register && <label className="block"><span className="label">Username</span><input className="field" name="username" required pattern="[a-zA-Z0-9_]{3,32}" title="3-32 letters, numbers or underscores" autoComplete="username" /></label>}
        <label className="block"><span className="label">Password</span><input className="field" name="password" type="password" required minLength={register ? 8 : 1} autoComplete={register ? 'new-password' : 'current-password'} /></label>
        {error && <p role="alert" className="text-sm whitespace-pre-wrap text-danger">{error}</p>}
        <button className="btn w-full" disabled={busy}>{register ? 'Register' : 'Log in'}</button>
        <button type="button" className="w-full text-sm text-muted hover:text-ink" onClick={() => { setRegister(!register); set({ error: null }); }}>
          {register ? 'Already have an account? Log in' : 'New here? Create an account'}
        </button>
      </form>
    </main>
  );
}
