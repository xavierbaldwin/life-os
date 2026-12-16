// "Where the hours went" for any period (week / month / year / all time), WHOOP body trends,
// work-day vs day-off comparisons, and suggestions for places worth tagging.
import { q, one } from './db';
import { env } from './env';
import { addDays, dayBoundsRange, localDate, periodRange, type Period } from './time';
import { getActivity, VERSION } from './day';
import { haversine } from './geo';
import { getCategories, getPlaces, type Category, type Place } from './categories';
import { nameStops, geocodeKey } from './geocode';
import { getTrackingStart } from './tracking';
import { MapAccumulator, type TimeMapData } from './timemap';

export const WORKDAY_MIN = 120; // 2h+ at a Work place = work day
export const TRACKED_MIN = 360; // 6h+ of real data = the day counts toward averages
const RIBBON_MAX_DAYS = 62;
const SLOT_MIN = 15;
const SLOTS = (24 * 60) / SLOT_MIN;

export interface TimeDay {
  date: string;
  dayStart: number;
  dayEnd: number;
  totals: Record<string, number>; // categoryId -> minutes
  tracked: number; // minutes not "No data"
  workday: boolean;
  ribbon?: [number, number, number, number | null][]; // [categoryId, startMs, endMs, placeId]
  driving_km: number;
  walking_km: number;
}

export interface Bucket { key: string; label: string; days: number; avg: Record<string, number> } // avg minutes per tracked day
export interface PlaceUse { placeId: number; name: string; categoryId: number; minutes: number; visits: number }
export interface Suggestion { lat: number; lon: number; name: string; minutes: number; visits: number; days: number; lastSeen: number }

export interface TimeSpan {
  period: Period | 'days';
  label: string;
  start: string;
  end: string;
  prev: string | null;
  next: string | null;
  firstDate: string;
  days: TimeDay[];
  buckets: Bucket[];
  bucketUnit: 'day' | 'week' | 'month';
  profile: { slotMinutes: number; days: number; work: Record<string, number[]>; off: Record<string, number[]>; all: Record<string, number[]> };
  categories: Category[];
  places: Place[];
  placeUse: PlaceUse[];
  suggestions: Suggestion[];
  map: TimeMapData;
}

/** First local date the time views cover: the tracking start if set, else the first GPS or WHOOP data. */
export async function firstDataDate(): Promise<string> {
  const ts = await getTrackingStart();
  if (ts) return localDate(new Date(ts));
  return firstAnyData();
}

/** First local date with any data at all (used by Body, which keeps WHOOP history). */
export async function firstAnyData(): Promise<string> {
  const r = await one<{ d: string | null }>(
    `select to_char((least((select min(ts) from location_point), (select min(start_at) from whoop_sleep)) at time zone $1)::date, 'YYYY-MM-DD') d`,
    [env.tz],
  );
  return r?.d ?? localDate();
}

const monday = (date: string) => addDays(date, -((new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7));
const fmt = (o: Intl.DateTimeFormatOptions, x: string) => new Intl.DateTimeFormat('en-CA', { ...o, timeZone: 'UTC' }).format(new Date(x + 'T12:00:00Z'));

async function buildSpan(startDate: string, endDate: string, meta: Pick<TimeSpan, 'period' | 'label' | 'prev' | 'next' | 'firstDate'>): Promise<TimeSpan> {
  const [places, cats] = await Promise.all([getPlaces(), getCategories()]);
  const placeById = new Map(places.map((p) => [p.id, p]));
  const unknownId = cats.find((c) => c.key === 'unknown')!.id;
  const workId = cats.find((c) => c.key === 'work')?.id;
  const today = localDate();
  const last = endDate > today ? today : endDate;
  const bounds = startDate <= last ? await dayBoundsRange(startDate, last) : new Map<string, { start: Date; end: Date }>();
  const nDays = bounds.size;
  const withRibbons = nDays <= RIBBON_MAX_DAYS;

  const days: TimeDay[] = [];
  const use = new Map<number, PlaceUse>();
  const loose: { lat: number; lon: number; name: string; minutes: number; date: string; end: number }[] = [];
  const elsewhereId = cats.find((c) => c.key === 'elsewhere')!.id;
  const mapAcc = new MapAccumulator(places, elsewhereId, nDays <= 31);
  const prof = { work: {} as Record<string, number[]>, off: {} as Record<string, number[]>, all: {} as Record<string, number[]> };
  const profDays = { work: 0, off: 0, all: 0 };
  const addSlots = (target: Record<string, number[]>, catId: number, s: number, e: number, dayStart: number) => {
    const arr = (target[catId] ||= new Array(SLOTS).fill(0));
    let t = s;
    while (t < e) {
      const slot = Math.min(SLOTS - 1, Math.max(0, Math.floor((t - dayStart) / (SLOT_MIN * 60_000))));
      const slotEnd = slot === SLOTS - 1 ? e : dayStart + (slot + 1) * SLOT_MIN * 60_000;
      const upto = Math.max(t + 1, Math.min(e, slotEnd));
      arr[slot] += (upto - t) / 60_000;
      t = upto;
    }
  };

  for (const [date, b] of bounds) {
    const a = await getActivity(date, { places, cats, bounds: b, geocodeBudget: 0 });
    const tracked = Object.entries(a.totals).filter(([id]) => Number(id) !== unknownId).reduce((x, [, m]) => x + m, 0);
    const workday = workId != null && (a.totals[workId] || 0) >= WORKDAY_MIN;
    days.push({
      date, dayStart: b.start.getTime(), dayEnd: b.end.getTime(), totals: a.totals, tracked, workday,
      ...(withRibbons ? { ribbon: a.segments.map((s) => [s.categoryId, s.start, s.end, s.placeId] as [number, number, number, number | null]) } : {}),
      driving_km: Math.round(a.driving_m / 100) / 10, walking_km: Math.round(a.walking_m / 100) / 10,
    });
    if (tracked >= TRACKED_MIN) {
      const group = workday ? 'work' : 'off';
      profDays.all++; profDays[group]++;
      for (const s of a.segments) {
        addSlots(prof.all, s.categoryId, s.start, s.end, b.start.getTime());
        addSlots(prof[group], s.categoryId, s.start, s.end, b.start.getTime());
      }
    }
    for (const s of a.segments) {
      if (s.label === 'place' && s.placeId != null && placeById.has(s.placeId)) {
        const u = use.get(s.placeId) || { placeId: s.placeId, name: placeById.get(s.placeId)!.name, categoryId: s.categoryId, minutes: 0, visits: 0 };
        u.minutes += (s.end - s.start) / 60_000; u.visits += 1;
        use.set(s.placeId, u);
      }
    }
    mapAcc.addDay(a, b.start.getTime(), date);
    for (const st of a.stops) if (st.label === 'elsewhere') loose.push({ lat: st.lat, lon: st.lon, name: st.name, minutes: st.minutes, date, end: st.end });
  }

  const norm = (rec: Record<string, number[]>, n: number) =>
    Object.fromEntries(Object.entries(rec).map(([k, arr]) => [k, arr.map((m) => (n ? Math.round((m / (n * SLOT_MIN)) * 1000) / 1000 : 0))]));

  // buckets: per day (≤ 62 days), per week (≤ ~1.5 years), else per month
  const bucketUnit: TimeSpan['bucketUnit'] = nDays <= RIBBON_MAX_DAYS ? 'day' : nDays <= 550 ? 'week' : 'month';
  const groups = new Map<string, TimeDay[]>();
  for (const d of days) {
    const key = bucketUnit === 'day' ? d.date : bucketUnit === 'week' ? monday(d.date) : d.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(d);
  }
  const buckets: Bucket[] = [...groups].map(([key, ds]) => {
    const base = bucketUnit === 'day' ? ds : ds.filter((d) => d.tracked >= TRACKED_MIN);
    const avg: Record<string, number> = {};
    for (const d of base) for (const [id, m] of Object.entries(d.totals)) avg[id] = (avg[id] || 0) + m / Math.max(1, base.length);
    const label = bucketUnit === 'month' ? fmt({ month: 'short', year: '2-digit' }, key + '-01') : fmt({ month: 'short', day: 'numeric' }, key);
    return { key, label, days: base.length, avg };
  });

  // cluster untagged stops (~150 m) into suggestions
  const clusters: (Suggestion & { dates: Set<string>; n: number; repLat: number; repLon: number })[] = [];
  for (const s of loose.sort((x, y) => y.minutes - x.minutes)) {
    const c = clusters.find((k) => haversine(k.lat, k.lon, s.lat, s.lon) <= 150);
    if (c) {
      c.lat = (c.lat * c.n + s.lat) / (c.n + 1); c.lon = (c.lon * c.n + s.lon) / (c.n + 1); c.n++;
      c.minutes += s.minutes; c.visits++; c.dates.add(s.date); c.lastSeen = Math.max(c.lastSeen, s.end);
      if (!c.name && s.name) c.name = s.name;
    } else {
      clusters.push({ lat: s.lat, lon: s.lon, repLat: s.lat, repLon: s.lon, name: s.name, minutes: s.minutes, visits: 1, days: 0, lastSeen: s.end, dates: new Set([s.date]), n: 1 });
    }
  }
  const top = clusters.filter((c) => c.minutes >= 20).sort((a, b) => b.minutes - a.minutes).slice(0, 12);
  const unnamed = top.filter((c) => !c.name).map((c) => ({ lat: c.repLat, lon: c.repLon }));
  if (unnamed.length) {
    const names = await nameStops(unnamed, 4);
    for (const c of top) if (!c.name) c.name = names.get(geocodeKey(c.repLat, c.repLon)) || '';
  }

  return {
    ...meta, start: startDate, end: endDate, days, buckets, bucketUnit,
    profile: { slotMinutes: SLOT_MIN, days: profDays.all, work: norm(prof.work, profDays.work), off: norm(prof.off, profDays.off), all: norm(prof.all, profDays.all) },
    categories: cats, places,
    placeUse: [...use.values()].map((u) => ({ ...u, minutes: Math.round(u.minutes) })).sort((a, b) => b.minutes - a.minutes),
    map: await mapAcc.finish(),
    suggestions: top.map((c) => ({ name: c.name, minutes: Math.round(c.minutes), visits: c.visits, days: c.dates.size, lastSeen: c.lastSeen, lat: Number(c.lat.toFixed(6)), lon: Number(c.lon.toFixed(6)) })),
  };
}

function navAnchors(period: Period, start: string, end: string, firstDate: string, today: string) {
  const prevAnchor = addDays(start, -1);
  const nextAnchor = addDays(end, 1);
  return {
    prev: period === 'all' || prevAnchor < firstDate ? null : prevAnchor,
    next: period === 'all' || nextAnchor > today ? null : nextAnchor,
  };
}

/** A calendar period containing `anchor`. */
export async function getPeriod(period: Period, anchor = localDate()): Promise<TimeSpan> {
  const today = localDate();
  const firstDate = await firstDataDate();
  const r = periodRange(period, anchor > today ? today : anchor, firstDate, today);
  return buildSpan(r.start, r.end, { period, label: r.label, firstDate, ...navAnchors(period, r.start, r.end, firstDate, today) });
}

/** The last n days ending today (used by Places and Claude). */
export async function getLastDays(n: number): Promise<TimeSpan> {
  const today = localDate();
  const count = Math.max(1, Math.min(400, Math.round(n)));
  return buildSpan(addDays(today, -(count - 1)), today, { period: 'days', label: `Last ${count} days`, prev: null, next: null, firstDate: await firstDataDate() });
}

// ---------------- Body ----------------

export interface BodyDay {
  date: string;
  recovery: number | null;
  hrv_ms: number | null;
  resting_hr: number | null;
  sleep_h: number | null;
  sleep_perf: number | null;
  strain: number | null;
  steps: number | null;
  workday: boolean | null; // null = not enough location data to tell
}

export interface BodyCompare {
  days: number;
  strain: number | null;
  steps: number | null;
  sleepAfter: number | null; // hours asleep the night after
  recoveryAfter: number | null; // next-morning recovery
  hrvAfter: number | null;
  rhrAfter: number | null;
}

export interface BodySpan {
  period: Period;
  label: string;
  prev: string | null;
  next: string | null;
  days: BodyDay[];
  compare: { work: BodyCompare; off: BodyCompare };
}

async function bodyRows(startDate: string, endDate: string): Promise<Omit<BodyDay, 'workday'>[]> {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const rows = await q<any>(
    `with d as (select generate_series($1::date, $2::date, interval '1 day')::date as day),
     b as (select day, (day::timestamp at time zone $3) s, ((day + 1)::timestamp at time zone $3) e from d)
     select to_char(b.day, 'YYYY-MM-DD') as date, sl.in_bed_ms, sl.awake_ms, sl.performance_pct,
            r.recovery_score, r.hrv_ms, r.resting_hr, c.strain, c.steps
       from b
       left join lateral (select * from whoop_sleep where nap = false and end_at >= b.s and end_at < b.e order by end_at desc limit 1) sl on true
       left join whoop_recovery r on r.cycle_id = sl.cycle_id
       left join whoop_cycle c on c.id = sl.cycle_id
      order by b.day`,
    [startDate, endDate, env.tz],
  );
  const r1 = (v: any) => (v == null ? null : Math.round(Number(v) * 10) / 10);
  return rows.map((r) => ({
    date: r.date,
    recovery: r.recovery_score,
    hrv_ms: r1(r.hrv_ms),
    resting_hr: r.resting_hr,
    sleep_h: r.in_bed_ms != null ? Math.round((Number(r.in_bed_ms) - Number(r.awake_ms || 0)) / 36_000) / 100 : null,
    sleep_perf: r.performance_pct,
    strain: r1(r.strain),
    steps: r.steps != null ? Number(r.steps) : null,
  }));
}

const mean = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; };

export async function getBodyPeriod(period: Period, anchor = localDate()): Promise<BodySpan> {
  const today = localDate();
  const firstDate = await firstAnyData();
  const r = periodRange(period, anchor > today ? today : anchor, firstDate, today);
  const last = r.end > today ? today : r.end;
  const rows = await bodyRows(r.start, addDays(last, 1)); // +1 day: "the night after" the last day
  const [places, cats] = await Promise.all([getPlaces(), getCategories()]);
  const unknownId = cats.find((c) => c.key === 'unknown')!.id;
  const sleepId = cats.find((c) => c.key === 'sleep')?.id;
  const workId = cats.find((c) => c.key === 'work')?.id;
  const bounds = r.start <= last ? await dayBoundsRange(r.start, last) : new Map<string, { start: Date; end: Date }>();

  const days: BodyDay[] = [];
  for (const row of rows) {
    if (row.date > last) break;
    const b = bounds.get(row.date);
    let workday: boolean | null = null;
    if (b) {
      const a = await getActivity(row.date, { places, cats, bounds: b, geocodeBudget: 0 });
      const awake = Object.entries(a.totals).filter(([id]) => Number(id) !== unknownId && Number(id) !== sleepId).reduce((x, [, m]) => x + m, 0);
      if (awake >= 180) workday = workId != null && (a.totals[workId] || 0) >= WORKDAY_MIN;
    }
    days.push({ ...row, workday });
  }
  const byDate = new Map(rows.map((x) => [x.date, x]));
  const cmp = (flag: boolean): BodyCompare => {
    const ds = days.filter((d) => d.workday === flag);
    const after = ds.map((d) => byDate.get(addDays(d.date, 1)));
    return {
      days: ds.length,
      strain: mean(ds.map((d) => d.strain)),
      steps: mean(ds.map((d) => d.steps)),
      sleepAfter: mean(after.map((x) => x?.sleep_h)),
      recoveryAfter: mean(after.map((x) => x?.recovery)),
      hrvAfter: mean(after.map((x) => x?.hrv_ms)),
      rhrAfter: mean(after.map((x) => x?.resting_hr)),
    };
  };
  return { period, label: r.label, ...navAnchors(period, r.start, r.end, firstDate, today), days, compare: { work: cmp(true), off: cmp(false) } };
}

/** Compute and cache past days in the background so long periods load fast. */
export async function warmCache(limit = 120): Promise<number> {
  const first = await firstDataDate();
  const yesterday = addDays(localDate(), -1);
  if (first > yesterday) return 0;
  const done = new Set((await q<{ d: string }>(`select to_char(day, 'YYYY-MM-DD') d from day_cache where (payload->>'v')::int = $1`, [VERSION])).map((r) => r.d));
  const bounds = await dayBoundsRange(first, yesterday);
  const [places, cats] = await Promise.all([getPlaces(), getCategories()]);
  let n = 0;
  for (const [date, b] of [...bounds].reverse()) {
    if (done.has(date)) continue;
    await getActivity(date, { places, cats, bounds: b, geocodeBudget: 0 });
    if (++n >= limit) break;
  }
  return n;
}
