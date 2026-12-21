# How the pay rules work

Pay rules change **only the hours that get paid**. The punches people make are never edited.
The rules are used in three places: the **Timesheets** page, the **Excel timesheet** export and the
"hours today" line on the **kiosk**.

Each employee's day is worked out separately, using the date they **clocked in**.
There are three rules, and they run in this order.

---

## Rule 0: The first clock-in of the day (start of day)

The office opens at **8:30 AM**. Early starters can begin at **8:00 AM**. A clock-in from 8:31 to
8:40 AM is late and is **paid from 8:40**. This applies every day of the week, Fridays included.

| First clock-in | Paid from |
|---|---|
| Before 8:00 AM | **8:00 AM** (7:45 → 8:00) |
| 8:00–8:10 AM | Unchanged (8:07 → 8:07) |
| 8:11–8:30 AM | **8:30 AM** (8:20 → 8:30) |
| 8:31–8:40 AM | **8:40 AM** (8:35 → 8:40) |
| After 8:40 AM | Unchanged (8:52 → 8:52) |

The details:

- **Only the day's first clock-in is changed.** Coming back from lunch at 8:35 stays as it is.
- **Seconds don't count when picking the band.** 8:30:59 is on time; 8:10:59 is still an early start.
- **Clock-ins are never moved back to 8:00.** Only clock-ins before 8:00 are moved up to 8:00.
- **The paid start is never after the clock-out.** In at 7:30, out at 7:50 counts 0 hours.
- The whole rule can be switched off in Settings, and a late window of 0 turns off the late rounding.


## Rule 1: A last clock-out just before closing rounds down

Closing time is **5:00 PM**, except Fridays, when it's **2:30 PM**.
There is a **10-minute** grace window before closing.

| Last clock-out | Paid as |
|---|---|
| Before 4:50 PM (Fri: before 2:20 PM) | Unchanged |
| 4:50–4:59 PM (Fri: 2:20–2:29 PM) | **4:50 PM** (Fri: **2:20 PM**) |
| 5:00 PM or later (Fri: 2:30 PM or later) | **Unchanged**: paid up to the actual clock-out (since 2026-12-18) |

The details:

- **Only the day's last clock-out is changed.** A clock-out for lunch at 12:00 stays as it is.
- **The rule is skipped while someone is still clocked in** that day, because their day isn't finished.
- **It only applies if the clock-out is on the same date as the clock-in.** An overnight shift that
  ends the next morning isn't rounded.
- **The paid end time is never moved earlier than the clock-in.** In at 4:52 PM and out at 4:55 PM
  counts 0 hours. Work after closing is paid as punched (in at 5:10 PM, out at 5:30 PM = 20 minutes).
- **Missed punches are paid as punched too.** An entry closed automatically at 11:59 PM is paid up to
  11:59 PM like any other clock-out after closing, and it stays flagged. Fix these before payroll
  (see "Forgot to clock out" below).

## Rule 2: Lunch deduction

After Rules 0 and 1, if the day's worked time is **more than 6 hours** (Fridays: **more than 7 hours**),
the person must have had at least **30 minutes** of break. A normal Friday (8:00–2:30 is 6.5 h) is never
touched; a long Friday, such as staying late or a paid party, is (since 2026-12-21; before, Fridays had no
lunch rule).

- The break is the total time between that day's entries (clocked out, then back in).
- If the break is shorter than 30 minutes, the missing minutes are deducted from the day's pay.
- There's no special lunch punch. Staff just clock out and back in.
- Exactly 6:00 hours doesn't trigger the rule. It has to be **more than** 6.
- For a shift that runs past midnight, the deduction comes off the clock-in date first, and anything
  left over comes off the next day.

---

## Worked examples

**Monday, normal lunch.** In 8:00 AM, out 12:00 PM, in 12:30 PM, out 4:56 PM.
- Rule 1: 4:56 PM becomes **4:50 PM**.
- Rule 2: 4 h + 4 h 20 m = 8 h 20 m worked, and the break was 30 minutes, so nothing is deducted.
- **Paid: 8.33 h.**

**Monday, short lunch.** In 8:00 AM, out 12:00 PM, in 12:20 PM, out 5:07 PM.
- Rule 1: 5:07 PM is after closing, so it stays **5:07 PM**.
- Rule 2: 8 h 47 m worked with only a 20-minute break, so **10 minutes** are deducted.
- **Paid: 8.62 h.**

**Monday, no lunch punch.** In 8:00 AM, out 5:12 PM.
- Rule 1: 5:12 PM stays **5:12 PM**.
- Rule 2: 9 h 12 m worked with no break, so **30 minutes** are deducted.
- **Paid: 8.70 h.**

**Friday.** In 8:00 AM, out 2:34 PM.
- Rule 1: 2:34 PM stays **2:34 PM** (a Friday clock-out at 2:25 PM would become 2:20 PM).
- Rule 2: 6 h 34 m is not more than the Friday threshold of 7 hours, so nothing is deducted.
- **Paid: 6.57 h.**

**Friday, long day (e.g. a paid party).** In 8:30 AM, out 5:00 PM, no lunch punch.
- Rule 1: 5:00 PM is after the 2:30 PM Friday closing, so it stays **5:00 PM**.
- Rule 2: 8 h 30 m is more than 7 hours with no break, so **30 minutes** are deducted.
- **Paid: 8.00 h.**

**Tuesday, early start.** In 7:50 AM, out 4:56 PM, no lunch punch.
- Rule 0: 7:50 AM becomes **8:00 AM**.
- Rule 1: 4:56 PM becomes **4:50 PM**.
- Rule 2: 8 h 50 m worked with no break, so **30 minutes** are deducted.
- **Paid: 8.33 h.**

**Wednesday, late.** In 8:35 AM, out 12:00 PM, in 12:30 PM, out 5:03 PM.
- Rule 0: 8:35 AM is late, so pay starts at **8:40 AM**.
- Rule 1: 5:03 PM stays **5:03 PM**.
- Rule 2: 3 h 20 m + 4 h 33 m = 7 h 53 m worked with a 30-minute break, so nothing is deducted.
- **Paid: 7.88 h.**

**Forgot to clock out (auto clock-out).** In 4:57 PM, never clocked out. At 11:59 PM the system
clocks them out automatically and flags the entry as a missed punch.
- Rule 1: 11:59 PM is after closing, so it is **paid as punched** (since 2026-12-18).
- Rule 2: 7 h 02 m worked with no break, so **30 minutes** are deducted. **Paid: 6.53 h.**
- The Timesheets "Pay rules" row flags the week with **1 missed punch** in red, even when collapsed.
- **What to do before payroll:** check with the employee, then on the **Time entries** page edit the
  clock-out to the time they really left (or **Delete** the punch if it shouldn't count; a reason
  is required and the change is logged). The rules then apply to the corrected time.

---

## How the rules affect other numbers

- **Overtime** (when it's switched on) and all totals use the paid hours, after the rules.
- **Holiday and PTO hours** are never touched by these rules. They're added on top and never count
  toward overtime.
- **On the Timesheets page, each week has a "Pay rules" row.** It is collapsed by default to one line,
  for example `5 adjustments · −10.58 h · 1 missed punch (Thu)`. Missed punches are shown in warning
  colours even while the row is collapsed. Click **Pay rules** to open one week, or use
  **Show pay rule details** in the filter row to open every week (the app remembers that choice).
  Opened, each day lists what changed: `Out 4:56 PM → paid 4:50 PM`,
  `Short lunch: −10 min (30 min required)`, `Punched 9.10 h → paid 8.52 h`. Printing shows whatever is
  open on screen.
- **On the employee's entries list**, each entry still shows its raw punched hours.

## Changing the rules (Settings page)

| Setting | Default | Notes |
|---|---|---|
| Closing time | 17:00 | Used every day except Friday |
| Friday closing time | 14:30 | |
| Grace minutes | 10 | 0 turns off the early (4:50) snap |
| Lunch minutes | 30 | 0 turns off the lunch rule |
| Lunch applies after (hours) | 6 | Every day except Friday |
| Friday: lunch applies after (hours) | 7 | 24 = never on Fridays |
| Round the first clock-in of the day | On | Off = first clock-ins are paid as punched |
| Early start (paid from) | 08:00 | A first clock-in before this is paid from this time |
| Early start window (minutes) | 10 | Clock-ins up to this long after early start are paid as punched; must end before opening |
| Office opens | 08:30 | Clocking in at opening time is on time |
| Late window (minutes) | 10 | Late clock-ins up to this long after opening are paid from the end of the window (8:40); 0 = no late band |

The Settings page shows a live preview of the start-of-day bands as you change these.

Setting the closing time to 00:00 effectively turns Rule 1 off (every clock-out is then after closing
and paid as punched).

---

*Source of truth: `docs/API.md` → "Pay rules + Excel timesheet" and "Start-of-day rule". Code: `server/src/lib/hours.js`.
Tests: `server/test/hours.payrules.test.js`, `server/test/hours.startrule.test.js`.*
