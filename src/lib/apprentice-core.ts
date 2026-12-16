// IBEW 353 apprenticeship hours: pure logic shared by the server, the Claude connector and the browser.
// No imports, no I/O — unit-tested in tests/apprentice.test.ts.

export const START_DATE = '2026-05-05';
export const WEEK_HRS = 37.5;
export const DAY_HRS = 7.5;
export const SHIFT_START_MIN = 7 * 60; // 7:00 AM
export const SHIFT_END_MIN = 14 * 60 + 45; // 2:45 PM
export const SCHOOL_DAY_HRS = 6;

/** "9:35 AM" from a minute of the day. */
export function clockOf(min: number): string {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
} // 270 hrs over 9 weeks = 30/week, counted toward the term

/** Pre-apprentice 1,800 hrs (IBEW 353), then 5 terms of 1,650 (EATA's 1,800 less 150 high-school credit each). */
export const STEPS: { name: string; to: string; lo: number; hi: number; wage: string }[] = [
  { name: 'Pre-apprentice → 1st term', to: '1st term', lo: 0, hi: 1800, wage: '35%' },
  { name: '1st → 2nd term', to: '2nd term', lo: 1800, hi: 3450, wage: '40%' },
  { name: '2nd → 3rd term', to: '3rd term', lo: 3450, hi: 5100, wage: '50%' },
  { name: '3rd → 4th term', to: '4th term', lo: 5100, hi: 6750, wage: '60%' },
  { name: '4th → 5th term', to: '5th term', lo: 6750, hi: 8400, wage: '70%' },
  { name: '5th term → C of Q exam', to: 'C of Q exam', lo: 8400, hi: 10050, wage: '80%' },
];
export const TOTAL_HRS = 10050;

/** Trade school level placed after milestone k (EATA ICI: Level 1 in the 2nd term … Level 4 in the 5th). */
export const SCHOOL: ({ level: number; weeks: number; hrs: number } | null)[] = [
  null, { level: 1, weeks: 9, hrs: 270 }, { level: 2, weeks: 9, hrs: 270 }, { level: 3, weeks: 9, hrs: 270 }, { level: 4, weeks: 8, hrs: 240 },
];

// ---------- dates (ISO yyyy-mm-dd, treated as UTC midnights) ----------
const DAY_MS = 86_400_000;
export const toDate = (iso: string) => new Date(iso + 'T00:00:00Z');
export const isoOf = (d: Date) => d.toISOString().slice(0, 10);
export const addDaysIso = (iso: string, n: number) => isoOf(new Date(toDate(iso).getTime() + n * DAY_MS));
export const mondayOf = (iso: string) => addDaysIso(iso, -((toDate(iso).getUTCDay() + 6) % 7));

const holidayCache = new Map<number, Map<string, string>>();
/** Ontario ICI stat holidays per the IBEW 353 Principal Agreement (s.805), moved to the next weekday when they fall on a weekend. */
export function holidays(y: number): Map<string, string> {
  const hit = holidayCache.get(y);
  if (hit) return hit;
  const U = (m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
  const nthMon = (m: number, n: number) => { const d = U(m, 1); d.setUTCDate(1 + ((8 - d.getUTCDay()) % 7) + 7 * (n - 1)); return d; };
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, dd = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - dd - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  const gf = U(mo, da); gf.setUTCDate(gf.getUTCDate() - 2);
  const vic = U(5, 24); vic.setUTCDate(24 - ((vic.getUTCDay() + 6) % 7));
  const list: [Date, string][] = [
    [U(1, 1), "New Year's Day"], [nthMon(2, 3), 'Family Day'], [gf, 'Good Friday'], [vic, 'Victoria Day'], [U(7, 1), 'Canada Day'],
    [nthMon(8, 1), 'Civic Holiday'], [nthMon(9, 1), 'Labour Day'], [U(9, 30), 'Truth & Reconciliation'], [nthMon(10, 2), 'Thanksgiving'],
    [U(12, 25), 'Christmas Day'], [U(12, 26), 'Boxing Day'],
  ];
  const out = new Map<string, string>();
  for (const [d, name] of list) {
    const x = new Date(d);
    while (x.getUTCDay() === 0 || x.getUTCDay() === 6 || out.has(isoOf(x))) x.setUTCDate(x.getUTCDate() + 1);
    out.set(isoOf(x), name);
  }
  holidayCache.set(y, out);
  return out;
}

export function holidayName(iso: string): string | null {
  return holidays(Number(iso.slice(0, 4))).get(iso) ?? null;
}

/** Weekend, stat holiday, or one of your own days off. */
export function isOff(iso: string, own: Set<string>): boolean {
  const w = toDate(iso).getUTCDay();
  return w === 0 || w === 6 || own.has(iso) || holidays(Number(iso.slice(0, 4))).has(iso);
}

/** Scheduled hours for a Mon–Fri week (37.5 less 7.5 per holiday or day off). */
export function scheduledHours(weekMonday: string, own: Set<string>): number {
  let h = 0;
  for (let i = 0; i < 5; i++) if (!isOff(addDaysIso(weekMonday, i), own)) h += DAY_HRS;
  return h;
}

// ---------- work-months and log cards ----------
/** A work-month starts on the Sunday on/before the 1st (first workday the Monday after) and ends the day before the next one. */
export function workMonthOf(iso: string): { key: string; start: string; end: string; label: string } {
  const startOf = (y: number, m: number) => { const first = new Date(Date.UTC(y, m, 1)); return addDaysIso(isoOf(first), -first.getUTCDay()); };
  const d = toDate(iso);
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  // the month whose start is on/before iso and whose next start is after it
  const next = (yy: number, mm: number) => (mm === 11 ? startOf(yy + 1, 0) : startOf(yy, mm + 1));
  if (iso >= next(y, m)) { m++; if (m > 11) { m = 0; y++; } }
  else if (iso < startOf(y, m)) { m--; if (m < 0) { m = 11; y--; } }
  const start = startOf(y, m);
  const end = addDaysIso(next(y, m), -1);
  const label = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m, 15)));
  return { key: `${y}-${String(m + 1).padStart(2, '0')}`, start, end, label };
}

/** Log card for a work-month: send on the 1st of the next month, last day the 10th. */
export function logCardDates(key: string): { send: string; deadline: string } {
  const [y, m] = key.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const p = (n: number) => String(n).padStart(2, '0');
  return { send: `${ny}-${p(nm)}-01`, deadline: `${ny}-${p(nm)}-10` };
}

// ---------- live accrual ----------
export interface Accrual { total: number; today: number; onShift: boolean; workday: boolean }

/** Standard hours clocked from `accrueFrom` (the day after the last logged week) to now, live through today's shift. */
export function accrue(accrueFrom: string, own: Set<string>, nowIso: string, nowMin: number): Accrual {
  let total = 0, today = 0, onShift = false, workday = false;
  for (let d = accrueFrom; d <= nowIso; d = addDaysIso(d, 1)) {
    if (isOff(d, own)) continue;
    if (d < nowIso) { total += DAY_HRS; continue; }
    workday = true;
    const f = Math.max(0, Math.min(1, (nowMin - SHIFT_START_MIN) / (SHIFT_END_MIN - SHIFT_START_MIN)));
    onShift = f > 0 && f < 1;
    today = f * DAY_HRS;
    total += today;
  }
  return { total, today, onShift, workday };
}

export function stepIndex(hrs: number): number {
  const i = STEPS.findIndex((s) => hrs < s.hi);
  return i < 0 ? STEPS.length - 1 : i;
}

// ---------- projection ----------
export interface SchoolBlock { level: number; weeks: number; hrs: number; start: string | null; end: string | null; booked: boolean }
export interface Milestone { step: number; date: string | null; workDays: number | null; done: boolean; min?: number /** local minute of day the hours cross the line */ }

/**
 * Projects every milestone forward from `hrs` at 7.5 hrs a workday (6 during trade school),
 * skipping weekends, holidays and days off. Unbooked school levels start the Monday after their milestone.
 */
export function project(hrs: number, todayIso: string, todayAccrued: number, own: Set<string>, booked: { level: number; start: string; end: string }[] = []):
  { milestones: Milestone[]; school: SchoolBlock[] } {
  const blocks: (SchoolBlock | null)[] = SCHOOL.map((sc) => {
    if (!sc) return null;
    const b = booked.find((x) => x.level === sc.level);
    return b ? { ...sc, start: b.start, end: b.end, booked: true } : { ...sc, start: null, end: null, booked: false };
  });
  const inBlock = (d: string) => blocks.some((b) => b && b.start && b.end && d >= b.start && d <= b.end);
  const ms: Milestone[] = STEPS.map((_, i) => ({ step: i, date: null, workDays: null, done: hrs >= STEPS[i].hi }));
  let k = ms.findIndex((m) => !m.done);
  if (k < 0) return { milestones: ms, school: blocks.filter((b): b is SchoolBlock => !!b) };
  let cum = hrs, days = 0;
  let d = todayIso;
  for (let n = 0; k < STEPS.length && n < 6000; n++, d = addDaysIso(d, 1)) {
    if (isOff(d, own)) continue;
    const rate = inBlock(d) ? SCHOOL_DAY_HRS : DAY_HRS;
    const already = n === 0 ? Math.min(rate, todayAccrued) : 0;
    const add = rate - already;
    if (add <= 0) continue;
    const dayStart = cum;
    cum += add; days++;
    while (k < STEPS.length && cum >= STEPS[k].hi - 1e-9) {
      // hours accrue evenly across the shift, so the line is crossed partway through it
      const into = already + (STEPS[k].hi - dayStart);
      const min = Math.round(SHIFT_START_MIN + (into / rate) * (SHIFT_END_MIN - SHIFT_START_MIN));
      ms[k] = { step: k, date: d, workDays: days, done: false, min: Math.min(SHIFT_END_MIN, Math.max(SHIFT_START_MIN, min)) };
      const b = blocks[k];
      if (b && !b.start) {
        const mon = addDaysIso(d, ((8 - toDate(d).getUTCDay()) % 7) || 7);
        b.start = mon; b.end = addDaysIso(mon, b.weeks * 7 - 3);
      }
      k++;
    }
  }
  return { milestones: ms, school: blocks.filter((b): b is SchoolBlock => !!b) };
}

/** Next weekday that is a stat holiday or one of your days off. */
export function nextDayOff(fromIso: string, own: Set<string>, ownLabels: Map<string, string>): { date: string; label: string } | null {
  for (let d = fromIso, n = 0; n < 400; n++, d = addDaysIso(d, 1)) {
    const w = toDate(d).getUTCDay();
    if (w === 0 || w === 6) continue;
    const h = holidayName(d);
    if (h) return { date: d, label: h };
    if (own.has(d)) return { date: d, label: ownLabels.get(d) || 'Day off' };
  }
  return null;
}

// ---------- time zone helpers ----------
/** Local date and minute-of-day in a time zone. */
export function zonedNow(tz = 'America/Toronto', d = new Date()): { iso: string; min: number } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return { iso: `${g('year')}-${String(g('month')).padStart(2, '0')}-${String(g('day')).padStart(2, '0')}`, min: g('hour') * 60 + g('minute') + g('second') / 60 };
}

/** The instant a local wall-clock time happens in a time zone. */
export function zonedInstant(iso: string, minOfDay: number, tz = 'America/Toronto'): number {
  const guess = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10), 0, minOfDay);
  let t = guess;
  for (let i = 0; i < 3; i++) {
    const z = zonedNow(tz, new Date(t));
    const asUtc = Date.UTC(+z.iso.slice(0, 4), +z.iso.slice(5, 7) - 1, +z.iso.slice(8, 10)) + z.min * 60_000;
    t += guess - asUtc;
  }
  return Math.round(t / 1000) * 1000;
}

// ---------- the whole picture ----------
export interface ApprState {
  months: { key: string; label: string; dates: string | null; hours: number }[];
  weeks: { week: string; hours: number; note: string | null }[];
  daysOff: { day: string; label: string }[];
  school: { level: number; start: string; end: string }[];
}

export interface WeekRow { week: string; scheduled: number; actual: number | null; live: number | null; cumulative: number; status: 'logged' | 'this week' | 'not logged' | 'projected'; offs: string[]; note: string | null }
export interface MonthRow { key: string; label: string; dates: string; logged: number; estimated: number; projected: number; history: boolean }

export interface ApprSummary {
  now: { iso: string; min: number };
  history: number;          // pre-weekly-log hours (orientation + monthly)
  logged: number;           // history + logged weeks
  estimated: number;        // standard hours clocked in weeks you haven't logged yet (live)
  total: number;            // logged + estimated
  today: Accrual;
  step: number;
  inStep: number;
  remaining: number;
  pct: number;
  milestones: Milestone[];
  school: SchoolBlock[];
  target: { date: string; min: number; at: number; workDays: number } | null;
  nextOff: { date: string; label: string } | null;
  weeks: WeekRow[];
  months: MonthRow[];
  unloggedWeeks: string[];
  logCard: { key: string; label: string; start: string; end: string; send: string; deadline: string; hours: number };
}

const fmtRange = (a: string, b: string) => {
  const f = (x: string) => new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(toDate(x));
  return `${f(a)} – ${f(b)}`;
};

export function summarize(st: ApprState, now = zonedNow()): ApprSummary {
  const own = new Set(st.daysOff.map((d) => d.day));
  const history = st.months.reduce((a, m) => a + Number(m.hours), 0);
  const logged = st.weeks.reduce((a, w) => a + Number(w.hours), history);
  const byWeek = new Map(st.weeks.map((w) => [w.week, w]));
  const thisMon = mondayOf(now.iso);
  const firstWeek = st.weeks.length ? st.weeks.map((w) => w.week).sort()[0] : thisMon;

  // live estimate for weeks without an actual
  let estimated = 0;
  let today: Accrual = { total: 0, today: 0, onShift: false, workday: false };
  const unlogged: string[] = [];
  for (let w = firstWeek; w <= thisMon; w = addDaysIso(w, 7)) {
    if (byWeek.has(w)) continue;
    const a = accrue(w, own, w === thisMon ? now.iso : addDaysIso(w, 4), w === thisMon ? now.min : 24 * 60);
    estimated += a.total;
    if (w === thisMon) today = a; else unlogged.push(w);
  }
  if (byWeek.has(thisMon)) today = { total: 0, today: 0, onShift: false, workday: !isOff(now.iso, own) };
  const total = logged + estimated;

  const step = stepIndex(total);
  const s = STEPS[step];
  const inStep = Math.max(0, total - s.lo);
  const remaining = Math.max(0, s.hi - total);

  const projStart = byWeek.has(thisMon) ? addDaysIso(thisMon, 7) : now.iso;
  const projAccrued = byWeek.has(thisMon) ? 0 : today.today;
  const { milestones, school } = project(total, projStart, projAccrued, own, st.school);
  const m = milestones[step];
  const target = m.date ? { date: m.date, min: m.min ?? SHIFT_END_MIN, at: zonedInstant(m.date, m.min ?? SHIFT_END_MIN), workDays: m.workDays ?? 0 } : null;

  // weekly rows: every logged week, then projected weeks through the week the current step is reached
  const lastWeek = target ? mondayOf(target.date) : thisMon;
  const weeks: WeekRow[] = [];
  let cum = history;
  for (let w = firstWeek; w <= lastWeek; w = addDaysIso(w, 7)) {
    const lw = byWeek.get(w);
    const scheduled = scheduledHours(w, own);
    const live = !lw && w <= thisMon ? (w === thisMon ? today.total : scheduled) : null;
    cum += lw ? Number(lw.hours) : scheduled;
    const offs: string[] = [];
    for (let i = 0; i < 5; i++) {
      const d = addDaysIso(w, i);
      const h = holidayName(d);
      if (h) offs.push(h); else if (own.has(d)) offs.push(st.daysOff.find((x) => x.day === d)!.label);
    }
    weeks.push({
      week: w, scheduled, actual: lw ? Number(lw.hours) : null, live, cumulative: cum,
      status: lw ? 'logged' : w === thisMon ? 'this week' : w < thisMon ? 'not logged' : 'projected',
      offs: [...new Set(offs)], note: lw?.note ?? null,
    });
  }

  // months: history first, then work-months built from the weekly rows
  const months: MonthRow[] = st.months.map((x) => ({ key: x.key, label: x.label, dates: x.dates || '—', logged: Number(x.hours), estimated: 0, projected: 0, history: true }));
  const wm = new Map<string, MonthRow>();
  for (const r of weeks) {
    const k = workMonthOf(r.week);
    let row = wm.get(k.key);
    if (!row) { row = { key: k.key, label: k.label, dates: '', logged: 0, estimated: 0, projected: 0, history: false }; wm.set(k.key, row); }
    if (r.actual != null) row.logged += r.actual;
    else if (r.live != null) { row.estimated += r.live; row.projected += Math.max(0, r.scheduled - r.live); }
    else row.projected += r.scheduled;
    const end = addDaysIso(r.week, 4);
    row.dates = row.dates ? `${row.dates.split(' – ')[0]} – ${fmtRange(r.week, end).split(' – ')[1]}` : fmtRange(r.week, end);
  }
  months.push(...[...wm.values()].filter((x) => !months.some((h) => h.key === x.key)));

  const cur = workMonthOf(now.iso);
  const card = logCardDates(cur.key);
  const curRow = wm.get(cur.key);

  return {
    now, history, logged, estimated, total, today, step, inStep, remaining,
    pct: Math.min(1, inStep / (s.hi - s.lo)),
    milestones, school, target,
    nextOff: nextDayOff(now.iso, own, new Map(st.daysOff.map((d) => [d.day, d.label]))),
    weeks, months, unloggedWeeks: unlogged,
    logCard: { ...cur, ...card, hours: curRow ? curRow.logged + curRow.estimated : 0 },
  };
}
