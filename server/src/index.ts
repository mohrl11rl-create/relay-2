import { createServer } from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { migrate, pool } from './db.js';
import { ensureUploadDir, sweepUploads } from './modules/files.js';
import { initRealtime } from './realtime/io.js';

await migrate();
await ensureUploadDir();

const http = createServer(createApp());
const io = initRealtime(http);
http.listen(config.PORT, () => console.log(`Relay listening on :${config.PORT}`));

setInterval(() => void sweepUploads().catch(console.error), 3_600_000).unref();

// Graceful shutdown so containers stop cleanly.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    io.close(() => void pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
