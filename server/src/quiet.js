// node:sqlite prints an ExperimentalWarning on Node 22. Import this module first, then load
// anything that touches node:sqlite with a dynamic import() so the filter is in place in time.
const emit = process.emitWarning;
process.emitWarning = function (warning, ...args) {
  const type = typeof args[0] === 'string' ? args[0] : args[0]?.type;
  if (type === 'ExperimentalWarning' && String(warning?.message ?? warning).includes('SQLite')) return;
  return emit.call(process, warning, ...args);
};
