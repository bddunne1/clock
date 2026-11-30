// Pay periods, timesheet report, CSV exports.
import { Router } from 'express';
import { listPeriods, timesheet, payrollCsv, punchesCsv, parseRange } from '../services/reports.js';

function sendCsv(res, name, body) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(body);
}

export function reportsRouter(ctx) {
  const r = Router();
  r.get('/periods', (req, res) => res.json({ periods: listPeriods(ctx, req.query.count) }));
  r.get('/reports/timesheet', (req, res) => res.json(timesheet(ctx, req.query)));
  r.get('/export/payroll.csv', (req, res) => {
    const { start, end } = parseRange(req.query);
    sendCsv(res, `payroll-${start}-to-${end}.csv`, payrollCsv(ctx, req.query));
  });
  r.get('/export/punches.csv', (req, res) => {
    const { start, end } = parseRange(req.query);
    sendCsv(res, `punches-${start}-to-${end}.csv`, punchesCsv(ctx, req.query));
  });
  return r;
}
