// Express app factory. createApp({ dataDir, now, dbFile, clientIp }) → { app, ctx, close }.
import express from 'express';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openDb } from './db/index.js';
import { newSecret } from './lib/auth.js';
import { FailureLimiter } from './lib/rateLimit.js';
import { isBlockedStaticPath } from './lib/staticGuard.js';
import { initSettings } from './services/store.js';
import { errorHandler, fail } from './services/http.js';
import { kioskRouter } from './routes/kiosk.js';
import { setupRouter } from './routes/setup.js';
import { adminRouter } from './routes/admin.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

function loadSecret(dataDir) {
  const file = path.join(dataDir, 'secret.key');
  if (!existsSync(file)) writeFileSync(file, newSecret(), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}

export const defaultDataDir = () => path.resolve(process.env.PUNCHCLOCK_DATA_DIR || path.join(ROOT, 'data'));

export function createApp({
  dataDir = defaultDataDir(),
  now = () => new Date(),
  dbFile,
  clientIp = (req) => req.socket.remoteAddress,
  staticRoots = { kiosk: path.join(ROOT, 'kiosk'), admin: path.join(ROOT, 'admin') },
} = {}) {
  mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  const db = openDb(dbFile || path.join(dataDir, 'punchclock.db'));
  initSettings(db, now());

  const ctx = {
    db, now, dataDir, clientIp, version: VERSION,
    secret: loadSecret(dataDir),
    pinLimiter: new FailureLimiter({ max: 5, windowMs: 60_000, lockMs: 30_000, now }),
    loginLimiter: new FailureLimiter({ max: 5, windowMs: 60_000, now }),
  };

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  const api = express.Router();
  api.use(express.json({ limit: '100kb' }));
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.get('/health', (_req, res) => res.json({ ok: true, version: VERSION }));
  api.use('/kiosk', kioskRouter(ctx));
  api.use('/setup', setupRouter(ctx));
  api.use('/admin', adminRouter(ctx));
  api.use((_req, _res) => fail(404, 'NOT_FOUND', 'Unknown API endpoint'));
  app.use('/api', api, errorHandler);

  const staticOpts = { index: 'index.html', setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') };
  app.use((req, res, next) => {
    if (!isBlockedStaticPath(req.path)) return next();
    res.status(404).type('text/plain').send('Not found');
  });
  app.use('/shared', express.static(path.join(ROOT, 'shared'), staticOpts));
  app.use('/admin', express.static(staticRoots.admin, staticOpts));
  app.use('/', express.static(staticRoots.kiosk, staticOpts));
  app.use(errorHandler);

  return {
    app,
    ctx,
    close() {
      if (!db.isOpen) return;
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        /* in-memory or busy: close() still checkpoints */
      }
      db.close();
    },
  };
}
