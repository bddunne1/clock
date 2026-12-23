// Kiosk end-to-end check against mocked /api (no backend needed).
// Run: node kiosk/test/e2e-mock.cjs [screenshot-dir]
// Needs the playwright package resolvable (globally installed in the dev container).
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.resolve(ROOT, '..', 'shared'); // served at /shared like the real server
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'kiosk-shots'));
fs.mkdirSync(OUT, { recursive: true });

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const [base, rel] = p.startsWith('/shared/') ? [SHARED, p.slice('/shared'.length)] : [ROOT, p];
  const f = path.join(base, path.normalize(rel));
  if (!f.startsWith(base) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

const mock = {
  statusFail: false,
  status: { company_name: 'Acme Plumbing', announcement: 'Holiday party Friday at 4 PM in the break room. Wear something festive!',
    server_time: '2026-11-30T14:02:11.000Z', confirm_seconds: 30, holiday: null },
  punch: null, // { status, body } | 'abort'
  punches: [],
};

const emp = { id: 7, first_name: 'Maria', last_name: 'Lopez' };
const IN = { status: 200, body: { action: 'IN', time: '2026-11-30T14:02:11.000Z', entry_id: 41, employee: emp,
  message: 'Welcome back, Maria! Safety training is Thursday.', announcement: 'Holiday party Friday at 4 PM.', hours_today: 0 } };
const OUT_ = { status: 200, body: { action: 'OUT', time: '2026-11-30T22:17:00.000Z', entry_id: 41, employee: emp,
  message: null, announcement: null, hours_today: 8.25 } };
// Max-length announcement (settings cap = 200 chars), ordinary prose.
const ANN200 = 'Holiday party Friday, Dec 19 at 4 PM in the break room. Bring a dish to share and wear something festive! '
  + 'Parking lot B closes at noon for repaving, so please use the street lot. Thank you, everybody!';
if (ANN200.length !== 200) throw new Error('ANN200 must be 200 chars: ' + ANN200.length);
const idleKeypad = {}; // keypad box per viewport with the short announcement
const err = (status, error, extra = {}) => ({ status, body: { error, message: 'server text', ...extra } });

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const failures = [];
  const check = async (name, fn) => {
    try { await fn(); console.log('ok  ', name); }
    catch (e) { failures.push(name); console.log('FAIL', name, '\n     ', e.message.split('\n')[0]); }
  };

  async function newPage(width, height) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => failures.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) failures.push('console: ' + m.text()); });
    await page.route('**/api/kiosk/status', (route) => mock.statusFail
      ? route.abort('connectionrefused')
      : route.fulfill({ json: mock.status }));
    await page.route('**/api/kiosk/punch', (route) => {
      mock.punches.push(JSON.parse(route.request().postData()));
      if (mock.punch === 'abort') return route.abort('connectionrefused');
      return route.fulfill({ status: mock.punch.status, json: mock.punch.body });
    });
    await page.goto(base);
    await page.waitForFunction(() => document.getElementById('company').textContent.includes('Acme'));
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.fonts.check('800 40px "Big Shoulders"')), true, 'display font loaded from /shared');
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
  const dots = (page) => page.locator('#pin-display .dot.filled').count();
  const dismiss = async (page) => { await page.keyboard.press('Escape'); await page.waitForSelector('#result', { state: 'hidden' }); };
  const resultTitle = (page) => page.locator('#result-title').textContent();

  for (const [w, h] of [[1920, 1080], [1366, 768]]) {
    const page = await newPage(w, h);
    const tag = `${w}x${h}`;

    await check(`${tag} idle`, async () => {
      assert.equal(await page.locator('#announcement').isVisible(), true);
      assert.equal(await page.locator('#holiday').isVisible(), false, 'no holiday line when holiday is null');
      assert.match(await page.locator('#clock-hm').textContent(), /^2:0[2-9]$/, 'clock synced to server_time');
      const box = await page.locator('[data-key="5"]').boundingBox();
      assert.ok(box.width >= 64 && box.height >= 64, 'key >= 64px: ' + JSON.stringify(box));
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(sw <= w, 'no horizontal overflow');
      idleKeypad[tag] = await page.locator('#keypad').boundingBox();
      await shot(page, `${tag}-idle`);
    });

    await check(`${tag} Clear button beside the dots`, async () => {
      const clearVisible = () => page.locator('#pin-clear').evaluate((el) => getComputedStyle(el).visibility === 'visible');
      assert.equal(await clearVisible(), false, 'Clear hidden with no PIN');
      for (const k of ['7', '7']) await page.locator(`[data-key="${k}"]`).tap();
      assert.equal(await clearVisible(), true);
      const box = await page.locator('#pin-clear').boundingBox();
      assert.ok(box.width >= 64 && box.height >= 64, 'Clear >= 64px: ' + JSON.stringify(box));
      await page.locator('#pin-clear').tap();
      assert.equal(await dots(page), 0);
    });

    await check(`${tag} PIN entry via touch`, async () => {
      for (const k of ['1', '2', '3']) await page.locator(`[data-key="${k}"]`).tap();
      assert.equal(await dots(page), 3);
      assert.equal(await page.locator('[data-key="ok"]').isDisabled(), true);
      await page.locator('[data-key="4"]').tap();
      assert.equal(await page.locator('[data-key="ok"]').isDisabled(), false);
      await shot(page, `${tag}-pin-entry`);
    });

    await check(`${tag} PIN OK -> clocked in`, async () => {
      mock.punch = IN; mock.punches = [];
      await page.locator('[data-key="ok"]').tap();
      await page.waitForSelector('#result.result-in');
      assert.deepEqual(mock.punches, [{ method: 'pin', value: '1234' }]);
      assert.equal(await resultTitle(page), 'Clocked in');
      assert.equal(await page.locator('#result-name').textContent(), 'Maria');
      assert.equal(await page.locator('#result-message').isVisible(), true);
      assert.equal(await page.locator('#result-detail').isVisible(), false, 'no detail line on clock-in');
      assert.doesNotMatch(await page.locator('#result').innerText(), /hours/i, 'no hours on clock-in');
      assert.equal(await dots(page), 0, 'PIN cleared after submit');
      await shot(page, `${tag}-clocked-in`);
      await dismiss(page);
    });

    await check(`${tag} badge burst + Enter -> clocked out`, async () => {
      mock.punch = OUT_; mock.punches = [];
      await page.keyboard.type('0012345678', { delay: 5 });
      await page.keyboard.press('Enter');
      await page.waitForSelector('#result.result-out');
      assert.deepEqual(mock.punches, [{ method: 'badge', value: '0012345678' }]);
      assert.equal(await resultTitle(page), 'Clocked out');
      // 12-23: hours worked are not shown to employees (API still sends hours_today: 8.25)
      assert.equal(await page.locator('#result-detail').isVisible(), false, 'no detail line on clock-out');
      assert.doesNotMatch(await page.locator('#result').innerText(), /hours|8\.25/i, 'no hours on clock-out');
      assert.equal(await page.locator('#result-message').isVisible(), false);
      await shot(page, `${tag}-clocked-out`);
      await dismiss(page);
    });

    await check(`${tag} badge burst without Enter`, async () => {
      mock.punch = IN; mock.punches = [];
      await page.keyboard.type('A1B2C3D4', { delay: 5 });
      await page.waitForSelector('#result.result-in');
      assert.deepEqual(mock.punches, [{ method: 'badge', value: 'A1B2C3D4' }]);
      await dismiss(page);
    });

    // Repeat-read buffer: the reader delivers the same card again ~1 s later -> ignored silently
    // (no API call, confirmation untouched); a different badge right after punches normally.
    await check(`${tag} same badge twice within 1 s -> one punch, confirmation stays`, async () => {
      mock.punch = IN; mock.punches = [];
      const badge = `R${w}0001`;
      await page.keyboard.type(badge, { delay: 5 }); await page.keyboard.press('Enter');
      await page.waitForSelector('#result.result-in');
      await page.evaluate(() => {
        window.__resultMutations = 0;
        new MutationObserver((m) => { window.__resultMutations += m.length; })
          .observe(document.getElementById('result'), { attributes: true });
        window.__busyShown = false;
        new MutationObserver(() => { if (!document.getElementById('busy').hidden) window.__busyShown = true; })
          .observe(document.getElementById('busy'), { attributes: true });
      });
      await page.waitForTimeout(1000);
      mock.punch = err(409, 'TOO_SOON', { retry_after: 59 }); // what the server would answer
      await page.keyboard.type(badge, { delay: 5 }); await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
      assert.equal(mock.punches.length, 1, 'no second /api/kiosk/punch: ' + JSON.stringify(mock.punches));
      assert.equal(await page.locator('#result').getAttribute('class'), 'result result-in');
      assert.equal(await resultTitle(page), 'Clocked in');
      assert.equal(await page.evaluate(() => window.__resultMutations), 0, 'confirmation not re-rendered or hidden');
      assert.equal(await page.evaluate(() => window.__busyShown), false, 'no busy overlay');
      // next person in line: a different badge works normally inside the window
      mock.punch = OUT_;
      await page.keyboard.type(`S${w}0002`, { delay: 5 }); await page.keyboard.press('Enter');
      await page.waitForSelector('#result.result-out');
      assert.deepEqual(mock.punches.map((x) => x.value), [badge, `S${w}0002`]);
      assert.equal(await resultTitle(page), 'Clocked out');
      await dismiss(page);
    });

    await check(`${tag} slow keyboard typing -> PIN digits`, async () => {
      mock.punch = IN; mock.punches = [];
      await page.keyboard.type('98765', { delay: 150 });
      await page.waitForTimeout(150);
      assert.equal(mock.punches.length, 0);
      assert.equal(await dots(page), 5);
      await page.keyboard.press('Backspace');
      await page.waitForTimeout(80);
      assert.equal(await dots(page), 4);
      await page.keyboard.press('Enter');
      await page.waitForSelector('#result.result-in');
      assert.deepEqual(mock.punches, [{ method: 'pin', value: '9876' }]);
      await dismiss(page);
    });

    const errors = [
      ['UNKNOWN_BADGE', err(404, 'UNKNOWN_BADGE'), 'badge', /recognize that badge/],
      ['WRONG_PIN', err(401, 'WRONG_PIN'), 'pin', /PIN didn[’']t match/],
      ['INACTIVE', err(403, 'INACTIVE'), 'badge', /account is turned off/],
      ['TOO_SOON', err(409, 'TOO_SOON', { retry_after: 42 }), 'badge', /just clocked in or out/],
      ['LOCKED_OUT', err(429, 'LOCKED_OUT', { retry_after: 30 }), 'pin', /Too many wrong PINs/],
      ['BAD_REQUEST', err(400, 'BAD_REQUEST'), 'badge', /punch wasn[’']t recorded/],
      ['SERVER_500', { status: 500, body: { error: 'INTERNAL', message: 'boom' } }, 'badge', /punch wasn[’']t recorded/],
    ];
    for (const [name, resp, how, re] of errors) {
      if (w !== 1920 && !['UNKNOWN_BADGE', 'LOCKED_OUT'].includes(name)) continue;
      await check(`${tag} error ${name}`, async () => {
        mock.punch = resp;
        if (how === 'badge') await page.keyboard.type('99990000\n', { delay: 4 });
        else { for (const k of ['5', '5', '5', '5', 'ok']) await page.locator(`[data-key="${k}"]`).tap(); }
        await page.waitForSelector('#result.result-error');
        assert.match(await resultTitle(page), re);
        if (name === 'LOCKED_OUT') assert.match(await page.locator('#result-detail').textContent(), /Try again in (30|29) seconds/);
        if (name === 'TOO_SOON') assert.match(await page.locator('#result-detail').textContent(), /punch again in (42|41) seconds/);
        if (name === 'UNKNOWN_BADGE') assert.match(await page.locator('#result-detail').textContent(), /Enter your PIN/);
        await shot(page, `${tag}-error-${name}`);
        await dismiss(page);
      });
    }

    await check(`${tag} network failure -> error + Reconnecting overlay`, async () => {
      mock.punch = 'abort'; mock.statusFail = true;
      await page.keyboard.type('12121212\n', { delay: 4 });
      await page.waitForSelector('#result.result-error');
      assert.match(await resultTitle(page), /Can[’']t reach/);
      await shot(page, `${tag}-error-NETWORK`);
      assert.equal(await page.locator('#offline').isVisible(), false, 'error stays readable first');
      await dismiss(page);
      await page.waitForSelector('#offline', { state: 'visible' });
      assert.match(await page.locator('#offline-title').textContent(), /Reconnecting/);
      await shot(page, `${tag}-reconnecting`);
      // input ignored while offline
      mock.punches = [];
      await page.keyboard.type('34343434\n', { delay: 4 });
      await page.waitForTimeout(200);
      assert.equal(mock.punches.length, 0);
      // recovery within one retry interval
      mock.statusFail = false;
      await page.waitForSelector('#offline', { state: 'hidden', timeout: 5000 });
    });

    await check(`${tag} announcement refresh + empty announcement hides banner`, async () => {
      mock.status = { ...mock.status, announcement: '' };
      mock.statusFail = true; mock.punch = 'abort';
      await page.keyboard.type('56565656\n', { delay: 4 });
      await page.waitForSelector('#result.result-error');
      await dismiss(page);                                     // forces a status check
      await page.waitForSelector('#offline', { state: 'visible' });
      mock.statusFail = false;
      await page.waitForSelector('#offline', { state: 'hidden', timeout: 5000 });
      assert.equal(await page.locator('#announcement').isVisible(), false);
      await shot(page, `${tag}-idle-no-announcement`);
      mock.status = { ...mock.status, announcement: 'Holiday party Friday at 4 PM in the break room. Wear something festive!' };
    });

    await page.context().close();

    // P3.5: a max-length (200-char) announcement shows on <= 3 lines, whole, without crowding the clock,
    // badge prompt or keypad; same for the confirmation screen.
    await check(`${tag} 200-char announcement fits on <= 3 lines (idle + confirmation)`, async () => {
      const short = mock.status.announcement;
      mock.status = { ...mock.status, announcement: ANN200 };
      const p = await newPage(w, h);
      try {
        const lines = (sel) => p.locator(sel).evaluate((el) => {
          const lh = parseFloat(getComputedStyle(el).lineHeight);
          const pad = parseFloat(getComputedStyle(el).paddingTop);
          return { lines: Math.round((el.clientHeight - pad) / lh), clipped: el.scrollHeight - el.clientHeight };
        });
        const box = (sel) => p.locator(sel).boundingBox();
        assert.equal(await p.locator('#announcement-text').textContent(), ANN200);
        const a = await lines('#announcement-text');
        assert.ok(a.lines <= 3 && a.clipped <= 1, `idle announcement ${JSON.stringify(a)}`);
        const [clock, date, prompt, strip, keypad, ok] = await Promise.all(
          ['.clock', '#date', '.badge-prompt', '#announcement', '#keypad', '[data-key="ok"]'].map(box));
        assert.ok(clock.y + clock.height <= date.y + 1, 'clock above date');
        assert.ok(prompt.y + prompt.height <= strip.y, `badge prompt (bottom ${prompt.y + prompt.height}) above strip (top ${strip.y})`);
        assert.ok(strip.y + strip.height <= h + 0.5, 'strip inside viewport');
        assert.deepEqual(keypad, idleKeypad[tag], 'keypad unaffected by announcement length');
        assert.ok(ok.y + ok.height <= h && ok.height >= 64, 'OK key visible, >= 64px');
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= w, 'no horizontal overflow');
        await shot(p, `${tag}-idle-announcement-200`);

        // tallest confirmation: clock-out + manager note + max announcement (no hours line since 12-23)
        mock.punch = { status: 200, body: { ...OUT_.body, announcement: ANN200,
          message: 'Great work this week, Maria! Please stop by the front office before Friday to sign your updated safety form.' } };
        for (const k of ['1', '2', '3', '4', 'ok']) await p.locator(`[data-key="${k}"]`).tap();
        await p.waitForSelector('#result.result-out');
        await p.waitForTimeout(400); // stamp animation
        const r = await lines('#result-announcement');
        assert.ok(r.lines <= 3 && r.clipped <= 1, `confirmation announcement ${JSON.stringify(r)}`);
        assert.equal(await p.locator('#result-detail').isVisible(), false, 'no hours/detail line');
        const [time, msg, ann] = await Promise.all(
          ['#result-time', '#result-message', '#result-announcement'].map(box));
        assert.ok(time.y + time.height <= msg.y, 'time, message stacked');
        assert.ok(msg.y + msg.height <= ann.y, 'message above announcement');
        assert.ok(ann.y + ann.height <= h, `announcement inside viewport (bottom ${ann.y + ann.height})`);
        assert.ok(await p.locator('#result').evaluate((el) => el.scrollHeight <= el.clientHeight), 'result frame not overflowing');
        await shot(p, `${tag}-clocked-out-announcement-200`);
      } finally {
        mock.status = { ...mock.status, announcement: short };
        await p.context().close();
      }
    });

    // P3.6: status.holiday -> quiet muted line under the date (body face); layout holds with a 200-char
    // announcement; punching still works; holiday back to null hides the line on the next poll.
    for (const [annTag, ann] of [['', null], ['-announcement-200', ANN200]]) {
      await check(`${tag} holiday line under the date${annTag}`, async () => {
        const prev = mock.status;
        mock.status = { ...mock.status, holiday: { name: 'Thanksgiving' }, ...(ann ? { announcement: ann } : {}) };
        const p = await newPage(w, h);
        try {
          const hl = p.locator('#holiday');
          assert.equal(await hl.isVisible(), true);
          assert.equal(await hl.textContent(), 'Thanksgiving: office holiday');
          const style = await p.evaluate(() => {
            const cs = (sel) => getComputedStyle(document.querySelector(sel));
            const root = getComputedStyle(document.documentElement);
            const rgb = (c) => { const d = document.createElement('div'); d.style.color = c; document.body.append(d);
              const v = getComputedStyle(d).color; d.remove(); return v; };
            return { color: cs('#holiday').color, muted: rgb(root.getPropertyValue('--muted').trim()),
              font: cs('#holiday').fontFamily, body: cs('body').fontFamily,
              clipped: document.querySelector('#holiday').scrollWidth > document.querySelector('#holiday').clientWidth };
          });
          assert.equal(style.color, style.muted, '--muted color');
          assert.equal(style.font, style.body, 'body face');
          assert.equal(style.clipped, false, 'holiday text not truncated');
          const box = (sel) => p.locator(sel).boundingBox();
          const [date, hol, prompt, keypad] = await Promise.all(['#date', '#holiday', '.badge-prompt', '#keypad'].map(box));
          assert.ok(date.y + date.height <= hol.y + 0.5, 'holiday below date');
          assert.ok(hol.y + hol.height <= prompt.y, 'holiday above badge prompt');
          if (ann) {
            const strip = await box('#announcement');
            assert.ok(prompt.y + prompt.height <= strip.y, `badge prompt (bottom ${prompt.y + prompt.height}) above strip (top ${strip.y})`);
            assert.ok(strip.y + strip.height <= h + 0.5, 'strip inside viewport');
          }
          assert.deepEqual(keypad, idleKeypad[tag], 'keypad unaffected by holiday line');
          assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= w, 'no horizontal overflow');
          await shot(p, `${tag}-idle-holiday${annTag}`);

          // punching works normally on a holiday
          mock.punch = IN;
          for (const k of ['1', '2', '3', '4', 'ok']) await p.locator(`[data-key="${k}"]`).tap();
          await p.waitForSelector('#result.result-in');
          assert.match(await p.locator('#result-title').textContent(), /in/i);
          await p.keyboard.press('Escape'); await p.waitForSelector('#result', { state: 'hidden' });
          assert.equal(await hl.isVisible(), true, 'holiday line still shown after a punch');

          // holiday cleared -> hidden after the next status check (a network error + dismiss forces one)
          mock.status = { ...mock.status, holiday: null };
          mock.statusFail = true; mock.punch = 'abort';
          for (const k of ['1', '2', '3', '4', 'ok']) await p.locator(`[data-key="${k}"]`).tap();
          await p.waitForSelector('#result.result-error');
          await p.keyboard.press('Escape');
          await p.waitForSelector('#offline', { state: 'visible' });
          mock.statusFail = false;
          await p.waitForSelector('#offline', { state: 'hidden', timeout: 5000 });
          assert.equal(await hl.isVisible(), false, 'holiday line hidden once holiday is null');
        } finally {
          mock.status = prev; mock.statusFail = false; mock.punch = null;
          await p.context().close();
        }
      });
    }
  }

  await browser.close();
  server.close();
  console.log(`\nscreenshots: ${OUT}`);
  if (failures.length) { console.log('FAILURES:\n  ' + failures.join('\n  ')); process.exit(1); }
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
