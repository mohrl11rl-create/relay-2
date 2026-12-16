import { useEffect, useState } from 'react';
import AuthPage from './components/AuthPage';
import Chat from './components/Chat';
import Modals from './components/Modals';
import Panels from './components/Panels';
import Sidebar from './components/Sidebar';
import { refreshSession } from './lib/api';
import { connectSocket, socket } from './lib/socket';
import { useStore } from './store';

export default function App() {
  const { me, set, error, drawer, modal } = useStore();
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    // Restore the session from the refresh cookie after a page reload.
    void refreshSession().then((s) => s && set({ me: s.user })).finally(() => setBooting(false));
  }, [set]);
  useEffect(() => {
    if (!me?.id) return;
    connectSocket();
    return () => { socket.disconnect(); };
  }, [me?.id]);

  if (booting) return <p className="grid h-full place-items-center text-muted">Loading…</p>;
  if (!me) return <AuthPage />;
  return (
    <div className="flex h-dvh">
      <Sidebar />
      {drawer && <button className="fixed inset-0 z-20 bg-black/50 md:hidden" aria-label="Close navigation" onClick={() => set({ drawer: false })} />}
      <Chat />
      <Panels />
      <Modals />
      {error && !modal && (
        <button role="alert" onClick={() => set({ error: null })} className="fixed top-14 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-lg bg-danger px-4 py-2 text-sm text-white shadow-lg">{error} ✕</button>
      )}
    </div>
  );
}
