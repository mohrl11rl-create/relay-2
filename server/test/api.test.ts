/**
 * End-to-end tests against a real PostgreSQL.
 * TEST_DATABASE_URL must point at a DISPOSABLE database: its public schema is wiped.
 */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://relay:relay@localhost:5432/relay_test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.UPLOAD_DIR = './uploads-test';

let http: Server, base: string, db: typeof import('../src/db.js');
let io: { close: () => void };
const sockets: Socket[] = [];

before(async () => {
  db = await import('../src/db.js');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await db.migrate();
  await (await import('../src/modules/files.js')).ensureUploadDir();
  http = createServer((await import('../src/app.js')).createApp());
  io = (await import('../src/realtime/io.js')).initRealtime(http);
  await new Promise<void>((r) => http.listen(0, r));
  base = `http://localhost:${(http.address() as any).port}`;
});
after(async () => {
  sockets.forEach((s) => s.close());
  io.close();
  await db.pool.end();
  await (await import('node:fs/promises')).rm('./uploads-test', { recursive: true, force: true });
});

async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const form = body instanceof FormData;
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && !form && { 'content-type': 'application/json' }), ...headers },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, headers: res.headers };
}
const register = async (name: string) => {
  const r = await call(null, 'POST', '/auth/register', { email: `${name}@test.dev`, username: name, password: 'password123' });
  assert.equal(r.status, 200);
  return { token: r.body.accessToken as string, id: r.body.user.id as string, cookie: r.headers.get('set-cookie')!.split(';')[0] };
};
const listen = (token: string) => new Promise<Socket>((resolve, reject) => {
  const s = connect(base, { auth: { token }, transports: ['websocket'] });
  sockets.push(s);
  s.once('ready', () => resolve(s)).once('connect_error', reject);
});
const next = (s: Socket, event: string) => new Promise<any>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no ${event}`)), 3000);
  s.once(event, (d) => { clearTimeout(t); resolve(d); });
});

let alice: Awaited<ReturnType<typeof register>>, bob: typeof alice, eve: typeof alice;
let serverId: string, channelId: string, messageId: string, invite: string;

test('registration, login, validation', async () => {
  [alice, bob, eve] = [await register('alice'), await register('bob'), await register('eve')];
  assert.equal((await call(null, 'POST', '/auth/register', { email: 'alice@test.dev', username: 'x_new', password: 'password123' })).status, 409);
  assert.equal((await call(null, 'POST', '/auth/register', { email: 'bad', username: 'a', password: '1' })).status, 400);
  assert.equal((await call(null, 'POST', '/auth/login', { email: 'alice@test.dev', password: 'wrong' })).status, 401);
  assert.equal((await call(null, 'GET', '/servers')).status, 401);
  assert.equal((await call(alice.token, 'GET', '/servers/not-a-uuid')).status, 400);
});

test('refresh tokens rotate and replay kills the session', async () => {
  const first = await call(null, 'POST', '/auth/refresh', undefined, { cookie: alice.cookie });
  assert.equal(first.status, 200);
  const rotated = first.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await call(null, 'POST', '/auth/refresh', undefined, { cookie: alice.cookie })).status, 401);
  assert.equal((await call(null, 'POST', '/auth/refresh', undefined, { cookie: rotated })).status, 401);
});

test('servers, invites and real-time delivery', async () => {
  serverId = (await call(alice.token, 'POST', '/servers', { name: 'Test Guild' })).body.id;
  const details = (await call(alice.token, 'GET', `/servers/${serverId}`)).body;
  channelId = details.channels.find((c: any) => c.type === 'text').id;
  invite = details.inviteCode;
  assert.equal((await call(eve.token, 'GET', `/servers/${serverId}`)).status, 404);
  assert.equal((await call(bob.token, 'POST', '/invites/join', { code: invite })).status, 200);

  const bobSocket = await listen(bob.token);
  const incoming = next(bobSocket, 'message:new');
  const ping = next(bobSocket, 'notification:new');
  const sent = await call(alice.token, 'POST', `/channels/${channelId}/messages`, { content: 'hello @bob, 100% sure' });
  assert.equal(sent.status, 200);
  messageId = sent.body.id;
  assert.equal((await incoming).content, 'hello @bob, 100% sure');
  assert.equal((await ping).type, 'mention');
});

test('outsiders cannot read, write, react or search', async () => {
  assert.equal((await call(eve.token, 'GET', `/channels/${channelId}/messages`)).status, 404);
  assert.equal((await call(eve.token, 'POST', `/channels/${channelId}/messages`, { content: 'x' })).status, 404);
  assert.equal((await call(eve.token, 'PUT', `/messages/${messageId}/reactions/${encodeURIComponent('👍')}`)).status, 404);
  assert.deepEqual((await call(eve.token, 'GET', '/search/messages?q=hello')).body, []);
});

test('replies, edits, reactions, search', async () => {
  const reply = await call(bob.token, 'POST', `/channels/${channelId}/messages`, { content: 'hi!', replyToId: messageId });
  assert.equal(reply.body.replyTo.id, messageId);
  assert.equal((await call(bob.token, 'PATCH', `/messages/${messageId}`, { content: 'hacked' })).status, 403);
  assert.equal((await call(bob.token, 'DELETE', `/messages/${messageId}`)).status, 403);
  assert.ok((await call(alice.token, 'PATCH', `/messages/${messageId}`, { content: 'hello @bob, edited 100%' })).body.editedAt);
  const thumbs = encodeURIComponent('👍');
  assert.equal((await call(bob.token, 'PUT', `/messages/${messageId}/reactions/${thumbs}`)).status, 204);
  assert.equal((await call(bob.token, 'PUT', `/messages/${messageId}/reactions/nope`)).status, 400);
  const history = (await call(bob.token, 'GET', `/channels/${channelId}/messages`)).body;
  assert.deepEqual(history[0].reactions, [{ emoji: '👍', userIds: [bob.id] }]);
  // "%" is matched literally, not as a wildcard
  assert.equal((await call(bob.token, 'GET', `/search/messages?q=${encodeURIComponent('0%')}`)).body.length, 1);
  assert.equal((await call(bob.token, 'GET', `/search/messages?q=${encodeURIComponent('%%')}`)).body.length, 0);
});

test('roles cannot be used to escalate privileges', async () => {
  assert.equal((await call(bob.token, 'POST', `/servers/${serverId}/channels`, { name: 'x', type: 'text' })).status, 403);
  const mod = (await call(alice.token, 'POST', `/servers/${serverId}/roles`, { name: 'Mod', color: '#22c55e', permissions: 256 /* MANAGE_ROLES */, position: 5 })).body;
  assert.equal((await call(alice.token, 'PUT', `/servers/${serverId}/members/${bob.id}/roles/${mod.id}`)).status, 204);
  const admin = { name: 'Sneaky', color: '#000000', permissions: 2048, position: 1 };
  assert.equal((await call(bob.token, 'POST', `/servers/${serverId}/roles`, admin)).status, 403);
  assert.equal((await call(bob.token, 'PATCH', `/servers/${serverId}/roles/${mod.id}`, { permissions: 4095 })).status, 403);
  assert.equal((await call(bob.token, 'DELETE', `/servers/${serverId}/members/${alice.id}`)).status, 403);
});

test('uploads: type sniffing, ownership and signed URLs', async () => {
  const form = new FormData();
  form.set('file', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'évil.png');
  const up = await call(alice.token, 'POST', '/files', form);
  assert.equal(up.body.mime, 'application/octet-stream');
  assert.equal(up.body.name, 'évil.png');
  const download = await fetch(base + up.body.url);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition')!, /^attachment/);
  assert.equal((await fetch(base + up.body.url.replace(/sig=./, 'sig=_'))).status, 403);
  assert.equal((await call(bob.token, 'POST', `/channels/${channelId}/messages`, { attachmentIds: [up.body.id] })).status, 400);
  assert.equal((await call(alice.token, 'POST', `/channels/${channelId}/messages`, { attachmentIds: [up.body.id] })).body.attachments.length, 1);
});

test('direct messages are private', async () => {
  const dm = (await call(alice.token, 'POST', '/dms', { userId: bob.id })).body;
  assert.equal((await call(bob.token, 'POST', '/dms', { userId: alice.id })).body.id, dm.id);
  assert.equal((await call(alice.token, 'POST', `/channels/${dm.id}/messages`, { content: 'secret' })).status, 200);
  assert.equal((await call(eve.token, 'GET', `/channels/${dm.id}/messages`)).status, 404);
  assert.equal((await call(bob.token, 'GET', '/notifications')).body[0].type, 'dm');
});

test('profiles: customisation, images and validation', async () => {
  const saved = await call(alice.token, 'PATCH', '/users/me', { pronouns: 'she/her', customStatus: 'Sketching', accentColor: '#3366ff' });
  assert.equal(saved.body.accentColor, '#3366ff');
  assert.equal(saved.body.pronouns, 'she/her');
  assert.equal((await call(alice.token, 'PATCH', '/users/me', { accentColor: 'red;background:url(x)' })).status, 400);
  assert.equal((await call(alice.token, 'PATCH', '/users/me', { accentColor: null })).body.accentColor, null);

  const image = () => { const f = new FormData(); f.set('file', new Blob([Buffer.from('GIF89a-test')]), 'a.gif'); return f; };
  assert.ok((await call(alice.token, 'PUT', '/users/me/banner', image())).body.bannerUrl);
  assert.ok((await call(alice.token, 'PUT', '/users/me/avatar', image())).body.avatarUrl);
  // Replacing the avatar must not release the banner to the cleanup job.
  const kept = await db.query('SELECT 1 FROM attachments a JOIN users u ON a.id IN (u.avatar_id, u.banner_id) WHERE u.id = $1 AND a.is_avatar', [alice.id]);
  assert.equal(kept.length, 2);
  assert.equal((await call(alice.token, 'DELETE', '/users/me/banner')).body.bannerUrl, null);

  const seen = (await call(eve.token, 'GET', `/users/${alice.id}/profile`)).body;
  assert.equal(seen.customStatus, 'Sketching');
  assert.deepEqual(seen.mutualServers, []); // never reveals servers the viewer is not in
  assert.equal(seen.email, undefined);
});

test('kicked members stop receiving events immediately', async () => {
  const bobSocket = await listen(bob.token);
  let leaked = false;
  bobSocket.on('message:new', () => { leaked = true; });
  assert.equal((await call(alice.token, 'DELETE', `/servers/${serverId}/members/${bob.id}`)).status, 204);
  await call(alice.token, 'POST', `/channels/${channelId}/messages`, { content: 'after kick' });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(leaked, false);
  assert.equal((await call(bob.token, 'GET', `/channels/${channelId}/messages`)).status, 404);
});
