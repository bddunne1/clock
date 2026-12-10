// Large-display checks (part of smoke.mjs; own contexts): content fills the width, the UI scales up from ~1440 px
// (zoom on body, admin.css --z steps), 1024 keeps no horizontal scroll, sidebar/modal still fit the viewport.
import { ORIGIN, check, newPage, shot, settle } from './smoke-lib.mjs';

const PAGES = ['employees', 'entries', 'timesheets', 'settings'];
const SIZES = [[1024, 768], [1366, 768], [1920, 1080], [2560, 1440]];

const measure = (page) => page.evaluate(() => {
  const side = document.getElementById('sidebar').getBoundingClientRect();
  const avail = innerWidth - side.width;
  // Main content = the page head and the first table / form section (whichever exist); use the narrowest.
  const els = ['.page-head', '#view table', '#view .form-section'].map((s) => document.querySelector(s)).filter(Boolean);
  const used = Math.min(...els.map((e) => e.getBoundingClientRect().width));
  const td = document.querySelector('#view td, #view .field input') || document.body;
  // Effective text size: computed font-size (unzoomed CSS px) × the element's effective zoom.
  const fs = parseFloat(getComputedStyle(td).fontSize) * (td.currentCSSZoom || 1);
  return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, ratio: +(used / avail).toFixed(3),
    fs: +fs.toFixed(2), sideH: Math.round(side.height), vh: innerHeight,
    wide: [...document.querySelectorAll('table')].filter((t) => t.getBoundingClientRect().right > innerWidth + 1).length };
});

export async function scaleChecks(browser) {
  const base = {};
  for (const [w, hgt] of SIZES) {
    const { page, ctx } = await newPage(browser, {}, { width: w, height: hgt });
    for (const p of PAGES) {
      await page.goto(`${ORIGIN}/admin/#/${p}`); await settle(page);
      const r = await measure(page);
      await shot(page, `34-scale-${p}-${w}`, { fullPage: false });
      check(r.sw <= r.cw && !r.wide, `${p} @${w}: no horizontal scroll (${r.sw}/${r.cw})`);
      check(Math.abs(r.sideH - r.vh) <= 1, `${p} @${w}: sidebar is exactly viewport-tall under zoom (${r.sideH}/${r.vh})`);
      if (w === 1366) base[p] = r.fs;
      if (w >= 1920) {
        check(r.ratio >= 0.9, `${p} @${w}: content uses ≥90% of the width beside the nav (${r.ratio})`);
        check(r.fs > base[p], `${p} @${w}: text is larger than at 1366 (${r.fs}px vs ${base[p]}px)`);
      }
    }
    if (w === 2560) { // modal stays centred inside the viewport, sticky save bar stays on screen
      await page.goto(`${ORIGIN}/admin/#/employees`); await settle(page);
      await page.click('.page-actions >> text=Add employee'); await page.waitForTimeout(300); // after the modal-in animation
      const m = await page.evaluate(() => { const r = document.querySelector('.modal').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 2; });
      check(m, 'modal @2560: inside the viewport and centred');
      await shot(page, '35-scale-modal-2560', { fullPage: false });
      await page.keyboard.press('Escape');
      await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
      const s = await page.evaluate(() => document.querySelector('.sticky-save').getBoundingClientRect().bottom <= innerHeight + 1);
      check(s, 'settings @2560: sticky save bar visible at the bottom of the viewport');
      await page.emulateMedia({ media: 'print' });
      check(await page.evaluate(() => document.body.currentCSSZoom === 1), 'print @2560: never zoomed');
      await page.emulateMedia({ media: 'screen' });
    }
    await ctx.close();
  }
}
