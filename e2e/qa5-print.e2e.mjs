// QA round 5 (compact detail print, commit 0b36bbb) e2e: Playwright, real server, 15 employees × two weeks of punches.
// Print detail PDF: no signature lines, no forced page break per employee, pages well below the employee count,
// no week table split across pages, no employee name orphaned at a page bottom (pay rules collapsed, open, + punches).
// Print summary: still one landscape page. Markers: tiny text tokens injected into the DOM, located per page with pdftotext.
// Run: TZ=America/Chicago node e2e/qa5-print.e2e.mjs [screenshotDir]
import path from 'node:path';
import { chromium, check, failed, startReal, login, pdfText, ymd, addDays, at } from './qa5-lib.mjs';

const srv = await startReal('qa5-print', process.argv[2]);
const { base, api, shots } = srv;
let browser;
try {
  await api('POST', '/api/setup', { username: 'qa', password: 'password123' });
  // Period = the last two full Sun–Sat weeks before today
  const today = new Date();
  let end = addDays(today, -1);
  while (end.getDay() !== 6) end = addDays(end, -1);
  const start = addDays(end, -13);
  const S = ymd(start), E = ymd(end);
  check((await api('PATCH', '/api/admin/settings', { pay_period_anchor: S, company_name: 'QA Print Co' })).status === 200, `period ${S} – ${E}`);
  await api('POST', '/api/admin/holidays', { date: ymd(addDays(start, 11)), name: 'QA Holiday' });
  const names = [['Ana', 'Aaron'], ['Ben', 'Baker'], ['Cara', 'Castillo-Montgomery'], ['Dev', 'Dunn'], ['Eli', 'Estrada'], ['Fay', 'Fischer'],
    ['Gus', 'Garcia'], ['Hana', 'Hoffmann'], ['Ivan', 'Ito'], ['Jo', 'Johnson'], ['Kim', 'Kowalczyk'], ['Lee', 'Lopez'], ['Max', 'Moore'],
    ['Nia', 'Nakamura'], ['Oscar', 'Okonkwo-Richardson']];
  const emps = [];
  for (const [i, [f, l]] of names.entries()) {
    emps.push((await api('POST', '/api/admin/employees', { first_name: f, last_name: l, employee_code: `Q${i + 1}`, hire_date: '2020-03-01', vacation_days_per_year: 10 })).data.employee);
  }
  let bad = 0;
  for (const [i, e] of emps.entries()) {
    for (let d = 0; d < 14; d++) {
      const day = addDays(start, d);
      if (day.getDay() === 0 || day.getDay() === 6) continue;
      if ((i + d) % 9 === 0) continue; // a few days off
      const inM = [50, 0, 5, 20, 35, 45][(i + d) % 6]; // 7:50 … 8:45: early, on time, late bands
      const fri = day.getDay() === 5;
      const out = fri ? [14, 25] : [[16, 45], [16, 55], [17, 0], [17, 10]][(i * 3 + d) % 4];
      const inH = inM >= 50 ? 7 : 8;
      if (i % 4 === 1 && !fri) { // lunch punched out/in
        bad += (await api('POST', '/api/admin/entries', { employee_id: e.id, clock_in: at(day, inH, inM), clock_out: at(day, 12, 0), reason: 'qa' })).status !== 201;
        bad += (await api('POST', '/api/admin/entries', { employee_id: e.id, clock_in: at(day, 12, 40), clock_out: at(day, ...out), reason: 'qa' })).status !== 201;
      } else {
        bad += (await api('POST', '/api/admin/entries', { employee_id: e.id, clock_in: at(day, inH, inM), clock_out: at(day, ...out), reason: 'qa' })).status !== 201;
      }
    }
  }
  check(bad === 0, `seeded two weeks of punches for ${emps.length} employees`);
  for (const [i, d, n] of [[2, 3, 1], [5, 9, 0.5], [9, 4, 1], [9, 5, 1], [13, 10, 0.5]]) {
    await api('POST', `/api/admin/employees/${emps[i].id}/vacation`, { kind: 'use', date: ymd(addDays(start, d)), days: n, confirm: true });
  }
  for (const [i, d] of [[4, 2], [11, 8]]) await api('POST', `/api/admin/employees/${emps[i].id}/pto`, { kind: 'use', date: ymd(addDays(start, d)), hours: 4, confirm: true });

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.addInitScript(() => { window.__prints = []; window.print = () => { window.__prints.push(document.body.className); }; });
  const p = await ctx.newPage();
  const pageErrors = [];
  p.on('pageerror', (e) => pageErrors.push(String(e)));
  await login(p, base);
  await p.goto(`${base}/admin/#/timesheets?start=${S}&end=${E}`);
  await p.waitForSelector('.ts-emp');
  check(await p.locator('.ts-emp').count() === 15, '15 employee sections on screen');

  // Inject markers: N = name, S/E = first header cell / last body row of each week table, T = period total
  const mark = () => p.evaluate(() => {
    document.querySelectorAll('.qa5m').forEach((n) => n.remove());
    const tag = (el, s) => { const sp = document.createElement('span'); sp.className = 'qa5m'; sp.style.cssText = 'font-size:2px;color:#fff'; sp.textContent = ` ZQ${s}QZ`; el.append(sp); };
    document.querySelectorAll('.ts-emp').forEach((sec) => {
      const id = sec.id.replace('emp-', '');
      tag(sec.querySelector('.ts-emp-head h2'), `N${id}`);
      sec.querySelectorAll('table.ts-week').forEach((t, k) => {
        tag(t.querySelector('thead th'), `S${id}x${k}`);
        tag(t.querySelector('tbody tr:last-child td'), `E${id}x${k}`);
      });
      tag(sec.querySelector('.ts-emp-total'), `T${id}`);
    });
  });

  async function detailPdf(label) {
    await mark();
    await p.click('button:has-text("Print detail")');
    check((await p.evaluate(() => window.__prints.at(-1))) === 'print-detail', `${label}: Print detail sets body.print-detail and calls print()`);
    await p.emulateMedia({ media: 'print' });
    const forced = await p.evaluate(() => [...document.querySelectorAll('#view *')].filter((el) => {
      const cs = getComputedStyle(el);
      return el.offsetParent !== null && ['page', 'left', 'right', 'recto', 'verso'].some((v) => cs.breakBefore === v || cs.breakAfter === v);
    }).map((el) => el.className || el.tagName));
    check(forced.length === 0, `${label}: no forced page breaks in the printed view (${forced.join(', ')})`);
    const visibleSig = await p.evaluate(() => /signature|sign here/i.test(document.querySelector('#view').innerText));
    check(!visibleSig, `${label}: no signature text in the print layout`);
    const buf = await p.pdf({ preferCSSPageSize: true, printBackground: true });
    await p.emulateMedia({ media: 'screen' });
    const pdf = pdfText(buf, path.join(shots, `detail-${label.replace(/\W+/g, '-')}.pdf`));
    const pageOf = new Map();
    pdf.pages.forEach((t, i) => { for (const m of t.matchAll(/ZQ([NSET][\dx]+)QZ/g)) if (!pageOf.has(m[1])) pageOf.set(m[1], i); });
    const all = pdf.pages.join('\n');
    check(!/signature|sign here|manager|_{6,}/i.test(all.replace(/ZQ[\w]+QZ/g, '')), `${label}: PDF has no signature/manager lines`);
    const split = [], orphan = [], lostTotal = [], missing = [];
    for (const e of emps) {
      const id = e.id;
      if (!pageOf.has(`N${id}`)) { missing.push(id); continue; }
      if (pageOf.get(`N${id}`) !== pageOf.get(`S${id}x0`)) orphan.push(`${e.last_name} p${pageOf.get(`N${id}`) + 1}`);
      for (let k = 0; k < 2; k++) if (pageOf.get(`S${id}x${k}`) === undefined || pageOf.get(`S${id}x${k}`) !== pageOf.get(`E${id}x${k}`)) split.push(`${e.last_name} week ${k + 1}`);
      if (pageOf.get(`T${id}`) !== pageOf.get(`E${id}x1`) && !label.includes('punches')) lostTotal.push(e.last_name);
    }
    const perPage = pdf.pages.map((t) => (t.match(/ZQN\d+QZ/g) || []).length);
    check(missing.length === 0, `${label}: all 15 names found in the PDF text (${missing})`);
    check(pdf.count < emps.length && perPage.some((n) => n >= 2), `${label}: ${pdf.count} pages for ${emps.length} employees; names per page ${perPage.join('/')}`);
    check(split.length === 0, `${label}: no week table split across pages (${split.join(', ')})`);
    check(orphan.length === 0, `${label}: no employee name orphaned away from its first week (${orphan.join(', ')})`);
    if (lostTotal.length) console.log(`INFO ${label}: period-total line on a different page than week 2 for ${lostTotal.join(', ')}`);
    check(pdf.size && /^612 x 792/.test(pdf.size), `${label}: portrait letter pages (${pdf.size})`);
    return pdf;
  }

  const a = await detailPdf('pay rules collapsed');
  check(a.count <= Math.ceil(15 / 2), `pay rules collapsed: at most 8 pages (${a.count})`);
  await p.screenshot({ path: path.join(shots, 'timesheet-screen.png') });
  await p.click('button.ts-adj-all');
  const b = await detailPdf('pay rules open');
  check(b.count < 15, `pay rules open: ${b.count} pages`);
  await p.click('label.check:has-text("Show punches") input');
  await p.waitForFunction(() => document.querySelector('.ts-punches'));
  const c = await detailPdf('pay rules open + punches');
  check(c.count < 15, `with punches: ${c.count} pages`);
  await p.click('label.check:has-text("Show punches") input');
  await p.waitForFunction(() => !document.querySelector('.ts-punches'));
  await p.click('button.ts-adj-all');

  // Summary: still one landscape page, all 15 employees
  await p.click('button:has-text("Print summary")');
  await p.waitForFunction(() => window.__prints.at(-1) === 'print-summary');
  await p.emulateMedia({ media: 'print' });
  const sum = pdfText(await p.pdf({ preferCSSPageSize: true, printBackground: true }), path.join(shots, 'summary.pdf'));
  await p.emulateMedia({ media: 'screen' });
  check(sum.count === 1, `Print summary is 1 page (${sum.count})`);
  check(/^792 x 612/.test(sum.size || ''), `Print summary is landscape letter (${sum.size})`);
  const st = sum.pages[0];
  check(emps.every((e) => st.includes(e.last_name.slice(0, 12))), 'summary lists all 15 employees');
  check(/Vacation/.test(st) && !/signature/i.test(st), 'summary has a Vacation column and no signature');
  check(pageErrors.length === 0, `no page errors (${pageErrors.join(' | ')})`);
} catch (e) {
  check(false, `crashed: ${e.stack}`);
} finally {
  await browser?.close();
  await srv.stop();
}
console.log(failed() ? `${failed()} FAILED` : 'all passed');
process.exit(failed() ? 1 : 0);
