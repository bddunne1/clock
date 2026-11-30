// Dashboard: who's in now, flagged entries needing review, backup status, quick links.
import { get, post, errorText } from '../api.js';
import { h, table, toast, busy, badge, pageHead } from '../ui.js';
import { fmtTime, fmtDate, fmtDateTime, fmtDuration, fmtHours, dateStr, addDays, localDateOf } from '../time.js';
import { editEntry, resolveEntry } from '../entry-actions.js';

const REFRESH_MS = 30000;

export async function render(root) {
  const inBox = h('section.card');
  const flagBox = h('section.card');
  const sideBox = h('div.stack');
  const clockWarn = h('div');
  root.append(
    pageHead('Dashboard', h('span.muted.small#dash-updated')),
    clockWarn,
    h('div.dash-grid', h('div.stack', inBox, flagBox), sideBox));

  const flaggedFrom = addDays(dateStr(), -365);
  const flaggedLink = `#/entries?flagged=1&from=${flaggedFrom}&to=${dateStr()}`;

  async function load() {
    const [dash, flagged] = await Promise.all([
      get('/admin/dashboard'),
      get('/admin/entries', { flagged: 1, from: flaggedFrom, to: dateStr() }).catch(() => ({ entries: [] })),
    ]);
    const now = Date.now();
    const skew = dash.server_time ? Math.abs(new Date(dash.server_time).getTime() - now) : 0;
    clockWarn.replaceChildren(skew > 120000
      ? h('div.alert.alert-warn', `This computer's clock differs from the time clock PC by ${Math.round(skew / 60000)} minutes. Times shown here use this computer's time zone and clock.`)
      : '');
    renderIn(dash.clocked_in || []);
    renderFlagged(flagged.entries || [], dash.flagged_count ?? (flagged.entries || []).length);
    renderSide(dash);
    document.getElementById('dash-updated').textContent = `Updated ${fmtTime(new Date().toISOString())}`;
  }

  function renderIn(list) {
    inBox.replaceChildren(
      h('div.card-head', h('h2', 'Clocked in now ', badge(String(list.length), list.length ? 'green' : 'neutral')),
        h('a.small', { href: '#/employees' }, 'All employees →')),
      table([
        { label: 'Employee', cell: (r) => h('a', { href: `#/entries?employee_id=${r.employee_id}` }, r.name) },
        { label: 'Since', cell: (r) => (localDateOf(r.clock_in) === dateStr() ? fmtTime(r.clock_in) : fmtDateTime(r.clock_in)) },
        { label: 'On the clock', class: 'num', cell: (r) => fmtDuration(r.clock_in) },
      ], [...list].sort((a, b) => a.name.localeCompare(b.name)), { empty: 'Nobody is clocked in right now.' }));
  }

  function renderFlagged(list, count) {
    const reload = (ok) => { if (ok) load().catch(() => {}); };
    flagBox.replaceChildren(
      h('div.card-head', h('h2', 'Needs review ', badge(String(count), count ? 'orange' : 'neutral')),
        count ? h('a.small', { href: flaggedLink }, 'Review all in Time entries →') : null),
      h('p.muted.small', 'Auto clock-outs and missed punches. Fix the times with Edit, or mark as reviewed if they are correct.'),
      table([
        { label: 'Employee', cell: (r) => r.employee_name },
        { label: 'Date', cell: (r) => fmtDate(r.clock_in) },
        { label: 'In', cell: (r) => fmtTime(r.clock_in) },
        { label: 'Out', cell: (r) => (r.clock_out ? fmtTime(r.clock_out) : '—') },
        { label: 'Hours', class: 'num', cell: (r) => fmtHours(r.hours) },
        { label: 'Why flagged', cell: (r) => h('span.flag-text', r.flag_reason || (r.auto_closed ? 'Auto clock-out' : 'Needs review')) },
        { label: '', class: 'actions', cell: (r) => [
          h('button.btn.btn-small', { type: 'button', onclick: async () => reload(await editEntry({ entry: r })) }, 'Edit'),
          h('button.btn.btn-small.btn-ghost', { type: 'button', onclick: async () => reload(await resolveEntry(r)) }, 'Mark reviewed'),
        ] },
      ], list.slice(0, 10), { empty: 'No flagged entries. All good!' }),
      list.length > 10 ? h('p.small', h('a', { href: flaggedLink }, `Show all ${list.length} flagged entries →`)) : null);
  }

  function renderSide(dash) {
    const lb = dash.last_backup;
    let status;
    if (!lb || !lb.at) status = h('div.alert.alert-warn', 'No backup has been made yet.');
    else if (lb.ok === false) status = h('div.alert.alert-error', h('strong', 'Last backup FAILED '), `(${fmtDateTime(lb.at)})`, h('br'), lb.error || 'Unknown error');
    else status = h('div.alert.alert-ok', `Last backup: ${fmtDateTime(lb.at)}`, lb.path ? h('div.small.mono.wrap', lb.path) : null);
    const runBtn = h('button.btn', { type: 'button' }, 'Back up now');
    runBtn.addEventListener('click', () => busy(runBtn, async () => {
      try {
        await post('/admin/backup/run');
        toast('Backup completed.');
      } catch (ex) { toast(errorText(ex), 'error'); }
      load().catch(() => {});
    }));
    sideBox.replaceChildren(
      h('section.card', h('h2', 'Backup'), status, h('div.btn-row', runBtn, h('a.btn.btn-ghost', { href: '#/settings' }, 'Backup settings'))),
      h('section.card', h('h2', 'Quick links'),
        h('ul.quick-links',
          h('li', h('a', { href: '#/employees?new=1' }, '+ Add employee')),
          h('li', h('a', { href: '#/entries?new=1' }, '+ Add missing time entry')),
          h('li', h('a', { href: '#/timesheets' }, 'Current pay period timesheets')),
          h('li', h('a', { href: '#/exports' }, 'Payroll CSV export')),
          h('li', h('a', { href: '#/settings' }, 'Announcement & settings')))));
  }

  await load();
  const timer = setInterval(() => load().catch(() => {}), REFRESH_MS);
  return () => clearInterval(timer);
}
