// Entry point: node server/src/index.js  (env: PORT, HOST, PUNCHCLOCK_DATA_DIR)
import './quiet.js';

const { createApp } = await import('./app.js');
const { startScheduler } = await import('./jobs/scheduler.js');

const port = Number(process.env.PORT) || 8080;
const host = process.env.HOST || '0.0.0.0';
const { app, ctx, close } = createApp();
const stopScheduler = startScheduler(ctx);

const server = app.listen(port, host, () => {
  console.log(`[punchclock] v${ctx.version} listening on http://${host}:${port}  (data: ${ctx.dataDir})`);
});
server.on('error', (err) => {
  console.error(`[punchclock] could not start server on port ${port}:`, err.message);
  stopScheduler();
  close();
  process.exit(1);
});

// Graceful shutdown (the Windows service wrapper sends Ctrl+C → SIGINT): stop jobs, stop HTTP,
// close the DB (checkpoints the WAL), exit 0.
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[punchclock] ${signal} received, shutting down`);
  stopScheduler();
  const finish = () => {
    close();
    process.exit(0);
  };
  server.close(finish);
  server.closeIdleConnections?.();
  setTimeout(() => {
    server.closeAllConnections?.();
    finish();
  }, 3000).unref();
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => shutdown(sig));
