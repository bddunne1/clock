# build/ — server executable (PunchClockServer.exe)

The PunchClock server ships as ONE Windows executable, `PunchClockServer.exe`, built with Node's Single
Executable Application (SEA) feature. The PC needs no Node.js or npm. (`PunchClock.exe` is the separate
Electron desktop app in `desktop/`.)

## Build

```sh
npm ci                                   # once: installs the dev tools (esbuild, postject)
npm run build:exe                        # → dist/PunchClockServer.exe   (Windows x64)
npm run build:exe -- --target linux-x64  # → dist/punchclock-server       (for local testing)
npm run test:exe                         # smoke-tests the real linux binary (builds it if stale)
```

Options: `--target win-x64|linux-x64|linux-arm64|darwin-x64|darwin-arm64` (default `win-x64`), `--out <dir>`
(default `dist`). Works on Linux, macOS or Windows build hosts (needs network for the first build; `tar` for
non-Windows targets). Behind an HTTPS proxy set `NODE_USE_ENV_PROXY=1`.

## What happens

1. **Bundle** `server/src/main.js` with esbuild into one CommonJS file (`--platform=node --format=cjs
   --target=node24`, `import.meta.url` defined as `undefined`; any esbuild warning fails the build).
2. **Assets** (SEA assets, read by `server/src/resources.js`):
   - `web/kiosk/**`, `web/admin/**`, `web/shared/**`: runtime files only (no `test/`, `screenshots/`,
     `*.md`, dotfiles, nothing the static guard would refuse to serve),
   - `migrations/NNN_*.sql`,
   - `manifest.json`: `{ version (from package.json), hash (web content), web: [...], migrations: [...] }`.
3. **Node runtime**: pinned `NODE_VERSION` in `lib/node-dist.mjs` (24.23.0, Node 24 LTS). Downloaded from
   nodejs.org/dist (`win-x64/node.exe`, or the `.tar.gz` for linux/darwin), verified against that release's
   `SHASUMS256.txt`, cached in `build/.cache/` (gitignored).
4. **Blob**: `node --experimental-sea-config` with a Node of the SAME version (this node if it matches,
   else the downloaded host build). `useSnapshot`/`useCodeCache` false (portable across OS),
   `execArgv: ["--disable-warning=ExperimentalWarning"]`, `execArgvExtension: "none"` (NODE_OPTIONS ignored),
   SEA warning disabled.
5. **Inject** with postject (`NODE_SEA_BLOB`, fuse `NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2`).
   For Windows the Authenticode signature of node.exe is stripped first (injecting would invalidate it), so
   PunchClockServer.exe is **unsigned**. postject prints harmless `Can't find string offset` warnings for ELF.
6. **Output**: `dist/PunchClockServer.exe` / `dist/punchclock-server` + `dist/SHA256SUMS.txt` (only the server exe lines are
   rewritten; other lines, e.g. the desktop app, are kept). `dist/` is gitignored.

## Runtime (inside the exe)

- Data dir: `PUNCHCLOCK_DATA_DIR`, else `<folder of the exe>\data`.
- Web files are extracted once to `<data>\app\<version>-<hash>\` (verified/repaired each start, old
  versions removed) and served by the normal express.static + static guard. `backup_dir` may not point into
  `<data>\app` nor be the exe folder.
- CLI: `PunchClockServer.exe [serve] | --version | --help | reset-admin <user> <pass> |
  db quick-check|backup-dir|admins <file>` (same as `node server/src/main.js ...` in dev).
