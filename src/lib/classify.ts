// Turns a raw GPS trail into labelled segments: home / work / driving / walking / elsewhere / unknown.
// Pure functions only — unit-tested in tests/classify.test.ts.

import { haversine } from './geo.ts';

export type Label = 'home' | 'work' | 'driving' | 'walking' | 'elsewhere' | 'unknown';
export const LABELS: Label[] = ['home', 'work', 'driving', 'walking', 'elsewhere', 'unknown'];

export interface GpsPoint {
  t: number; // epoch ms
  lat: number;
  lon: number;
  acc?: number | null;
  speed?: number | null; // m/s, null/negative = unknown
  motion?: string[];
}

export interface PlaceDef {
  id: number;
  name: string;
  kind: 'home' | 'work' | 'other';
  lat: number;
  lon: number;
  radius_m: number;
}

export interface Segment {
  label: Label;
  start: number;
  end: number;
  placeId: number | null;
  placeName: string | null;
  lat: number | null; // centroid for stationary segments
  lon: number | null;
  distance_m: number;
  coords: [number, number][]; // [lon, lat] for drawing
}

export interface Classified {
  segments: Segment[];
  totals: Record<Label, number>; // minutes
  driving_m: number;
  walking_m: number;
}

const GAP_MS = 15 * 60_000; // longer than this between points = a gap
const STILL_RADIUS_M = 300; // displacement across a gap that still counts as "didn't move"
const MAX_EXTEND_MS = 18 * 3_600_000; // how long a stationary label may be extended into silence
const DRIVE_MPS = 7; // ~25 km/h
const FOOT_MPS = 0.9; // ~3 km/h
const MIN_DUR: Record<Label, number> = {
  driving: 2 * 60_000,
  walking: 2 * 60_000,
  elsewhere: 6 * 60_000,
  home: 4 * 60_000,
  work: 4 * 60_000,
  unknown: 1,
};

interface P extends GpsPoint { v: number | null; label: Label; placeId: number | null }
interface Iv { s: number; e: number; label: Label; placeId: number | null; dist: number; pts: P[] }

function placeFor(lat: number, lon: number, places: PlaceDef[]): PlaceDef | null {
  let best: PlaceDef | null = null;
  let bestD = Infinity;
  for (const pl of places) {
    const d = haversine(lat, lon, pl.lat, pl.lon);
    if (d <= pl.radius_m && d < bestD) { best = pl; bestD = d; }
  }
  return best;
}

function stationaryLabel(lat: number, lon: number, places: PlaceDef[]): { label: Label; placeId: number | null } {
  const pl = placeFor(lat, lon, places);
  if (!pl) return { label: 'elsewhere', placeId: null };
  return { label: pl.kind === 'other' ? 'elsewhere' : pl.kind, placeId: pl.id };
}

function pointLabel(p: GpsPoint, v: number | null, places: PlaceDef[]): { label: Label; placeId: number | null } {
  const m = (p.motion || []).map((x) => x.toLowerCase());
  const driveSignal = m.includes('driving') || m.includes('automotive');
  const footSignal = m.includes('walking') || m.includes('running') || m.includes('cycling') || m.includes('on_foot');
  const still = m.includes('stationary');
  const pl = placeFor(p.lat, p.lon, places);

  const driving = (v !== null && v >= DRIVE_MPS) || (driveSignal && (v === null || v >= 1.5) && !(still && v !== null && v < 1));
  if (driving && !(pl && v !== null && v < 4)) return { label: 'driving', placeId: null };

  // Inside home/work: walking around still counts as being there.
  if (pl && pl.kind !== 'other') return { label: pl.kind, placeId: pl.id };

  const walking = footSignal || (!still && v !== null && v >= FOOT_MPS && v < DRIVE_MPS);
  if (walking && !pl) return { label: 'walking', placeId: null };
  if (pl) return { label: 'elsewhere', placeId: pl.id };
  return { label: 'elsewhere', placeId: null };
}

function prepare(raw: GpsPoint[], places: PlaceDef[]): P[] {
  const pts = raw
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && (p.acc == null || p.acc <= 150))
    .sort((a, b) => a.t - b.t)
    .filter((p, i, arr) => i === 0 || p.t !== arr[i - 1].t);

  return pts.map((p, i) => {
    let v: number | null = p.speed != null && p.speed >= 0 ? p.speed : null;
    if (v === null) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const dt = (b.t - a.t) / 1000;
      if (dt > 0 && dt <= 300) v = haversine(a.lat, a.lon, b.lat, b.lon) / dt;
    }
    const { label, placeId } = pointLabel(p, v, places);
    return { ...p, v, label, placeId };
  });
}

function sameKey(a: Iv, b: Iv) {
  return a.label === b.label && a.placeId === b.placeId;
}

function mergeAdjacent(ivs: Iv[]): Iv[] {
  const out: Iv[] = [];
  for (const iv of ivs) {
    const last = out[out.length - 1];
    if (last && sameKey(last, iv) && last.e === iv.s) {
      last.e = iv.e; last.dist += iv.dist; last.pts.push(...iv.pts);
    } else out.push({ ...iv, pts: iv.pts.slice() });
  }
  return out;
}

function smooth(ivs: Iv[]): Iv[] {
  let list = mergeAdjacent(ivs);
  for (let guard = 0; guard < 500; guard++) {
    let idx = -1;
    let shortest = Infinity;
    for (let i = 0; i < list.length; i++) {
      const iv = list[i];
      const dur = iv.e - iv.s;
      if (iv.label === 'unknown') continue;
      if (dur < MIN_DUR[iv.label] && dur < shortest && list.length > 1) { shortest = dur; idx = i; }
    }
    if (idx < 0) break;
    const iv = list[idx];
    const prev = list[idx - 1];
    const next = list[idx + 1];
    const target = !prev ? next : !next ? prev
      : prev.label === 'unknown' ? next : next.label === 'unknown' ? prev
      : (prev.e - prev.s) >= (next.e - next.s) ? prev : next;
    if (!target || target.label === 'unknown') { list[idx] = { ...iv, label: 'unknown', placeId: null }; list = mergeAdjacent(list); continue; }
    // absorb: moving distance is kept only if the target is also a moving label
    const moving = target.label === 'driving' || target.label === 'walking';
    const merged: Iv = {
      s: Math.min(target.s, iv.s), e: Math.max(target.e, iv.e), label: target.label, placeId: target.placeId,
      dist: target.dist + (moving ? iv.dist : 0), pts: target === prev ? [...prev.pts, ...iv.pts] : [...iv.pts, ...next!.pts],
    };
    const lo = target === prev ? idx - 1 : idx;
    list.splice(lo, 2, merged);
    list = mergeAdjacent(list);
  }
  return list;
}

/**
 * @param raw     points covering the window, plus any points shortly before it (used as a seed)
 * @param winStart start of the day (ms)
 * @param winEnd   end of the visible window (ms) — min(end of day, now)
 */
export function classify(raw: GpsPoint[], places: PlaceDef[], winStart: number, winEnd: number): Classified {
  const pts = prepare(raw, places);
  const ivs: Iv[] = [];

  if (pts.length === 0 || pts[0].t > winStart) {
    const firstT = pts.length ? Math.min(pts[0].t, winEnd) : winEnd;
    if (firstT > winStart) ivs.push({ s: winStart, e: firstT, label: 'unknown', placeId: null, dist: 0, pts: [] });
  }

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!b) {
      // tail: extend a stationary state into silence, otherwise mark unknown after a short grace
      const s = a.t;
      if (s >= winEnd) break;
      const stationary = a.label !== 'driving' && a.label !== 'walking';
      const st = stationary ? { label: a.label, placeId: a.placeId } : stationaryLabel(a.lat, a.lon, places);
      const holdUntil = Math.min(winEnd, s + (stationary ? MAX_EXTEND_MS : GAP_MS));
      ivs.push({ s, e: holdUntil, label: st.label, placeId: st.placeId, dist: 0, pts: [a] });
      if (holdUntil < winEnd) ivs.push({ s: holdUntil, e: winEnd, label: 'unknown', placeId: null, dist: 0, pts: [] });
      break;
    }
    const dt = b.t - a.t;
    const d = haversine(a.lat, a.lon, b.lat, b.lon);
    if (dt <= GAP_MS) {
      const moving = a.label === 'driving' || a.label === 'walking';
      ivs.push({ s: a.t, e: b.t, label: a.label, placeId: a.placeId, dist: moving ? d : 0, pts: [a] });
    } else if (d < STILL_RADIUS_M) {
      const st = stationaryLabel(b.lat, b.lon, places);
      const label = a.label === 'driving' || a.label === 'walking' ? st.label : a.label;
      const placeId = a.label === 'driving' || a.label === 'walking' ? st.placeId : a.placeId;
      ivs.push({ s: a.t, e: b.t, label, placeId, dist: 0, pts: [a] });
    } else {
      // moved a meaningful distance with no data in between
      const avg = d / (dt / 1000);
      const label: Label = avg >= DRIVE_MPS && dt <= 3 * 3_600_000 ? 'driving' : 'unknown';
      ivs.push({ s: a.t, e: b.t, label, placeId: null, dist: label === 'driving' ? d : 0, pts: [a] });
    }
  }

  // clip to window
  const clipped = ivs
    .map((iv) => ({ ...iv, s: Math.max(iv.s, winStart), e: Math.min(iv.e, winEnd) }))
    .filter((iv) => iv.e > iv.s);

  const smoothed = smooth(clipped);

  const placeById = new Map(places.map((p) => [p.id, p]));
  const segments: Segment[] = smoothed.map((iv) => {
    const inWin = iv.pts.filter((p) => p.t >= winStart - GAP_MS && p.t <= winEnd);
    const stationary = iv.label !== 'driving' && iv.label !== 'walking' && iv.label !== 'unknown';
    let lat: number | null = null;
    let lon: number | null = null;
    if (stationary && inWin.length) {
      // median is robust to GPS jitter
      const la = inWin.map((p) => p.lat).sort((x, y) => x - y);
      const lo = inWin.map((p) => p.lon).sort((x, y) => x - y);
      lat = la[Math.floor(la.length / 2)];
      lon = lo[Math.floor(lo.length / 2)];
    }
    const pl = iv.placeId != null ? placeById.get(iv.placeId) : undefined;
    return {
      label: iv.label,
      start: iv.s,
      end: iv.e,
      placeId: iv.placeId,
      placeName: pl ? pl.name : null,
      lat: pl ? pl.lat : lat,
      lon: pl ? pl.lon : lon,
      distance_m: Math.round(iv.dist),
      coords: inWin.map((p) => [p.lon, p.lat] as [number, number]),
    };
  });

  const totals = Object.fromEntries(LABELS.map((l) => [l, 0])) as Record<Label, number>;
  let driving_m = 0;
  let walking_m = 0;
  for (const s of segments) {
    totals[s.label] += (s.end - s.start) / 60_000;
    if (s.label === 'driving') driving_m += s.distance_m;
    if (s.label === 'walking') walking_m += s.distance_m;
  }
  for (const l of LABELS) totals[l] = Math.round(totals[l]);

  return { segments, totals, driving_m: Math.round(driving_m), walking_m: Math.round(walking_m) };
}
