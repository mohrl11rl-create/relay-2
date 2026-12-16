import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { z, ZodError } from 'zod';
import { config } from './config.js';
import { pool } from './db.js';
import { HttpError } from './lib/errors.js';
import { api, openApiDocument, route } from './lib/route.js';
import './modules/auth.js';
import './modules/users.js';
import './modules/files.js';
import './modules/servers.js';
import './modules/messages.js';

route({ method: 'get', path: '/config', summary: 'WebRTC configuration', handler: async () => ({ iceServers: JSON.parse(config.ICE_SERVERS) }) });

export function createApp() {
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'", 'ws:', 'wss:'],
        'upgrade-insecure-requests': config.COOKIE_SECURE === 'true' ? [] : null,
      },
    },
  }));
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); });
  app.get('/api/openapi.json', (_req, res) => { res.json(openApiDocument()); });
  app.use('/api', api);
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }); });

  // In production the API also serves the built React app (single origin, no CORS).
  const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  if (existsSync(web)) {
    app.use(express.static(web));
    app.get('/{*splat}', (_req, res) => { res.sendFile(path.join(web, 'index.html')); });
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ZodError) return void res.status(400).json({ error: z.prettifyError(err) });
    if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof multer.MulterError) return void res.status(413).json({ error: 'File is too large or invalid' });
    if (err.type === 'entity.parse.failed') return void res.status(400).json({ error: 'Invalid JSON' });
    if (err.type === 'entity.too.large') return void res.status(413).json({ error: 'Request is too large' });
    console.error(err); // details stay in the log, never in the response
    res.status(500).json({ error: 'Internal server error' });
  };
  app.use(onError);
  return app;
}
