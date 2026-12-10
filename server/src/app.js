// Express app factory. createApp({ dataDir, now, mono, dbFile, clientIp, staticRoots }) → { app, ctx, close }.
import express from 'express';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { openDb } from './db/index.js';
import { newSecret } from './lib/auth.js';
import { FailureLimiter, monotonicFrom, monotonicNow } from './lib/rateLimit.js';
import { isBlockedStaticPath } from './lib/staticGuard.js';
import { initSettings } from './services/store.js';
import { errorHandler, fail } from './services/http.js';
import { kioskRouter } from './routes/kiosk.js';
import { setupRouter } from './routes/setup.js';
import { adminRouter } from './routes/admin.js';
import { appRoot, appVersion, defaultDataDir, isSea, webRoots } from './resources.js';

export { defaultDataDir };

function loadSecret(dataDir) {
  const file = path.join(dataDir, 'secret.key');
  if (!existsSync(file)) writeFileSync(file, newSecret(), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}

export function createApp({
  dataDir = defaultDataDir(),
  now,
  mono,
  dbFile,
  clientIp = (req) => req.socket.remoteAddress,
  staticRoots,
} = {}) {
  const ROOT = appRoot();
  const VERSION = appVersion();
  // Rate-limit windows use a monotonic clock: the real one in production; with an injected (test)
  // clock, one derived from it that ignores backward jumps.
  mono ??= now ? monotonicFrom(now) : monotonicNow;
  now ??= () => new Date();
  mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  // Web roots: repo folders in dev; in the executable, the embedded files extracted under <data>/app.
  const web = webRoots(dataDir);
  staticRoots = { ...web, ...staticRoots };
  const db = openDb(dbFile || path.join(dataDir, 'punchclock.db'));
  initSettings(db, now());

  const ctx = {
    db, now, dataDir, clientIp, version: VERSION,
    // Folders a backup_dir may not point into (DB copies there could be served or overwritten).
    appRoot: ROOT,
    protectedDirs: [
      ...(isSea() ? [] : ['kiosk', 'admin', 'shared', 'server', 'node_modules'].map((d) => path.join(ROOT, d))),
      ...[web.base, staticRoots.kiosk, staticRoots.admin, staticRoots.shared].filter(Boolean),
    ],
    secret: loadSecret(dataDir),
    pinLimiter: new FailureLimiter({ max: 5, windowMs: 60_000, lockMs: 30_000, mono }),
    loginLimiter: new FailureLimiter({ max: 5, windowMs: 60_000, mono }),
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
  app.use('/shared', express.static(staticRoots.shared, staticOpts));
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
