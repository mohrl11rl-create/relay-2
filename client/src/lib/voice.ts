/** WebRTC mesh audio. The joiner sends offers to peers already in the room. */
import { useStore } from '../store';
import { api } from './api';
import { socket } from './socket';

interface Peer { pc: RTCPeerConnection; audio: HTMLAudioElement; pending: RTCIceCandidateInit[] }
const peers = new Map<string, Peer>();
let local: MediaStream | null = null;
let iceServers: RTCIceServer[] = [];

const setVoice = (patch: object) => useStore.setState((s) => ({ voice: { ...s.voice, ...patch } }));

function createPeer(id: string): Peer {
  const pc = new RTCPeerConnection({ iceServers });
  const audio = new Audio();
  audio.autoplay = true;
  local?.getTracks().forEach((t) => pc.addTrack(t, local!));
  pc.onicecandidate = (e) => e.candidate && socket.emit('voice:signal', { to: id, signal: { candidate: e.candidate.toJSON() } });
  pc.ontrack = (e) => { audio.srcObject = e.streams[0]; void audio.play().catch(() => {}); };
  const peer = { pc, audio, pending: [] };
  peers.set(id, peer);
  return peer;
}
function closePeer(id: string) {
  const p = peers.get(id);
  if (!p) return;
  p.pc.close();
  p.audio.srcObject = null;
  peers.delete(id);
}
export function teardown() {
  [...peers.keys()].forEach(closePeer);
  local?.getTracks().forEach((t) => t.stop());
  local = null;
  setVoice({ channelId: null, muted: false });
}

export async function joinVoice(channelId: string) {
  if (useStore.getState().voice.channelId) leaveVoice();
  if (!navigator.mediaDevices) throw new Error('Voice needs HTTPS (or localhost)');
  iceServers = (await api('/config')).iceServers;
  local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    .catch(() => { throw new Error('Microphone access was denied or no microphone was found'); });
  socket.emit('voice:join', { channelId });
}
export function leaveVoice() { socket.emit('voice:leave'); teardown(); }
export function toggleMute() {
  const muted = !useStore.getState().voice.muted;
  local?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
  setVoice({ muted });
}

export function bindVoiceEvents() {
  socket.on('voice:joined', async ({ channelId, peers: others }) => {
    setVoice({ channelId });
    for (const { socketId } of others) {
      const { pc } = createPeer(socketId);
      await pc.setLocalDescription(await pc.createOffer());
      socket.emit('voice:signal', { to: socketId, signal: { description: pc.localDescription } });
    }
  });
  socket.on('voice:signal', async ({ from, signal }) => {
    const peer = peers.get(from) ?? (signal.description?.type === 'offer' ? createPeer(from) : null);
    if (!peer) return;
    if (signal.description) {
      await peer.pc.setRemoteDescription(signal.description);
      for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c);
      if (signal.description.type === 'offer') {
        await peer.pc.setLocalDescription(await peer.pc.createAnswer());
        socket.emit('voice:signal', { to: from, signal: { description: peer.pc.localDescription } });
      }
    } else if (signal.candidate) {
      // Candidates can arrive before the description: queue them.
      if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(signal.candidate);
      else peer.pending.push(signal.candidate);
    }
  });
  socket.on('voice:state', ({ channelId, members }) =>
    useStore.setState((s) => ({ voice: { ...s.voice, rooms: { ...s.voice.rooms, [channelId]: members } } })));
  socket.on('voice:peer-left', ({ socketId }) => closePeer(socketId));
  socket.on('voice:left', teardown);
  socket.on('voice:error', (message: string) => { teardown(); useStore.setState({ error: message }); });
}
