// Assembles everything the viewer (and Claude) needs for one local day.
import { q, one } from './db';
import { env } from './env';
import { classify, overlaySleep, type GpsPoint, type Label, type Segment } from './classify';
import { thin, haversine } from './geo';
import { dayBounds, localDate } from './time';
import { nameStops, geocodeKey } from './geocode';
import { getCategories, getPlaces, type Category, type Place } from './categories';
import { getTrackingStart } from './tracking';

export const VERSION = 10; // bump to recompute cached days after logic changes
/** A stop this long counts: it gets a name, shows in untagged spots and can be tagged. Matches the Day timeline's Tag button. */
export const STOP_MIN_MS = 5 * 60_000;
const SEED_MS = 12 * 3_600_000;

export interface DaySegment extends Segment { categoryId: number }
export interface Stop { start: number; end: number; minutes: number; name: string; label: Label; categoryId: number; lat: number; lon: number; placeId: number | null }

export interface ActivityPayload {
  v: number;
  segments: DaySegment[];
  totals: Record<string, number>; // categoryId -> minutes
  driving_m: number;
  walking_m: number;
  stops: Stop[];
  pointCount: number;
  lastPointAt: number | null;
}

export interface WhoopDay {
  recovery: number | null;
  hrv_ms: number | null;
  resting_hr: number | null;
  spo2_pct: number | null;
  skin_temp_c: number | null;
  strain: number | null;
  kilojoule: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  steps: number | null;
  sleep: null | {
    start: string; end: string; asleep_h: number; in_bed_h: number; performance_pct: number | null; efficiency_pct: number | null;
    consistency_pct: number | null; respiratory_rate: number | null; light_h: number; deep_h: number; rem_h: number; awake_h: number; disturbances: number | null;
  };
  naps: { start: string; end: string; asleep_h: number }[];
  workouts: { id: string; sport: string; start: string; end: string; strain: number | null; avg_hr: number | null; max_hr: number | null; kcal: number | null; distance_m: number | null }[];
  /** averages over the 30 days before this day, for context */
  baseline: Record<'recovery' | 'hrv_ms' | 'resting_hr' | 'spo2_pct' | 'skin_temp_c' | 'strain' | 'kcal' | 'steps' | 'avg_hr' | 'asleep_h' | 'performance_pct' | 'respiratory_rate', number | null>;
}

export interface DayPayload {
  date: string;
  tz: string;
  isToday: boolean;
  start: string;
  end: string;
  whoop: WhoopDay;
  activity: ActivityPayload;
  places: Place[];
  categories: Category[];
}

async function loadPoints(start: Date, end: Date): Promise<GpsPoint[]> {
  const rows = await q<{ t: string; lat: number; lon: number; acc: number | null; speed: number | null; motion: string[] }>(
    `select (extract(epoch from ts) * 1000)::bigint as t, lat, lon, accuracy_m as acc, speed_mps as speed, motion
       from location_point where ts >= $1 and ts < $2 order by ts`,
    [new Date(start.getTime() - SEED_MS), end],
  );
  return rows.map((r) => ({ t: Number(r.t), lat: r.lat, lon: r.lon, acc: r.acc, speed: r.speed, motion: r.motion }));
}

async function loadSleeps(start: Date, end: Date) {
  const rows = await q<{ s: string; e: string; nap: boolean }>(
    `select (extract(epoch from start_at) * 1000)::bigint s, (extract(epoch from end_at) * 1000)::bigint e, nap
       from whoop_sleep where end_at > $1 and start_at < $2 order by start_at`,
    [start, end],
  );
  return rows.map((r) => ({ start: Number(r.s), end: Number(r.e), nap: r.nap }));
}

export function categoryResolver(places: Place[], cats: Category[]) {
  const byKey = new Map(cats.filter((c) => c.key).map((c) => [c.key!, c.id]));
  const placeCat = new Map(places.map((p) => [p.id, p.category_id ?? byKey.get('other')!]));
  return (s: { label: Label; placeId: number | null }): number => {
    if (s.label === 'place' && s.placeId != null) return placeCat.get(s.placeId) ?? byKey.get('other')!;
    if (s.label === 'place') return byKey.get('other')!;
    return byKey.get(s.label)!;
  };
}

async function computeActivity(start: Date, end: Date, places: Place[], cats: Category[]): Promise<ActivityPayload> {
  const [pts, sleeps, trackFrom] = await Promise.all([loadPoints(start, end), loadSleeps(start, end), getTrackingStart()]);
  const dayStart = start.getTime();
  const winStart = trackFrom && trackFrom > dayStart ? Math.min(trackFrom, end.getTime()) : dayStart;
  const winEnd = Math.max(Math.min(end.getTime(), Date.now()), winStart + 1);
  const c = overlaySleep(classify(pts.filter((p) => !trackFrom || p.t >= trackFrom), places, winStart, winEnd), sleeps, winStart, winEnd);
  // before tracking started: nothing counts
  if (winStart > dayStart) {
    const first = c.segments[0];
    if (first && first.label === 'unknown' && first.start === winStart) first.start = dayStart;
    else c.segments.unshift({ label: 'unknown', start: dayStart, end: winStart, placeId: null, placeName: null, lat: null, lon: null, distance_m: 0, coords: [] });
  }
  const catOf = categoryResolver(places, cats);

  const segments: DaySegment[] = c.segments.map((s) => {
    const minGap = s.label === 'driving' ? 25 : 8;
    const coords = thin(s.coords.map(([lon, lat]) => ({ lon, lat })), minGap).map((p) => [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))] as [number, number]);
    return { ...s, coords, categoryId: catOf(s) };
  });

  // Join each drive/walk to the stop it left and the stop it reached, so short trips with few points still draw.
  const anchor = (s: DaySegment | undefined, end: 'last' | 'first'): [number, number] | null => {
    if (!s || s.label === 'unknown') return null;
    if (s.lat != null && s.lon != null && s.label !== 'driving' && s.label !== 'walking') return [Number(s.lon.toFixed(6)), Number(s.lat.toFixed(6))];
    const c = end === 'last' ? s.coords[s.coords.length - 1] : s.coords[0];
    return c ?? null;
  };
  segments.forEach((s, i) => {
    if (s.label !== 'driving' && s.label !== 'walking') return;
    const a = anchor(segments[i - 1], 'last'), b = anchor(segments[i + 1], 'first');
    const near = (p: [number, number] | null, q: [number, number] | undefined) => p && (!q || haversine(p[1], p[0], q[1], q[0]) < 5000);
    if (a && near(a, s.coords[0])) s.coords = [a, ...s.coords];
    if (b && near(b, s.coords[s.coords.length - 1])) s.coords = [...s.coords, b];
  });

  const totals: Record<string, number> = {};
  for (const s of segments) totals[s.categoryId] = (totals[s.categoryId] || 0) + (s.end - s.start) / 60_000;
  for (const k of Object.keys(totals)) totals[k] = Math.round(totals[k]);

  const stops: Stop[] = segments
    .filter((s) => (s.label === 'place' || s.label === 'elsewhere') && s.lat != null && s.end - s.start >= STOP_MIN_MS)
    .map((s) => ({ start: s.start, end: s.end, minutes: Math.round((s.end - s.start) / 60_000), label: s.label, categoryId: s.categoryId, name: s.placeName || '', lat: s.lat!, lon: s.lon!, placeId: s.placeId }));

  const inDay = pts.filter((p) => p.t >= winStart);
  return { v: VERSION, segments, totals, driving_m: c.driving_m, walking_m: c.walking_m, stops, pointCount: inDay.length, lastPointAt: inDay.length ? inDay[inDay.length - 1].t : null };
}

/** Activity for a day, cached once the day is over. Names unnamed stops (a few per call). */
export async function getActivity(date: string, opts: { geocodeBudget?: number; places?: Place[]; cats?: Category[]; bounds?: { start: Date; end: Date } } = {}): Promise<ActivityPayload> {
  const { start, end } = opts.bounds ?? await dayBounds(date);
  const past = end.getTime() <= Date.now();
  let act: ActivityPayload | null = null;
  if (past) {
    const hit = await one<{ payload: ActivityPayload }>('select payload from day_cache where day = $1', [date]);
    if (hit && hit.payload.v === VERSION) act = hit.payload;
  }
  let dirty = false;
  if (!act) {
    const [places, cats] = await Promise.all([opts.places ?? getPlaces(), opts.cats ?? getCategories()]);
    act = await computeActivity(start, end, places, cats);
    dirty = true;
  }

  const budget = opts.geocodeBudget ?? 0;
  const unnamed = act.stops.filter((s) => !s.name && s.label === 'elsewhere');
  if (unnamed.length && budget > 0) {
    const names = await nameStops(unnamed, budget);
    for (const s of act.stops) {
      const n = !s.name ? names.get(geocodeKey(s.lat, s.lon)) : undefined;
      if (n) { s.name = n; dirty = true; }
    }
    for (const seg of act.segments) {
      if (seg.label === 'elsewhere' && !seg.placeName && seg.lat != null) {
        const n = names.get(geocodeKey(seg.lat, seg.lon!));
        if (n) seg.placeName = n;
      }
    }
  }
  if (past && dirty) {
    await q(
      `insert into day_cache (day, payload, computed_at) values ($1, $2, now())
       on conflict (day) do update set payload = excluded.payload, computed_at = now()`,
      [date, JSON.stringify(act)],
    );
  }
  return act;
}

const h = (ms: unknown) => Math.round((Number(ms) || 0) / 36_000) / 100;

export async function getWhoopDay(start: Date, end: Date): Promise<WhoopDay> {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const sleep = await one<any>(
    `select * from whoop_sleep where nap = false and end_at >= $1 and end_at < $2 order by end_at desc limit 1`, [start, end]);
  const rec = sleep
    ? await one<any>('select * from whoop_recovery where cycle_id = $1 or sleep_id = $2 limit 1', [sleep.cycle_id, sleep.id])
    : null;
  const cyc = sleep?.cycle_id
    ? await one<any>('select * from whoop_cycle where id = $1', [sleep.cycle_id])
    : await one<any>('select * from whoop_cycle where start_at >= $1 and start_at < $2 order by start_at desc limit 1', [new Date(start.getTime() - 6 * 3_600_000), end]);
  const naps = await q<any>('select * from whoop_sleep where nap = true and start_at >= $1 and start_at < $2 order by start_at', [start, end]);
  const workouts = await q<any>('select * from whoop_workout where start_at >= $1 and start_at < $2 order by start_at', [start, end]);
  const from = new Date(start.getTime() - 30 * 86_400_000);
  const [bc, br, bs] = await Promise.all([
    one<any>(`select avg(strain) strain, avg(kilojoule) / 4.184 kcal, avg(steps) steps, avg(avg_hr) avg_hr
                from whoop_cycle where start_at >= $1 and start_at < $2 and strain is not null`, [from, start]),
    one<any>(`select avg(r.recovery_score) recovery, avg(r.hrv_ms) hrv_ms, avg(r.resting_hr) resting_hr, avg(r.spo2_pct) spo2_pct, avg(r.skin_temp_c) skin_temp_c
                from whoop_recovery r join whoop_cycle c on c.id = r.cycle_id
               where c.start_at >= $1 and c.start_at < $2 and r.recovery_score is not null`, [from, start]),
    one<any>(`select avg((in_bed_ms - awake_ms) / 3600000.0) asleep_h, avg(performance_pct) performance_pct, avg(respiratory_rate) respiratory_rate
                from whoop_sleep where nap = false and end_at >= $1 and end_at < $2 and in_bed_ms is not null`, [from, start]),
  ]);
  const n = (v: unknown) => (v == null ? null : Number(v));

  return {
    recovery: rec?.recovery_score ?? null,
    hrv_ms: rec?.hrv_ms != null ? Math.round(rec.hrv_ms * 10) / 10 : null,
    resting_hr: rec?.resting_hr ?? null,
    spo2_pct: rec?.spo2_pct ?? null,
    skin_temp_c: rec?.skin_temp_c ?? null,
    strain: cyc?.strain != null ? Math.round(cyc.strain * 10) / 10 : null,
    kilojoule: cyc?.kilojoule ?? null,
    avg_hr: cyc?.avg_hr ?? null,
    max_hr: cyc?.max_hr ?? null,
    steps: cyc?.steps ?? null,
    sleep: sleep ? {
      start: new Date(sleep.start_at).toISOString(),
      end: new Date(sleep.end_at).toISOString(),
      in_bed_h: h(sleep.in_bed_ms),
      asleep_h: h(Number(sleep.in_bed_ms) - Number(sleep.awake_ms)),
      awake_h: h(sleep.awake_ms), light_h: h(sleep.light_ms), deep_h: h(sleep.deep_ms), rem_h: h(sleep.rem_ms),
      performance_pct: sleep.performance_pct, efficiency_pct: sleep.efficiency_pct, consistency_pct: sleep.consistency_pct,
      respiratory_rate: sleep.respiratory_rate, disturbances: sleep.disturbances,
    } : null,
    naps: naps.map((n) => ({ start: new Date(n.start_at).toISOString(), end: new Date(n.end_at).toISOString(), asleep_h: h(Number(n.in_bed_ms) - Number(n.awake_ms)) })),
    workouts: workouts.map((w) => ({
      id: w.id, sport: (w.sport_name || 'Activity').replace(/[-_]/g, ' '), start: new Date(w.start_at).toISOString(), end: new Date(w.end_at).toISOString(),
      strain: w.strain != null ? Math.round(w.strain * 10) / 10 : null, avg_hr: w.avg_hr, max_hr: w.max_hr,
      kcal: w.kilojoule != null ? Math.round(w.kilojoule / 4.184) : null, distance_m: w.distance_m,
    })),
    baseline: {
      recovery: n(br?.recovery), hrv_ms: n(br?.hrv_ms), resting_hr: n(br?.resting_hr), spo2_pct: n(br?.spo2_pct), skin_temp_c: n(br?.skin_temp_c),
      strain: n(bc?.strain), kcal: n(bc?.kcal), steps: n(bc?.steps), avg_hr: n(bc?.avg_hr),
      asleep_h: n(bs?.asleep_h), performance_pct: n(bs?.performance_pct), respiratory_rate: n(bs?.respiratory_rate),
    },
  };
}

export async function getDay(date: string): Promise<DayPayload> {
  const { start, end } = await dayBounds(date);
  const [places, categories] = await Promise.all([getPlaces(), getCategories()]);
  const [activity, whoop] = await Promise.all([
    getActivity(date, { geocodeBudget: 6, places, cats: categories }),
    getWhoopDay(start, end),
  ]);
  return { date, tz: env.tz, isToday: date === localDate(), start: start.toISOString(), end: end.toISOString(), whoop, activity, places, categories };
}
