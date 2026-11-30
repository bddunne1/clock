// Entry point: node server/src/index.js  (env: PORT, PUNCHCLOCK_DATA_DIR, HOST)
// node:sqlite prints an ExperimentalWarning on Node 22; silence just that one before loading it.
const emit = process.emitWarning;
process.emitWarning = function (warning, ...args) {
  const type = typeof args[0] === 'string' ? args[0] : args[0]?.type;
  if (type === 'ExperimentalWarning' && String(warning?.message ?? warning).includes('SQLite')) return;
  return emit.call(process, warning, ...args);
};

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
  process.exit(1);
});

function shutdown(signal) {
  console.log(`[punchclock] ${signal} received, shutting down`);
  stopScheduler();
  server.close(() => {
    close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
