// Pay periods, timesheet report, Excel timesheet export (the CSV exports were removed 2026-12-02).
import { Router } from 'express';
import { listPeriods, timesheet, parseRange } from '../services/reports.js';
import { timesheetXlsx } from '../services/exportXlsx.js';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function reportsRouter(ctx) {
  const r = Router();
  r.get('/periods', (req, res) => res.json({ periods: listPeriods(ctx, req.query.count) }));
  r.get('/reports/timesheet', (req, res) => res.json(timesheet(ctx, req.query)));
  r.get('/export/timesheet.xlsx', (req, res) => {
    parseRange(req.query); // 400 BAD_REQUEST on bad dates
    const { filename, body } = timesheetXlsx(ctx, req.query);
    res.setHeader('Content-Type', XLSX_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  });
  return r;
}
