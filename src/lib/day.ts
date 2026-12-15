// Assembles everything the viewer (and Claude) needs for one local day.
import { q, one } from './db';
import { env } from './env';
import { classify, type Classified, type GpsPoint, type PlaceDef, type Label, type Segment } from './classify';
import { thin } from './geo';
import { dayBounds, localDate } from './time';
import { nameStops, geocodeKey } from './geocode';
import { foodBetween, totals, type FoodEntry } from './food';

const CLASSIFIER_VERSION = 3;
const SEED_MS = 12 * 3_600_000;

export interface Stop { start: number; end: number; minutes: number; name: string; label: Label; lat: number; lon: number; placeId: number | null }

export interface ActivityPayload extends Classified {
  v: number;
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
  sleep: null | {
    start: string; end: string; asleep_h: number; in_bed_h: number; performance_pct: number | null; efficiency_pct: number | null;
    consistency_pct: number | null; respiratory_rate: number | null; light_h: number; deep_h: number; rem_h: number; awake_h: number; disturbances: number | null;
  };
  naps: { start: string; end: string; asleep_h: number }[];
  workouts: { id: string; sport: string; start: string; end: string; strain: number | null; avg_hr: number | null; max_hr: number | null; kcal: number | null; distance_m: number | null }[];
}

export interface DayPayload {
  date: string;
  tz: string;
  isToday: boolean;
  start: string;
  end: string;
  whoop: WhoopDay;
  activity: ActivityPayload;
  food: { entries: FoodEntry[]; totals: ReturnType<typeof totals> };
  places: PlaceDef[];
}

export async function getPlaces(): Promise<PlaceDef[]> {
  const rows = await q<PlaceDef>('select id, name, kind, lat, lon, radius_m from place order by kind, name');
  return rows.map((r) => ({ ...r, radius_m: Number(r.radius_m) }));
}

async function loadPoints(start: Date, end: Date): Promise<GpsPoint[]> {
  const rows = await q<{ t: string; lat: number; lon: number; acc: number | null; speed: number | null; motion: string[] }>(
    `select (extract(epoch from ts) * 1000)::bigint as t, lat, lon, accuracy_m as acc, speed_mps as speed, motion
       from location_point where ts >= $1 and ts < $2 order by ts`,
    [new Date(start.getTime() - SEED_MS), end],
  );
  return rows.map((r) => ({ t: Number(r.t), lat: r.lat, lon: r.lon, acc: r.acc, speed: r.speed, motion: r.motion }));
}

function buildStops(segs: Segment[]): Stop[] {
  return segs
    .filter((s) => (s.label === 'elsewhere' || s.label === 'home' || s.label === 'work') && s.lat != null && s.end - s.start >= 10 * 60_000)
    .map((s) => ({
      start: s.start, end: s.end, minutes: Math.round((s.end - s.start) / 60_000), label: s.label,
      name: s.placeName || (s.label === 'home' ? 'Home' : s.label === 'work' ? 'Work' : ''),
      lat: s.lat!, lon: s.lon!, placeId: s.placeId,
    }));
}

async function computeActivity(start: Date, end: Date, places: PlaceDef[]): Promise<ActivityPayload> {
  const pts = await loadPoints(start, end);
  const winEnd = Math.min(end.getTime(), Date.now());
  const c = classify(pts, places, start.getTime(), Math.max(winEnd, start.getTime() + 1));
  // trim drawing payload: thin each segment's polyline
  for (const s of c.segments) {
    const pts2 = s.coords.map(([lon, lat]) => ({ lon, lat }));
    const minGap = s.label === 'driving' ? 25 : 8;
    s.coords = thin(pts2, minGap).map((p) => [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))]);
  }
  const inDay = pts.filter((p) => p.t >= start.getTime());
  return {
    ...c,
    v: CLASSIFIER_VERSION,
    stops: buildStops(c.segments),
    pointCount: inDay.length,
    lastPointAt: inDay.length ? inDay[inDay.length - 1].t : null,
  };
}

/** Activity for a day, cached once the day is over. Names unnamed stops (a few per call). */
export async function getActivity(date: string, opts: { geocodeBudget?: number } = {}): Promise<ActivityPayload> {
  const { start, end } = await dayBounds(date);
  const places = await getPlaces();
  const past = end.getTime() <= Date.now();
  let act: ActivityPayload | null = null;
  if (past) {
    const hit = await one<{ payload: ActivityPayload }>('select payload from day_cache where day = $1', [date]);
    if (hit && hit.payload.v === CLASSIFIER_VERSION) act = hit.payload;
  }
  let dirty = false;
  if (!act) { act = await computeActivity(start, end, places); dirty = true; }

  const budget = opts.geocodeBudget ?? 0;
  const unnamed = act.stops.filter((s) => !s.name);
  if (unnamed.length) {
    const names = await nameStops(unnamed, budget);
    for (const s of act.stops) {
      if (!s.name) {
        const n = names.get(geocodeKey(s.lat, s.lon));
        if (n) { s.name = n; dirty = true; }
      }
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
  };
}

export async function getDay(date: string): Promise<DayPayload> {
  const { start, end } = await dayBounds(date);
  const [activity, whoop, entries, places] = await Promise.all([
    getActivity(date, { geocodeBudget: 6 }),
    getWhoopDay(start, end),
    foodBetween(start, end),
    getPlaces(),
  ]);
  return {
    date,
    tz: env.tz,
    isToday: date === localDate(),
    start: start.toISOString(),
    end: end.toISOString(),
    whoop,
    activity,
    food: { entries, totals: totals(entries) },
    places,
  };
}
