// Employees + time entries.
import { Router } from 'express';
import { parseId } from '../services/http.js';
import { listEmployees, getEmployee, createEmployee, updateEmployee } from '../services/employees.js';
import { listHolidays, createHoliday, updateHoliday, deleteHoliday } from '../services/holidays.js';
import { listPto, createPto, updatePto, deletePto } from '../services/pto.js';
import { listVacation, createVacation, updateVacation, deleteVacation } from '../services/vacation.js';
import { ymd } from '../lib/time.js';
import { listEntries, createEntry, updateEntry, deleteEntry, resolveEntry } from '../services/entries.js';

export function dataRouter(ctx) {
  const r = Router();
  const { db } = ctx;
  const today = () => ymd(ctx.now()); // server's local date (vacation balances)

  r.get('/employees', (req, res) => {
    res.json({ employees: listEmployees(db, { active: String(req.query.active ?? 'all'), q: req.query.q }, today()) });
  });
  r.post('/employees', (req, res) => {
    res.status(201).json({ employee: createEmployee(ctx, req.body, req.admin.id) });
  });
  r.get('/employees/:id', (req, res) => {
    res.json({ employee: getEmployee(db, parseId(req.params.id), today()) });
  });
  r.patch('/employees/:id', (req, res) => {
    res.json({ employee: updateEmployee(ctx, parseId(req.params.id), req.body, req.admin.id) });
  });

  r.get('/entries', (req, res) => {
    res.json({ entries: listEntries(db, req.query) });
  });
  r.post('/entries', (req, res) => {
    res.status(201).json({ entry: createEntry(ctx, req.body, req.admin.id) });
  });
  r.patch('/entries/:id', (req, res) => {
    res.json({ entry: updateEntry(ctx, parseId(req.params.id), req.body, req.admin.id) });
  });
  r.delete('/entries/:id', (req, res) => {
    const body = req.body && typeof req.body === 'object' && req.body.reason ? req.body : { reason: req.query.reason };
    deleteEntry(ctx, parseId(req.params.id), body, req.admin.id);
    res.status(204).end();
  });
  r.post('/entries/:id/resolve', (req, res) => {
    res.json({ entry: resolveEntry(ctx, parseId(req.params.id), req.body || {}, req.admin.id) });
  });

  r.get('/holidays', (req, res) => {
    res.json({ holidays: listHolidays(db, { year: req.query.year }) });
  });
  r.post('/holidays', (req, res) => {
    res.status(201).json({ holiday: createHoliday(ctx, req.body, req.admin.id) });
  });
  r.patch('/holidays/:id', (req, res) => {
    res.json({ holiday: updateHoliday(ctx, parseId(req.params.id), req.body, req.admin.id) });
  });
  r.delete('/holidays/:id', (req, res) => {
    const reason = (req.body && typeof req.body === 'object' && req.body.reason) || req.query.reason;
    deleteHoliday(ctx, parseId(req.params.id), req.admin.id, reason);
    res.status(204).end();
  });

  r.get('/employees/:id/pto', (req, res) => {
    res.json(listPto(db, parseId(req.params.id)));
  });
  r.post('/employees/:id/pto', (req, res) => {
    res.status(201).json(createPto(ctx, parseId(req.params.id), req.body, req.admin.id));
  });
  r.patch('/pto/:id', (req, res) => {
    res.json(updatePto(ctx, parseId(req.params.id), req.body, req.admin.id));
  });
  r.delete('/pto/:id', (req, res) => {
    const reason = (req.body && typeof req.body === 'object' && req.body.reason) || req.query.reason;
    deletePto(ctx, parseId(req.params.id), req.admin.id, reason);
    res.status(204).end();
  });

  r.get('/employees/:id/vacation', (req, res) => {
    res.json(listVacation(db, parseId(req.params.id), today()));
  });
  r.post('/employees/:id/vacation', (req, res) => {
    res.status(201).json(createVacation(ctx, parseId(req.params.id), req.body, req.admin.id));
  });
  r.patch('/vacation/:id', (req, res) => {
    res.json(updateVacation(ctx, parseId(req.params.id), req.body, req.admin.id));
  });
  r.delete('/vacation/:id', (req, res) => {
    const reason = (req.body && typeof req.body === 'object' && req.body.reason) || req.query.reason;
    deleteVacation(ctx, parseId(req.params.id), req.admin.id, reason);
    res.status(204).end();
  });
  return r;
}
