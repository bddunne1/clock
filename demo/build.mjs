// Builds the static, server-less demo (real kiosk + admin UI, fake in-browser API).
// Usage: node demo/build.mjs [outDir]   (default demo/dist). Not part of the installed app.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] || join(root, 'demo', 'dist'));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const skip = (src) => !/(\/test|CLAUDE\.md)$/.test(src);
for (const d of ['kiosk', 'admin', 'shared']) cpSync(join(root, d), join(out, d), { recursive: true, filter: skip });
cpSync(join(root, 'admin/test/mock-api.mjs'), join(out, 'mock-api.js'));
cpSync(join(root, 'admin/test/mock-pto.mjs'), join(out, 'mock-pto.js')); // PTO part of the mock (imported by mock-api)
cpSync(join(root, 'admin/test/mock-start.mjs'), join(out, 'mock-start.js')); // start-of-day rule part of the mock (imported by mock-api)
cpSync(join(root, 'admin/test/mock-vacation.mjs'), join(out, 'mock-vacation.js')); // vacation bank part of the mock (imported by mock-api)
for (const f of ['demo-mock.js', 'demo-api.js']) cpSync(join(root, 'demo', f), join(out, f));
cpSync(join(root, 'demo/shell.html'), join(out, 'index.html'));

const edit = (rel, fn) => { const p = join(out, rel); writeFileSync(p, fn(readFileSync(p, 'utf8'))); };
edit('mock-api.js', (s) => {
  let t = s;
  for (const m of ['mock-pto', 'mock-start', 'mock-vacation']) { const n = t.replace(`from './${m}.mjs'`, `from './${m}.js'`); if (n === t) throw new Error(`mock-api.js: ${m} import rewrite failed`); t = n; }
  return t;
});
edit('shared/tokens.css', (s) => s.replaceAll('url("/shared/fonts/', 'url("fonts/'));
for (const app of ['kiosk', 'admin']) {
  edit(`${app}/index.html`, (s) => {
    const t = s.replaceAll('"/shared/', '"../shared/').replace('<head>', '<head>\n  <script src="../demo-api.js"></script>');
    if (t.includes('"/shared/') || !t.includes('demo-api.js')) throw new Error(`${app}/index.html: path rewrite failed`);
    return t;
  });
}
console.log('demo built in', out);
