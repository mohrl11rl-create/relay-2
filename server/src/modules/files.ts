import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, query } from '../db.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { route } from '../lib/route.js';
import { publicUser } from '../lib/serialize.js';
import { signedFileUrl, validSignature } from '../lib/tokens.js';
import { broadcastPresence } from '../realtime/io.js';

const dir = path.resolve(config.UPLOAD_DIR);
export const ensureUploadDir = () => mkdir(dir, { recursive: true });

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
}).single('file');

const uploadLimit = rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: (req) => req.userId!, skip: () => config.NODE_ENV === 'test' });

/** Identify images by their magic bytes; the client-supplied MIME type is never trusted. */
export function sniffImage(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function store(userId: string, file: Express.Multer.File, isAvatar: boolean) {
  const mime = sniffImage(file.buffer) ?? 'application/octet-stream';
  if (isAvatar && !mime.startsWith('image/')) throw badRequest('Profile images must be PNG, JPEG, GIF or WebP');
  // multer exposes names as latin1; recover UTF-8 and strip any path or control characters.
  const name = path.basename(Buffer.from(file.originalname, 'latin1').toString('utf8')).replace(/[\x00-\x1f]/g, '').slice(0, 120) || 'file';
  const row = await one(
    'INSERT INTO attachments (uploader_id, is_avatar, name, mime, size) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [userId, isAvatar, name, mime, file.size]);
  await writeFile(path.join(dir, row.id), file.buffer); // on-disk name is our UUID, never user input
  return row;
}

route({
  method: 'post', path: '/files', summary: 'Upload an attachment (multipart field "file")', use: [uploadLimit, upload],
  handler: async ({ req, userId }) => {
    if (!req.file) throw badRequest('No file provided');
    const f = await store(userId, req.file, false);
    return { id: f.id, name: f.name, mime: f.mime, size: f.size, url: signedFileUrl(f.id) };
  },
});

/* Profile images. `is_avatar` marks a file as a profile image, which protects it from the cleanup job. */
for (const [kind, column] of [['avatar', 'avatar_id'], ['banner', 'banner_id']] as const) {
  const replace = async (userId: string, fileId: string | null) => {
    const old = await one(`SELECT ${column} AS id FROM users WHERE id = $1`, [userId]);
    if (old?.id) await query('UPDATE attachments SET is_avatar = false WHERE id = $1', [old.id]);
    const user = await one(`UPDATE users SET ${column} = $2 WHERE id = $1 RETURNING *`, [userId, fileId]);
    await broadcastPresence(userId, true);
    return publicUser(user);
  };
  route({
    method: 'put', path: `/users/me/${kind}`, summary: `Upload a new ${kind} (multipart field "file")`, use: [uploadLimit, upload],
    handler: async ({ req, userId }) => {
      if (!req.file) throw badRequest('No file provided');
      return replace(userId, (await store(userId, req.file, true)).id);
    },
  });
  route({
    method: 'delete', path: `/users/me/${kind}`, summary: `Remove my ${kind}`,
    handler: async ({ userId }) => replace(userId, null),
  });
}

route({
  method: 'get', path: '/files/:fileId', summary: 'Download a file through its signed URL', public: true,
  query: z.object({ exp: z.coerce.number(), sig: z.string() }),
  handler: async ({ res, params, query: q }) => {
    if (!validSignature(params.fileId, q.exp, q.sig)) throw forbidden('Link expired or invalid');
    const f = await one('SELECT * FROM attachments WHERE id = $1', [params.fileId]);
    if (!f) throw notFound();
    // Only verified images render inline; everything else (HTML, SVG, ...) is forced to download.
    const disposition = f.mime.startsWith('image/') ? 'inline' : 'attachment';
    res.set({
      'Content-Type': f.mime,
      'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=86400',
    });
    await new Promise<void>((resolve, reject) =>
      res.sendFile(path.join(dir, f.id), { dotfiles: 'allow' }, (err) => (err ? reject(notFound()) : resolve())));
  },
});

/** Removes uploads never attached to a message, and files whose database row is gone. */
export async function sweepUploads() {
  await query(`DELETE FROM attachments WHERE message_id IS NULL AND NOT is_avatar AND created_at < now() - interval '24 hours'`);
  const live = new Set((await query<{ id: string }>('SELECT id FROM attachments')).map((r) => r.id));
  for (const name of await readdir(dir)) {
    const file = path.join(dir, name);
    if (!live.has(name) && Date.now() - (await stat(file)).mtimeMs > 3_600_000) await unlink(file);
  }
}
