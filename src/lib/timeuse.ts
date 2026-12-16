// "Where the hours went" across a date range, plus WHOOP body trends and place suggestions.
import { q } from './db';
import { env } from './env';
import { addDays, dayBounds, localDate } from './time';
import { getActivity } from './day';
import { haversine } from './geo';
import { getCategories, getPlaces, type Category, type Place } from './categories';
import { nameStops, geocodeKey } from './geocode';

export interface TimeDay {
  date: string;
  dayStart: number;
  dayEnd: number;
  totals: Record<string, number>; // categoryId -> minutes
  ribbon: [number, number, number, number | null][]; // [categoryId, startMs, endMs, placeId]
  driving_km: number;
  walking_km: number;
}

export interface PlaceUse { placeId: number; name: string; categoryId: number; minutes: number; visits: number }
export interface Suggestion { lat: number; lon: number; name: string; minutes: number; visits: number; days: number; lastSeen: number }

export interface TimeRange {
  days: TimeDay[];
  categories: Category[];
  places: Place[];
  placeUse: PlaceUse[];
  suggestions: Suggestion[];
}

export async function getTimeRange(n: number, endDate = localDate()): Promise<TimeRange> {
  const count = Math.max(1, Math.min(120, Math.round(n)));
  const [places, cats] = await Promise.all([getPlaces(), getCategories()]);
  const placeById = new Map(places.map((p) => [p.id, p]));
  const days: TimeDay[] = [];
  const use = new Map<number, PlaceUse>();
  const loose: { lat: number; lon: number; name: string; minutes: number; date: string; end: number }[] = [];

  for (let i = count - 1; i >= 0; i--) {
    const date = addDays(endDate, -i);
    const { start, end } = await dayBounds(date);
    if (start.getTime() > Date.now()) continue;
    const a = await getActivity(date, { places, cats, geocodeBudget: 0 });
    days.push({
      date, dayStart: start.getTime(), dayEnd: end.getTime(), totals: a.totals,
      ribbon: a.segments.map((s) => [s.categoryId, s.start, s.end, s.placeId]),
      driving_km: Math.round(a.driving_m / 100) / 10, walking_km: Math.round(a.walking_m / 100) / 10,
    });
    for (const s of a.segments) {
      const mins = (s.end - s.start) / 60_000;
      if (s.label === 'place' && s.placeId != null && placeById.has(s.placeId)) {
        const u = use.get(s.placeId) || { placeId: s.placeId, name: placeById.get(s.placeId)!.name, categoryId: s.categoryId, minutes: 0, visits: 0 };
        u.minutes += mins; u.visits += 1;
        use.set(s.placeId, u);
      }
    }
    for (const st of a.stops) if (st.label === 'elsewhere') loose.push({ lat: st.lat, lon: st.lon, name: st.name, minutes: st.minutes, date, end: st.end });
  }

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
  const suggestions: Suggestion[] = top.map((c) => ({
    name: c.name, minutes: Math.round(c.minutes), visits: c.visits, days: c.dates.size, lastSeen: c.lastSeen,
    lat: Number(c.lat.toFixed(6)), lon: Number(c.lon.toFixed(6)),
  }));

  return {
    days, categories: cats, places,
    placeUse: [...use.values()].map((u) => ({ ...u, minutes: Math.round(u.minutes) })).sort((a, b) => b.minutes - a.minutes),
    suggestions,
  };
}

export interface BodyDay {
  date: string;
  recovery: number | null;
  hrv_ms: number | null;
  resting_hr: number | null;
  sleep_h: number | null;
  sleep_perf: number | null;
  strain: number | null;
}

export async function getBody(n: number, endDate = localDate()): Promise<BodyDay[]> {
  const count = Math.max(1, Math.min(366, Math.round(n)));
  const startDate = addDays(endDate, -(count - 1));
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const rows = await q<any>(
    `with d as (select generate_series($1::date, $2::date, interval '1 day')::date as day),
     b as (select day, (day::timestamp at time zone $3) s, ((day + 1)::timestamp at time zone $3) e from d)
     select to_char(b.day, 'YYYY-MM-DD') as date, sl.in_bed_ms, sl.awake_ms, sl.performance_pct,
            r.recovery_score, r.hrv_ms, r.resting_hr, c.strain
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
  }));
}
