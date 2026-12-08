// Run the HTTP server + scheduler until a stop signal (env: PORT, HOST, PUNCHCLOCK_DATA_DIR).
// Used by `node server/src/index.js`, `node server/src/main.js [serve]` and `PunchClockServer.exe [serve]`.
import { createApp } from '../app.js';
import { startScheduler } from '../jobs/scheduler.js';
import { startupLines } from '../lib/startupLog.js';

export function serve({ env = process.env } = {}) {
  const port = Number(env.PORT) || 8080;
  const host = env.HOST?.trim() || '0.0.0.0';
  const { app, ctx, close } = createApp();
  const stopScheduler = startScheduler(ctx);

  // Express 5 also calls this callback with a listen error; the 'error' handler below reports it.
  const server = app.listen(port, host, (err) => {
    if (err) return;
    for (const line of startupLines({ version: ctx.version, host, port, dataDir: ctx.dataDir })) console.log(line);
  });
  server.on('error', (err) => {
    console.error(`[punchclock] could not start server on port ${port}:`, err.message);
    stopScheduler();
    close();
    process.exit(1);
  });

  // Graceful shutdown. The Windows service wrapper (WinSW) stops the app with Ctrl+C → SIGINT
  // (Ctrl+Break → SIGBREAK, console close → SIGHUP). Idempotent: repeat signals are ignored while
  // stopping. Stop jobs, stop HTTP (force-close after 3 s), close the DB (checkpoints the WAL), exit 0.
  let stopping = false;
  let finished = false;
  function finish(code = 0) {
    if (finished) return;
    finished = true;
    try {
      close();
    } catch (err) {
      console.error('[punchclock] error closing database:', err.message);
      code = 1;
    } finally {
      process.exit(code);
    }
  }
  function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    console.log(`[punchclock] ${signal} received, shutting down`);
    stopScheduler();
    server.close(() => finish(0));
    server.closeIdleConnections?.();
    setTimeout(() => {
      server.closeAllConnections?.();
      finish(0);
    }, 3000).unref();
  }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, () => shutdown(sig));
  return server;
}
