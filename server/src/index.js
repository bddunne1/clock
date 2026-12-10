// Entry point: node server/src/index.js  (env: PORT, HOST, PUNCHCLOCK_DATA_DIR). Same as `main.js serve`.
// quiet.js must run before anything loads node:sqlite, hence the dynamic import (no top-level await).
import './quiet.js';

import('./cli/serve.js')
  .then(({ serve }) => serve())
  .catch((err) => {
    console.error('[punchclock] failed to start:', err);
    process.exit(1);
  });
