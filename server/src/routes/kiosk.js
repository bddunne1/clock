// Kiosk API (no login; restricted to kiosk_allowed_ips).
import { Router } from 'express';
import { ipAllowed, normalizeIp } from '../lib/ip.js';
import { loadSettings } from '../services/store.js';
import { punch } from '../services/punch.js';
import { holidayOn } from '../services/holidays.js';
import { ymd } from '../lib/time.js';
import { fail } from '../services/http.js';

export function kioskRouter(ctx) {
  const r = Router();
  r.use((req, _res, next) => {
    const ip = ctx.clientIp(req);
    // The kiosk PC itself (127.0.0.1 / ::1) is always allowed, whatever kiosk_allowed_ips says.
    const local = ['127.0.0.1', '::1'].includes(normalizeIp(ip));
    if (!local && !ipAllowed(ip, loadSettings(ctx.db).kiosk_allowed_ips)) {
      fail(403, 'FORBIDDEN_IP', 'This device is not allowed to use the kiosk');
    }
    next();
  });

  r.get('/status', (_req, res) => {
    const s = loadSettings(ctx.db);
    const now = ctx.now();
    res.json({
      company_name: s.company_name,
      announcement: s.announcement,
      server_time: now.toISOString(),
      confirm_seconds: s.kiosk_confirm_seconds,
      holiday: holidayOn(ctx.db, ymd(now)), // { name } | null for today's local date
    });
  });

  r.post('/punch', (req, res) => {
    res.json(punch(ctx, req.body, ctx.clientIp(req)));
  });
  return r;
}
