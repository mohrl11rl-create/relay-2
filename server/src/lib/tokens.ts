import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { unauthorized } from './errors.js';

export const signAccessToken = (userId: string) =>
  jwt.sign({}, config.JWT_SECRET, { subject: userId, expiresIn: '15m', algorithm: 'HS256' });

export function verifyAccessToken(token: string): { userId: string; exp: number } {
  try {
    // Pinning the algorithm blocks "alg" confusion attacks.
    const p = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    return { userId: p.sub!, exp: p.exp! };
  } catch {
    throw unauthorized('Invalid or expired token');
  }
}

export const newOpaqueToken = () => randomBytes(32).toString('base64url');
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/* Signed file URLs: <img> tags cannot send an Authorization header. */
const fileKey = createHmac('sha256', config.JWT_SECRET).update('file-urls').digest();
const sign = (id: string, exp: number) => createHmac('sha256', fileKey).update(`${id}.${exp}`).digest('base64url');

export function signedFileUrl(id: string): string {
  const day = 86_400;
  const exp = (Math.floor(Date.now() / 1000 / day) + 2) * day; // stable per day, so browsers can cache
  return `/api/files/${id}?exp=${exp}&sig=${sign(id, exp)}`;
}
export function validSignature(id: string, exp: number, sig: string): boolean {
  const a = Buffer.from(sign(id, exp));
  const b = Buffer.from(sig);
  return exp > Date.now() / 1000 && a.length === b.length && timingSafeEqual(a, b);
}
