// Forgotten admin password recovery, run on the kiosk PC itself:
//   node server/src/cli/reset-admin.js <username> <newpassword>      (or: npm run reset-admin -- <u> <p>)
// Creates the admin if missing, signs out that admin's sessions, writes audit row admin.reset_cli.
// Uses PUNCHCLOCK_DATA_DIR (default ./data). Safe to run while the service is running (SQLite WAL).
import '../quiet.js';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function resetAdmin({ dataDir, username, password, now = new Date() }) {
  const { openDb } = await import('../db/index.js');
  const { hashPassword } = await import('../lib/auth.js');
  const { initSettings, audit } = await import('../services/store.js');
  const { validateCredentials } = await import('../services/admins.js');
  validateCredentials({ username, password });
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(path.join(dataDir, 'punchclock.db'));
  try {
    initSettings(db, now);
    const hash = await hashPassword(password);
    const ts = now.toISOString();
    const existing = db.prepare('SELECT id, username FROM admins WHERE username = ?').get(username.trim());
    let id;
    if (existing) {
      id = existing.id;
      db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hash, id);
      db.prepare('DELETE FROM sessions WHERE admin_id = ?').run(id);
    } else {
      id = Number(db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
        .run(username.trim(), hash, ts).lastInsertRowid);
    }
    audit(db, {
      ts, adminId: null, action: 'admin.reset_cli', entity: 'admin', entityId: id,
      after: { id, username: existing?.username ?? username.trim(), created: !existing },
      reason: 'Password reset from command line on the server PC',
    });
    return { id, created: !existing };
  } finally {
    db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [username, password] = process.argv.slice(2);
  if (!username || !password) {
    console.error('Usage: node server/src/cli/reset-admin.js <username> <newpassword>');
    process.exit(2);
  }
  const { defaultDataDir } = await import('../app.js');
  const dataDir = defaultDataDir();
  try {
    const r = await resetAdmin({ dataDir, username, password });
    console.log(`Admin "${username}" ${r.created ? 'created' : 'password reset'} (data: ${dataDir}).`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
