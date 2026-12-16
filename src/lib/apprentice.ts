// Apprenticeship hours: storage, seeding from the old Sheet, and GPS site time as a cross-check.
import { q, getKV, setKV } from './db';
import { getActivity } from './day';
import { getCategories, getPlaces } from './categories';
import { dayBoundsRange, localDate } from './time';
import { getTrackingStart } from './tracking';
import { addDaysIso, mondayOf, summarize, type ApprState } from './apprentice-core';

const SEED: ApprState = {
  months: [
    { key: 'orientation', label: 'Safety & orientation', dates: null, hours: 64 },
    { key: '2026-05', label: 'May 2026', dates: 'May 5 – May 29', hours: 137 },
    { key: '2026-06', label: 'June 2026', dates: 'Jun 1 – Jun 26', hours: 150 },
    { key: '2026-07', label: 'July 2026', dates: 'Jun 29 – Jul 24', hours: 142 },
    { key: '2026-08', label: 'August 2026', dates: 'Jul 27 – Aug 28', hours: 180 },
    { key: '2026-09', label: 'September 2026', dates: 'Aug 31 – Sep 25', hours: 108 },
    { key: '2026-10', label: 'October 2026', dates: 'Sep 28 – Oct 30', hours: 180 },
    { key: '2026-11', label: 'November 2026', dates: 'Nov 2 – Nov 27', hours: 152 },
  ],
  weeks: [
    { week: '2026-11-30', hours: 38.5, note: '+1 hr' },
    { week: '2026-12-07', hours: 46, note: 'Payroll: 37.5 reg + 8.5 DT' },
  ],
  daysOff: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'].map((day) => ({ day, label: 'Vacation' })),
  school: [],
};

async function seed() {
  if (await getKV('appr_seeded')) return;
  for (const [i, m] of SEED.months.entries())
    await q('insert into appr_month (key, label, dates, hours, sort) values ($1,$2,$3,$4,$5) on conflict (key) do nothing', [m.key, m.label, m.dates, m.hours, i]);
  for (const w of SEED.weeks) await q('insert into appr_week (week, hours, note) values ($1,$2,$3) on conflict (week) do nothing', [w.week, w.hours, w.note]);
  for (const d of SEED.daysOff) await q('insert into appr_dayoff (day, label) values ($1,$2) on conflict (day) do nothing', [d.day, d.label]);
  await setKV('appr_seeded', new Date().toISOString());
}

export async function getState(): Promise<ApprState> {
  await seed();
  const [months, weeks, daysOff, school] = await Promise.all([
    q<{ key: string; label: string; dates: string | null; hours: string }>('select key, label, dates, hours from appr_month order by sort, key'),
    q<{ week: string; hours: string; note: string | null }>(`select to_char(week, 'YYYY-MM-DD') as week, hours, note from appr_week order by week`),
    q<{ day: string; label: string }>(`select to_char(day, 'YYYY-MM-DD') as day, label from appr_dayoff order by day`),
    q<{ level: number; start: string; end: string }>(`select level, to_char(start_date, 'YYYY-MM-DD') as start, to_char(end_date, 'YYYY-MM-DD') as "end" from appr_school order by level`),
  ]);
  return {
    months: months.map((m) => ({ ...m, hours: Number(m.hours) })),
    weeks: weeks.map((w) => ({ ...w, hours: Number(w.hours) })),
    daysOff, school,
  };
}

export async function logWeek(dateInWeek: string, hours: number | null, note?: string | null) {
  const week = mondayOf(dateInWeek);
  if (hours == null) { await q('delete from appr_week where week = $1', [week]); return week; }
  if (!(hours >= 0 && hours <= 100)) throw new Error('Hours must be between 0 and 100.');
  await q(`insert into appr_week (week, hours, note, updated_at) values ($1,$2,$3,now())
           on conflict (week) do update set hours = excluded.hours, note = coalesce($3, appr_week.note), updated_at = now()`, [week, hours, note ?? null]);
  return week;
}

export async function setWeekNote(week: string, note: string | null) {
  await q('update appr_week set note = $2 where week = $1', [mondayOf(week), note || null]);
}

export async function addDaysOff(from: string, to: string, label: string) {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 60; d = addDaysIso(d, 1)) {
    const w = new Date(d + 'T00:00:00Z').getUTCDay();
    if (w === 0 || w === 6) continue;
    await q('insert into appr_dayoff (day, label) values ($1,$2) on conflict (day) do update set label = excluded.label', [d, label || 'Day off']);
    out.push(d);
  }
  return out;
}

export async function removeDayOff(day: string) {
  await q('delete from appr_dayoff where day = $1', [day]);
}

export async function setSchool(level: number, start: string | null, end: string | null) {
  if (!start || !end) { await q('delete from appr_school where level = $1', [level]); return; }
  await q(`insert into appr_school (level, start_date, end_date) values ($1,$2,$3)
           on conflict (level) do update set start_date = excluded.start_date, end_date = excluded.end_date`, [level, start, end]);
}

/** Hours at Work-category places per Mon–Fri week, from GPS (only since tracking started). */
export async function siteHours(): Promise<Record<string, { hours: number; days: number }>> {
  const ts = await getTrackingStart();
  if (!ts) return {};
  const start = localDate(new Date(ts));
  const today = localDate();
  const [places, cats] = await Promise.all([getPlaces(), getCategories()]);
  const workId = cats.find((c) => c.key === 'work')?.id;
  if (workId == null) return {};
  const bounds = await dayBoundsRange(start, today);
  const out: Record<string, { hours: number; days: number }> = {};
  for (const [date, b] of bounds) {
    const w = new Date(date + 'T00:00:00Z').getUTCDay();
    if (w === 0 || w === 6) continue;
    const a = await getActivity(date, { places, cats, bounds: b, geocodeBudget: 0 });
    const m = a.totals[workId] || 0;
    const k = mondayOf(date);
    const row = (out[k] ||= { hours: 0, days: 0 });
    row.hours += m / 60;
    if (m >= 60) row.days++;
  }
  for (const r of Object.values(out)) r.hours = Math.round(r.hours * 10) / 10;
  return out;
}

export async function getSummaryNow() {
  return summarize(await getState());
}
