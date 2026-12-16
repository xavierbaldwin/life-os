// Aggregates many days of activity into a map-ready summary: places sized by time,
// a movement density grid (heatmap), and actual routes for short periods.
import { haversine, thin } from './geo';
import { nameStops, geocodeKey } from './geocode';
import type { ActivityPayload } from './day';
import type { Place } from './categories';

export interface Spot {
  key: string;
  placeId: number | null; // null = untagged
  name: string;
  categoryId: number;
  lat: number;
  lon: number;
  minutes: number; // awake time there
  sleepMinutes: number;
  visits: number;
  avgVisit: number;
  first: number;
  last: number;
  days: number;
  weekday: number[]; // minutes, Mon..Sun
  hours: number[]; // minutes per local hour of day
}

export interface TimeMapData {
  spots: Spot[];
  grid: [number, number, number, number][]; // lat, lon, weight, mode (0 driving, 1 walking)
  routes: { m: number; c: [number, number][] }[] | null;
  totals: { driving_km: number; walking_km: number; trips: number };
}

interface Acc extends Spot { n: number; dates: Set<string> }

const GRID = 1000; // ~110 m cells
const CLUSTER_M = 150;

export class MapAccumulator {
  private tagged = new Map<number, Acc>();
  private loose: Acc[] = [];
  private grid = new Map<string, [number, number, number, number, number]>(); // lat, lon, weight, drive w, walk w
  private routes: { m: number; c: [number, number][] }[] = [];
  private km = { d: 0, w: 0 };
  private trips = 0;
  private placeById: Map<number, Place>;

  constructor(places: Place[], private elsewhereCat: number, private withRoutes: boolean) {
    this.placeById = new Map(places.map((p) => [p.id, p]));
  }

  private blank(key: string, placeId: number | null, name: string, categoryId: number, lat: number, lon: number): Acc {
    return { key, placeId, name, categoryId, lat, lon, minutes: 0, sleepMinutes: 0, visits: 0, avgVisit: 0, first: Infinity, last: 0, days: 0, weekday: new Array(7).fill(0), hours: new Array(24).fill(0), n: 0, dates: new Set() };
  }

  private addVisit(acc: Acc, s: number, e: number, dayStart: number, date: string, sleep: boolean) {
    const mins = (e - s) / 60_000;
    if (sleep) { acc.sleepMinutes += mins; return; }
    acc.minutes += mins;
    acc.visits++;
    acc.first = Math.min(acc.first, s);
    acc.last = Math.max(acc.last, e);
    acc.dates.add(date);
    const dow = (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7;
    acc.weekday[dow] += mins;
    for (let t = s; t < e;) {
      const h = Math.min(23, Math.max(0, Math.floor((t - dayStart) / 3_600_000)));
      const next = Math.min(e, dayStart + (h + 1) * 3_600_000);
      acc.hours[h] += (Math.max(next, t + 1) - t) / 60_000;
      t = Math.max(next, t + 1);
    }
  }

  addDay(a: ActivityPayload, dayStart: number, date: string) {
    for (const s of a.segments) {
      const sleep = s.label === 'sleep';
      if ((s.label === 'place' || sleep) && s.placeId != null && this.placeById.has(s.placeId)) {
        const p = this.placeById.get(s.placeId)!;
        let acc = this.tagged.get(p.id);
        if (!acc) { acc = this.blank(`p${p.id}`, p.id, p.name, s.categoryId, p.lat, p.lon); this.tagged.set(p.id, acc); }
        if (!sleep) acc.categoryId = s.categoryId;
        this.addVisit(acc, s.start, s.end, dayStart, date, sleep);
      } else if (s.label === 'elsewhere' && s.lat != null && s.lon != null && s.end - s.start >= 10 * 60_000) {
        let acc = this.loose.find((k) => haversine(k.lat, k.lon, s.lat!, s.lon!) <= CLUSTER_M);
        if (!acc) { acc = this.blank(`u${this.loose.length}`, null, s.placeName || '', this.elsewhereCat, s.lat, s.lon); this.loose.push(acc); }
        else {
          acc.lat = (acc.lat * acc.n + s.lat) / (acc.n + 1);
          acc.lon = (acc.lon * acc.n + s.lon) / (acc.n + 1);
          if (!acc.name && s.placeName) acc.name = s.placeName;
        }
        acc.n++;
        this.addVisit(acc, s.start, s.end, dayStart, date, false);
      } else if ((s.label === 'driving' || s.label === 'walking') && s.coords.length > 1) {
        const mode = s.label === 'driving' ? 0 : 1;
        this.trips++;
        if (mode === 0) this.km.d += s.distance_m / 1000; else this.km.w += s.distance_m / 1000;
        for (const [lon, lat] of s.coords) {
          const k = `${Math.round(lat * GRID)},${Math.round(lon * GRID)}`;
          const cell = this.grid.get(k) || [Math.round(lat * GRID) / GRID, Math.round(lon * GRID) / GRID, 0, 0, 0];
          const w = mode === 0 ? 1 : 2; // walking points are denser-spaced but each counts more for a person on foot
          cell[2] += w; cell[mode === 0 ? 3 : 4] += w;
          this.grid.set(k, cell);
        }
        if (this.withRoutes) {
          const pts = thin(s.coords.map(([lo, la]) => ({ lon: lo, lat: la })), mode === 0 ? 60 : 15);
          this.routes.push({ m: mode, c: pts.map((p) => [Number(p.lon.toFixed(5)), Number(p.lat.toFixed(5))]) });
        }
      }
    }
  }

  async finish(): Promise<TimeMapData> {
    const fin = (a: Acc): Spot => {
      const { n: _n, dates, ...rest } = a;
      void _n;
      return {
        ...rest, days: dates.size, minutes: Math.round(a.minutes), sleepMinutes: Math.round(a.sleepMinutes),
        avgVisit: a.visits ? Math.round(a.minutes / a.visits) : 0, first: Number.isFinite(a.first) ? a.first : 0,
        lat: Number(a.lat.toFixed(6)), lon: Number(a.lon.toFixed(6)),
        weekday: a.weekday.map((m) => Math.round(m)), hours: a.hours.map((m) => Math.round(m)),
      };
    };
    const loose = this.loose.filter((a) => a.minutes >= 15).sort((x, y) => y.minutes - x.minutes).slice(0, 120);
    const unnamed = loose.filter((a) => !a.name).slice(0, 8);
    if (unnamed.length) {
      const names = await nameStops(unnamed.map((a) => ({ lat: a.lat, lon: a.lon })), 3);
      for (const a of unnamed) a.name = names.get(geocodeKey(a.lat, a.lon)) || '';
    }
    const spots = [...[...this.tagged.values()].filter((a) => a.minutes > 0 || a.sleepMinutes > 0), ...loose].map(fin).sort((x, y) => y.minutes - x.minutes);
    const grid = [...this.grid.values()].map(([la, lo, w, d, wk]) => [la, lo, w, wk > d ? 1 : 0] as [number, number, number, number]);
    return { spots, grid, routes: this.withRoutes ? this.routes : null, totals: { driving_km: Math.round(this.km.d), walking_km: Math.round(this.km.w * 10) / 10, trips: this.trips } };
  }
}
