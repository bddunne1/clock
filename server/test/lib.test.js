import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, validatePatch } from '../src/lib/settings.js';
import { ipAllowed, normalizeIp, isValidAllowEntry, isLoopback } from '../src/lib/ip.js';
import { colName, xmlText, sheetXml, zip } from '../src/lib/xlsx.js';
import { unzip, cells } from './helpers/xlsx.js';
import { FailureLimiter } from '../src/lib/rateLimit.js';
import { hashPassword, verifyPassword, hmacPin, isValidPinFormat } from '../src/lib/auth.js';

test('defaultSettings: anchor is most recent Sunday', () => {
  const s = defaultSettings(new Date(2026, 10, 30, 12)); // Monday
  assert.equal(s.pay_period_anchor, '2026-11-29');
  assert.equal(defaultSettings(new Date(2026, 10, 29, 0, 5)).pay_period_anchor, '2026-11-29');
  assert.deepEqual(s.kiosk_allowed_ips, ['127.0.0.1', '::1']);
  assert.equal(s.ot_weekly_threshold_hours, 40);
  assert.deepEqual([s.close_time, s.close_time_friday, s.close_grace_minutes, s.lunch_minutes, s.lunch_after_hours, s.lunch_after_hours_friday],
    ['17:00', '14:30', 10, 30, 6, 7]);
  assert.equal('rounding_minutes' in s, false);
});

test('validatePatch: valid values normalized', () => {
  const cur = defaultSettings(new Date(2026, 10, 30));
  const r = validatePatch({ company_name: '  Acme  ', lunch_minutes: '45', kiosk_allowed_ips: '127.0.0.1, 192.168.1.0/24' }, cur);
  assert.equal(r.ok, true);
  assert.deepEqual(r.values, { company_name: 'Acme', lunch_minutes: 45, kiosk_allowed_ips: ['127.0.0.1', '192.168.1.0/24'] });
  const p = validatePatch({ close_time: '16:30', close_time_friday: '12:00', close_grace_minutes: 0, lunch_minutes: 0, lunch_after_hours: 0 }, cur);
  assert.deepEqual(p.values, { close_time: '16:30', close_time_friday: '12:00', close_grace_minutes: 0, lunch_minutes: 0, lunch_after_hours: 0 });
  assert.deepEqual(validatePatch({ close_grace_minutes: 120, lunch_minutes: 120, lunch_after_hours: 24 }, cur).ok, true);
  assert.deepEqual(validatePatch({ lunch_after_hours_friday: ' 24 ' }, cur).values, { lunch_after_hours_friday: 24 });
  assert.deepEqual(validatePatch({ lunch_after_hours_friday: 0 }, cur).values, { lunch_after_hours_friday: 0 });
});

test('validatePatch: rejects bad values with field', () => {
  const cur = defaultSettings(new Date(2026, 10, 30));
  const bad = [
    [{ rounding_minutes: 0 }, 'rounding_minutes'], // removed setting
    [{ close_time: '5:00' }, 'close_time'],
    [{ close_time: '24:00' }, 'close_time'],
    [{ close_time_friday: '14:30:00' }, 'close_time_friday'],
    [{ close_time_friday: 1430 }, 'close_time_friday'],
    [{ close_grace_minutes: 121 }, 'close_grace_minutes'],
    [{ close_grace_minutes: 2.5 }, 'close_grace_minutes'],
    [{ lunch_minutes: -1 }, 'lunch_minutes'],
    [{ lunch_minutes: '30m' }, 'lunch_minutes'],
    [{ lunch_after_hours: 25 }, 'lunch_after_hours'],
    [{ lunch_after_hours: 5.5 }, 'lunch_after_hours'],
    [{ lunch_after_hours_friday: 25 }, 'lunch_after_hours_friday'],
    [{ lunch_after_hours_friday: 6.5 }, 'lunch_after_hours_friday'],
    [{ lunch_after_hours_friday: -1 }, 'lunch_after_hours_friday'],
    [{ week_start_day: 7 }, 'week_start_day'],
    [{ auto_clockout_time: '25:00' }, 'auto_clockout_time'],
    [{ company_name: ' ' }, 'company_name'],
    [{ kiosk_allowed_ips: ['nope'] }, 'kiosk_allowed_ips'],
    [{ kiosk_allowed_ips: [] }, 'kiosk_allowed_ips'],
    [{ backup_keep: 0 }, 'backup_keep'],
    [{ ot_weekly_threshold_hours: -1 }, 'ot_weekly_threshold_hours'],
    [{ last_backup: {} }, 'last_backup'],
    [{ bogus: 1 }, 'bogus'],
    [{ pay_period_anchor: '2026-11-30' }, 'pay_period_anchor'], // Monday, week starts Sunday
  ];
  for (const [patch, field] of bad) {
    const r = validatePatch(patch, cur);
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.equal(r.field, field);
  }
});

test('validatePatch: changing week_start_day alone moves anchor back to that weekday', () => {
  const cur = { ...defaultSettings(), week_start_day: 0, pay_period_anchor: '2026-11-29' };
  const r = validatePatch({ week_start_day: 1 }, cur);
  assert.equal(r.ok, true);
  assert.equal(r.values.pay_period_anchor, '2026-11-23');
  const r2 = validatePatch({ week_start_day: 1, pay_period_anchor: '2026-11-30' }, cur);
  assert.deepEqual(r2.values, { week_start_day: 1, pay_period_anchor: '2026-11-30' });
});

test('ip allow-list', () => {
  assert.equal(normalizeIp('::ffff:127.0.0.1'), '127.0.0.1');
  assert.ok(ipAllowed('::ffff:127.0.0.1', ['127.0.0.1']));
  assert.ok(ipAllowed('::1', ['127.0.0.1', '::1']));
  assert.ok(!ipAllowed('192.168.1.5', ['127.0.0.1', '::1']));
  assert.ok(ipAllowed('192.168.1.5', ['192.168.1.0/24']));
  assert.ok(!ipAllowed('192.168.2.5', ['192.168.1.0/24']));
  assert.ok(ipAllowed('10.1.2.3', ['0.0.0.0/0']));
  assert.ok(isValidAllowEntry('::1') && isValidAllowEntry('10.0.0.0/8'));
  assert.ok(!isValidAllowEntry('10.0.0.0/33') && !isValidAllowEntry('host') && !isValidAllowEntry('::1/64'));
  assert.ok(isLoopback('::ffff:127.0.0.1') && isLoopback('::1') && !isLoopback('192.168.1.1'));
});

test('xlsx lib: column names, XML escaping, cells, zip round trip', () => {
  assert.deepEqual([1, 26, 27, 52, 53, 702, 703].map(colName), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  assert.equal(xmlText('a<b>&"c"\u0001\u0007'), 'a&lt;b&gt;&amp;&quot;c&quot;');
  const xml = sheetXml({
    rows: [{ cells: ['=SUM(A1)', 1.5, null, { v: 2, f: 'SUM(B1:B1)', s: 'totalHours' }, { v: null, s: 'totalLabel' }] }],
    cols: [10, 8], freeze: { cols: 1, rows: 1 },
  });
  const m = cells(xml);
  assert.deepEqual(m.get('A1'), { v: '=SUM(A1)', s: 0, f: null }); // text never becomes a formula
  assert.deepEqual(m.get('B1'), { v: 1.5, s: 4, f: null }); // numbers default to the 0.00 style
  assert.equal(m.has('C1'), false);
  assert.deepEqual(m.get('D1'), { v: 2, s: 6, f: 'SUM(B1:B1)' });
  assert.deepEqual(m.get('E1'), { v: null, s: 5, f: null });
  assert.match(xml, /<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"\/>/);
  assert.match(xml, /<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"\/>/);
  assert.match(xml, /<col min="1" max="1" width="10" customWidth="1"\/>/);
  const files = unzip(zip([{ name: 'a.txt', data: 'hello '.repeat(100) }, { name: 'dir/b.bin', data: Buffer.from([0, 1, 2, 255]) }]));
  assert.deepEqual([...files.keys()], ['a.txt', 'dir/b.bin']);
  assert.equal(files.get('a.txt').toString(), 'hello '.repeat(100));
  assert.deepEqual([...files.get('dir/b.bin')], [0, 1, 2, 255]);
});

test('FailureLimiter: sliding window (login)', () => {
  let t = 0;
  const lim = new FailureLimiter({ max: 5, windowMs: 60_000, now: () => new Date(t) });
  for (let i = 0; i < 5; i++) {
    assert.equal(lim.blockedFor('ip'), 0);
    lim.fail('ip');
    t += 1000;
  }
  assert.ok(lim.blockedFor('ip') > 0);
  assert.equal(lim.blockedFor('other'), 0);
  t = 60_001;
  assert.equal(lim.blockedFor('ip'), 0); // first failure expired
});

test('FailureLimiter: lockout (PIN)', () => {
  let t = 0;
  const lim = new FailureLimiter({ max: 5, windowMs: 60_000, lockMs: 30_000, now: () => new Date(t) });
  for (let i = 0; i < 4; i++) assert.equal(lim.fail('k'), 0);
  assert.equal(lim.fail('k'), 30);
  t += 29_000;
  assert.equal(lim.blockedFor('k'), 1);
  t += 1000;
  assert.equal(lim.blockedFor('k'), 0);
  assert.equal(lim.fail('k'), 0); // counter restarted after lockout
});

test('FailureLimiter: failures spread over > 60 s do not lock', () => {
  let t = 0;
  const lim = new FailureLimiter({ max: 5, windowMs: 60_000, lockMs: 30_000, now: () => new Date(t) });
  for (let i = 0; i < 10; i++) {
    assert.equal(lim.fail('k'), 0);
    t += 16_000;
  }
});

test('password hashing + PIN HMAC', async () => {
  const h = await hashPassword('correct horse');
  assert.match(h, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword('correct horse', h), true);
  assert.equal(await verifyPassword('wrong', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.equal(hmacPin('k', '1234'), hmacPin('k', '1234'));
  assert.notEqual(hmacPin('k', '1234'), hmacPin('k2', '1234'));
  assert.ok(isValidPinFormat('1234') && isValidPinFormat('123456'));
  assert.ok(!isValidPinFormat('123') && !isValidPinFormat('1234567') && !isValidPinFormat('12a4'));
});
