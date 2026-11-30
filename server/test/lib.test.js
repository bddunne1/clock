import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, validatePatch } from '../src/lib/settings.js';
import { ipAllowed, normalizeIp, isValidAllowEntry, isLoopback } from '../src/lib/ip.js';
import { toCsv, text, cell } from '../src/lib/csv.js';
import { FailureLimiter } from '../src/lib/rateLimit.js';
import { hashPassword, verifyPassword, hmacPin, isValidPinFormat } from '../src/lib/auth.js';

test('defaultSettings: anchor is most recent Sunday', () => {
  const s = defaultSettings(new Date(2026, 10, 30, 12)); // Monday
  assert.equal(s.pay_period_anchor, '2026-11-29');
  assert.equal(defaultSettings(new Date(2026, 10, 29, 0, 5)).pay_period_anchor, '2026-11-29');
  assert.deepEqual(s.kiosk_allowed_ips, ['127.0.0.1', '::1']);
  assert.equal(s.ot_weekly_threshold_hours, 40);
});

test('validatePatch: valid values normalized', () => {
  const cur = defaultSettings(new Date(2026, 10, 30));
  const r = validatePatch({ company_name: '  Acme  ', rounding_minutes: '15', kiosk_allowed_ips: '127.0.0.1, 192.168.1.0/24' }, cur);
  assert.equal(r.ok, true);
  assert.deepEqual(r.values, { company_name: 'Acme', rounding_minutes: 15, kiosk_allowed_ips: ['127.0.0.1', '192.168.1.0/24'] });
});

test('validatePatch: rejects bad values with field', () => {
  const cur = defaultSettings(new Date(2026, 10, 30));
  const bad = [
    [{ rounding_minutes: 10 }, 'rounding_minutes'],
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

test('csv escaping + formula guard', () => {
  assert.equal(cell('a,b'), '"a,b"');
  assert.equal(cell('say "hi"'), '"say ""hi"""');
  assert.equal(cell('=SUM(A1)', { text: true }), "'=SUM(A1)");
  assert.equal(cell('-5'), '-5');
  assert.equal(cell(null), '');
  assert.equal(toCsv(['A', 'B'], [[text('x'), 1.5]]), 'A,B\r\nx,1.5\r\n');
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
