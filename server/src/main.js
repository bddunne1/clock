// Single entry for the executable and dev:  node server/src/main.js [command ...]
//   (none) | serve · --version · reset-admin <user> <pass> · db quick-check|backup-dir|admins <file>
// Bundled by build/build-exe.mjs into PunchClockServer.exe. quiet.js must run before anything loads
// node:sqlite, hence the dynamic import (no top-level await: the bundle is CommonJS).
import './quiet.js';

import('./cli/dispatch.js')
  .then(({ main }) => main(process.argv.slice(2)))
  .then((code) => {
    if (typeof code === 'number') process.exitCode = code;
  })
  .catch((err) => {
    console.error('[punchclock] fatal:', err);
    process.exit(1);
  });
