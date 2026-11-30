// Dashboard: who's in now (live), flagged entries needing review, backup status.
import { get, post, errorText, ApiError } from '../api.js';
import { h, fill, table, toast, busy, pageHead } from '../ui.js';
import { fmtTime, fmtDate, fmtDateTime, fmtDuration, fmtHours, dateStr, addDays, localDateOf } from '../time.js';
import { editEntry, resolveEntry } from '../entry-actions.js';

const REFRESH_MS = 30000;
const SHOW_FLAGGED = 10;

/** All flagged entries. Asks without dates first; older servers need a range (400) → last 365 days. */
async function loadFlagged() {
  try {
    return await get('/admin/entries', { flagged: 1 });
  } catch (ex) {
    if (!(ex instanceof ApiError && ex.status === 400)) throw ex;
    return get('/admin/entries', { flagged: 1, from: addDays(dateStr(), -365), to: dateStr() });
  }
}

export async function render(root) {
  const inBox = h('section.dash-section#who-in');
  const flagBox = h('section.dash-section#needs-review');
  const backupBox = h('section.dash-aside');
  const clockWarn = h('div');
  const updated = h('span.muted.small#dash-updated');
  root.append(
    pageHead('Dashboard', updated, h('a.btn', { href: '#/entries?new=1' }, 'Add missed punch')),
    clockWarn,
    h('div.dash-grid', h('div.dash-main', inBox, flagBox), backupBox));

  const flaggedLink = `#/entries?flagged=1&from=${addDays(dateStr(), -365)}&to=${dateStr()}`;

  async function load() {
    const [dash, flagged] = await Promise.all([
      get('/admin/dashboard'),
      loadFlagged().catch(() => ({ entries: [] })),
    ]);
    const skew = dash.server_time ? Math.abs(new Date(dash.server_time).getTime() - Date.now()) : 0;
    fill(clockWarn, skew > 120000
      ? h('div.alert.alert-warn', `This computer's clock is ${Math.round(skew / 60000)} minutes off from the time clock PC. Times here use this computer's clock and time zone.`)
      : null);
    const list = (flagged.entries || []).sort((a, b) => b.clock_in.localeCompare(a.clock_in));
    renderIn(dash.clocked_in || []);
    renderFlagged(list, dash.flagged_count ?? list.length);
    renderBackup(dash.last_backup);
    updated.textContent = `Updated ${fmtTime(new Date().toISOString())}`;
  }

  function sectionHead(title, count, kind, link) {
    return h('div.section-head',
      h('h2', title),
      h('span.count', { class: count ? `count-${kind}` : 'count-zero' }, String(count)),
      link || null);
  }

  function renderIn(list) {
    const today = dateStr();
    fill(inBox,
      sectionHead("Who's in now", list.length, 'in', h('a.section-link', { href: '#/employees' }, 'All employees')),
      table([
        { label: 'Employee', cell: (r) => h('a.emp-link', { href: `#/entries?employee_id=${r.employee_id}` }, r.name) },
        { label: 'Clocked in', cell: (r) => (localDateOf(r.clock_in) === today ? fmtTime(r.clock_in) : fmtDateTime(r.clock_in)) },
        { label: 'On the clock', class: 'num', cell: (r) => h('span.elapsed', fmtDuration(r.clock_in)) },
      ], [...list].sort((a, b) => a.clock_in.localeCompare(b.clock_in)), {
        empty: 'Nobody is clocked in. People appear here as soon as they punch in at the kiosk.',
      }));
  }

  function renderFlagged(list, count) {
    const reload = (ok) => { if (ok) load().catch(() => {}); };
    fill(flagBox,
      sectionHead('Needs review', count, 'flag', count ? h('a.section-link', { href: flaggedLink }, 'Open in time entries') : null),
      count ? h('p.section-note', 'Auto clock-outs and missed punches. Fix the times, or mark the entry reviewed if the times are right.') : null,
      table([
        { label: 'Employee', cell: (r) => h('strong', r.employee_name) },
        { label: 'When', cell: (r) => [fmtDate(r.clock_in), h('div.muted.small', `${fmtTime(r.clock_in)} to ${r.clock_out ? fmtTime(r.clock_out) : 'no clock-out'}`)] },
        { label: 'Hours', class: 'num', cell: (r) => fmtHours(r.hours) },
        { label: 'Why', class: 'text', cell: (r) => h('span.flag-text', r.flag_reason || (r.auto_closed ? 'Auto clock-out' : 'Needs review')) },
        { label: '', class: 'actions', cell: (r) => [
          h('button.btn.btn-small', { type: 'button', onclick: async () => reload(await editEntry({ entry: r })) }, 'Fix times'),
          h('button.btn.btn-small.btn-ghost', { type: 'button', onclick: async () => reload(await resolveEntry(r)) }, 'Mark reviewed'),
        ] },
      ], list.slice(0, SHOW_FLAGGED), {
        empty: 'Nothing needs review. Auto clock-outs and missed punches will show up here.',
        rowClass: () => 'flagged',
      }),
      list.length > SHOW_FLAGGED ? h('p.section-more', h('a', { href: flaggedLink }, `See all ${list.length} flagged entries`)) : null);
  }

  function renderBackup(lb) {
    let status;
    if (!lb || !lb.at) status = h('div.backup-line.backup-warn', h('strong', 'No backup yet'), h('span', 'Run one now, then check the folder in Settings.'));
    else if (lb.ok === false) {
      status = h('div.backup-line.backup-failed',
        h('strong', 'Last backup failed'),
        h('span', fmtDateTime(lb.at)),
        h('span.backup-error', lb.error || 'Unknown error'),
        h('span', 'Check that the backup folder is reachable, then back up again.'));
    } else {
      status = h('div.backup-line.backup-ok', h('strong', 'Last backup'), h('span', fmtDateTime(lb.at)),
        lb.path ? h('span.path', lb.path) : null);
    }
    const runBtn = h('button.btn', { type: 'button' }, 'Back up now');
    runBtn.addEventListener('click', () => busy(runBtn, async () => {
      try { await post('/admin/backup/run'); toast('Backup completed.'); } catch (ex) { toast(errorText(ex), 'error'); }
      load().catch(() => {});
    }));
    fill(backupBox,
      h('h2', 'Backup'),
      status,
      h('div.btn-row', runBtn, h('a.btn.btn-ghost', { href: '#/settings' }, 'Backup settings')));
  }

  await load();
  const timer = setInterval(() => load().catch(() => {}), REFRESH_MS);
  return () => clearInterval(timer);
}
