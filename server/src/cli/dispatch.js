// Command dispatcher shared by `node server/src/main.js ...` and `PunchClockServer.exe ...`.
// main(argv, io) → exit code (number), or undefined for `serve` (keeps running until a stop signal).
import { appVersion, defaultDataDir } from '../resources.js';
import { resetAdmin } from './reset-admin.js';
import { adminNames, backupDir, quickCheck } from './dbtools.js';

export const USAGE = `Usage: PunchClockServer [command]
  (no command) | serve                 run the time clock server (env PORT, HOST, PUNCHCLOCK_DATA_DIR)
  --version                            print the version
  reset-admin <username> <newpassword> reset (or create) an admin login
  db quick-check <file>                print "<quick_check>|<PunchClock tables found (of 3)>", e.g. ok|3
  db backup-dir <file>                 print the configured backup folder (nothing when unset)
  db admins <file>                     print admin usernames, one per line
  --help                               show this help`;

const DB_COMMANDS = {
  'quick-check': (file) => [quickCheck(file)],
  'backup-dir': (file) => {
    const dir = backupDir(file);
    return dir ? [dir] : [];
  },
  admins: (file) => adminNames(file),
};

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, env = process.env, serve } = {}) {
  const out = (line) => stdout.write(`${line}\n`);
  const err = (line) => stderr.write(`${line}\n`);
  const [cmd, ...rest] = argv;

  if (cmd === undefined || cmd === 'serve') {
    if (rest.length) return usage(err);
    const start = serve ?? (await import('./serve.js')).serve;
    start({ env });
    return undefined;
  }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    out(appVersion());
    return 0;
  }
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    out(USAGE);
    return 0;
  }
  if (cmd === 'reset-admin') {
    const [username, password, ...extra] = rest;
    if (!username || !password || extra.length) {
      err('Usage: PunchClockServer reset-admin <username> <newpassword>');
      return 2;
    }
    const dataDir = defaultDataDir(env);
    try {
      const r = await resetAdmin({ dataDir, username, password });
      out(`Admin "${username}" ${r.created ? 'created' : 'password reset'} (data: ${dataDir}).`);
      return 0;
    } catch (e) {
      err(`Error: ${e.message}`);
      return 1;
    }
  }
  if (cmd === 'db') {
    const [sub, file, ...extra] = rest;
    const run = Object.hasOwn(DB_COMMANDS, sub ?? '') ? DB_COMMANDS[sub] : null;
    if (!run || !file || extra.length) {
      err('Usage: PunchClockServer db quick-check|backup-dir|admins <file>');
      return 2;
    }
    try {
      for (const line of run(file)) out(line);
      return 0;
    } catch (e) {
      err(`Error: ${e.message}`);
      return 1;
    }
  }
  return usage(err, `Unknown command: ${cmd}`);
}

function usage(err, msg) {
  if (msg) err(msg);
  err(USAGE);
  return 2;
}
