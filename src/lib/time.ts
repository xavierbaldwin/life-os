import { env } from './env';
import { one, q } from './db';

/** YYYY-MM-DD in the local time zone. */
export function localDate(d: Date = new Date(), tz = env.tz): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isDateStr(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Start/end of a local calendar day as UTC instants (DST-safe, computed by Postgres). */
export async function dayBounds(date: string): Promise<{ start: Date; end: Date }> {
  const r = await one<{ s: Date; e: Date }>(
    `select ($1::date::timestamp at time zone $2) as s, (($1::date + 1)::timestamp at time zone $2) as e`,
    [date, env.tz],
  );
  return { start: r!.s, end: r!.e };
}

/**
 * Parses a time from a tool call. Accepts ISO with offset, a local "YYYY-MM-DDTHH:mm",
 * a bare "HH:mm" (today, local), or nothing (now).
 */
export async function parseLocalTime(input: unknown): Promise<Date> {
  if (input == null || input === '' || input === 'now') return new Date();
  const s = String(input).trim();
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  let local = s;
  const hm = s.match(/^(\d{1,2}):(\d{2})(?:\s*([ap]m))?$/i);
  if (hm) {
    let h = parseInt(hm[1], 10);
    const ap = hm[3]?.toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    local = `${localDate()}T${String(h).padStart(2, '0')}:${hm[2]}`;
  }
  const r = await one<{ t: Date }>(`select ($1::timestamp at time zone $2) as t`, [local.replace(' ', 'T'), env.tz]).catch(() => null);
  if (r?.t) return r.t;
  throw new Error(`Could not understand time "${s}". Use ISO like 2026-12-14T12:30 or HH:mm.`);
}

export function fmtTime(d: Date | number, tz = env.tz): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}

/** Local-day bounds for every date in [startDate, endDate], in one query. */
export async function dayBoundsRange(startDate: string, endDate: string): Promise<Map<string, { start: Date; end: Date }>> {
  const rows = await q<{ d: string; s: Date; e: Date }>(
    `select to_char(day, 'YYYY-MM-DD') d, (day::timestamp at time zone $3) s, ((day + 1)::timestamp at time zone $3) e
       from (select g::date as day from generate_series($1::date, $2::date, interval '1 day') g) x`,
    [startDate, endDate, env.tz],
  );
  return new Map(rows.map((r) => [r.d, { start: r.s, end: r.e }]));
}

export type Period = 'week' | 'month' | 'year' | 'all';

export function periodRange(period: Period, anchor: string, firstDate: string, today: string): { start: string; end: string; label: string } {
  const d = new Date(anchor + 'T12:00:00Z');
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const fmt = (o: Intl.DateTimeFormatOptions, x: string) => new Intl.DateTimeFormat('en-CA', { ...o, timeZone: 'UTC' }).format(new Date(x + 'T12:00:00Z'));
  if (period === 'week') {
    const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
    const start = addDays(anchor, -dow), end = addDays(start, 6);
    return { start, end, label: `${fmt({ month: 'short', day: 'numeric' }, start)} – ${fmt({ month: 'short', day: 'numeric', year: 'numeric' }, end)}` };
  }
  if (period === 'month') {
    const start = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 12)));
    const end = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12)));
    return { start, end, label: fmt({ month: 'long', year: 'numeric' }, start) };
  }
  if (period === 'year') {
    const y = d.getUTCFullYear();
    return { start: `${y}-01-01`, end: `${y}-12-31`, label: String(y) };
  }
  return { start: firstDate, end: today, label: `All time · since ${fmt({ month: 'short', day: 'numeric', year: 'numeric' }, firstDate)}` };
}
