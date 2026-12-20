// Turns a raw GPS trail into labelled segments, then lays WHOOP sleep over the top.
// Pure functions only — unit-tested in tests/classify.test.ts.

import { haversine } from './geo.ts';

/** place = inside one of your tagged places (its category decides the bucket). */
export type Label = 'place' | 'driving' | 'walking' | 'elsewhere' | 'unknown' | 'sleep';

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
  driving_m: number;
  walking_m: number;
}

const GAP_MS = 15 * 60_000;
const STILL_RADIUS_M = 300;
const MAX_EXTEND_MS = 18 * 3_600_000;
const DRIVE_MPS = 7; // ~25 km/h
const FOOT_MPS = 0.9; // ~3 km/h
const MIN_DUR: Record<Label, number> = {
  driving: 2 * 60_000,
  walking: 2 * 60_000,
  elsewhere: 6 * 60_000,
  place: 4 * 60_000,
  sleep: 1,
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
  return pl ? { label: 'place', placeId: pl.id } : { label: 'elsewhere', placeId: null };
}

function pointLabel(p: GpsPoint, v: number | null, places: PlaceDef[]): { label: Label; placeId: number | null } {
  const m = (p.motion || []).map((x) => x.toLowerCase());
  const driveSignal = m.includes('driving') || m.includes('automotive');
  const footSignal = m.includes('walking') || m.includes('running') || m.includes('cycling') || m.includes('on_foot');
  const still = m.includes('stationary');
  const pl = placeFor(p.lat, p.lon, places);

  const driving = (v !== null && v >= DRIVE_MPS) || (driveSignal && (v === null || v >= 1.5) && !(still && v !== null && v < 1));
  if (driving && !(pl && v !== null && v < 4)) return { label: 'driving', placeId: null };

  // Inside a tagged place: walking around still counts as being there.
  if (pl) return { label: 'place', placeId: pl.id };

  const walking = footSignal || (!still && v !== null && v >= FOOT_MPS && v < DRIVE_MPS);
  if (walking) return { label: 'walking', placeId: null };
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

const isMoving = (l: Label) => l === 'driving' || l === 'walking';

function mergeAdjacent(ivs: Iv[]): Iv[] {
  const out: Iv[] = [];
  for (const iv of ivs) {
    const last = out[out.length - 1];
    if (last && last.label === iv.label && last.placeId === iv.placeId && last.e === iv.s) {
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
    const merged: Iv = {
      s: Math.min(target.s, iv.s), e: Math.max(target.e, iv.e), label: target.label, placeId: target.placeId,
      dist: target.dist + (isMoving(target.label) ? iv.dist : 0), pts: target === prev ? [...prev.pts, ...iv.pts] : [...iv.pts, ...next!.pts],
    };
    list.splice(target === prev ? idx - 1 : idx, 2, merged);
    list = mergeAdjacent(list);
  }
  return list;
}

const SPLIT_M = 250;          // points this far from the current cluster start a new stop
const MIN_STOP_MS = 8 * 60_000;

/**
 * An untagged stop can hide two nearby places (a short walk or drive between them gets smoothed away),
 * which would put its pin halfway between them. Split it wherever the points move to a new cluster
 * and stay there for a while.
 */
function splitStop(iv: Iv): Iv[] {
  if (iv.label !== 'elsewhere' || iv.pts.length < 4) return [iv];
  const groups: { s: number; pts: P[]; lat: number; lon: number }[] = [];
  for (const p of iv.pts) {
    const g = groups[groups.length - 1];
    if (g && haversine(g.lat, g.lon, p.lat, p.lon) < SPLIT_M) {
      g.pts.push(p);
      g.lat += (p.lat - g.lat) / g.pts.length;
      g.lon += (p.lon - g.lon) / g.pts.length;
    } else groups.push({ s: g ? p.t : iv.s, pts: [p], lat: p.lat, lon: p.lon });
  }
  if (groups.length < 2) return [iv];
  // fold brief clusters (GPS jumps, walking between) into the neighbour before them
  const kept: typeof groups = [];
  groups.forEach((g, i) => {
    const end = groups[i + 1]?.s ?? iv.e;
    if (end - g.s >= MIN_STOP_MS || !kept.length) kept.push({ ...g, pts: [...g.pts] });
    else kept[kept.length - 1].pts.push(...g.pts);
  });
  // a leading brief cluster: fold it forward
  if (kept.length > 1 && (kept[1].s - kept[0].s) < MIN_STOP_MS) { kept[1] = { ...kept[1], s: kept[0].s, pts: [...kept[0].pts, ...kept[1].pts] }; kept.shift(); }
  // neighbours that came back to the same spot are one stop
  const out: typeof kept = [];
  for (const g of kept) {
    const last = out[out.length - 1];
    if (last && haversine(last.lat, last.lon, g.lat, g.lon) < SPLIT_M) last.pts.push(...g.pts);
    else out.push(g);
  }
  if (out.length < 2) return [iv];
  return out.map((g, i) => ({ ...iv, s: i === 0 ? iv.s : g.s, e: out[i + 1]?.s ?? iv.e, pts: g.pts, dist: 0 }));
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
      const s = a.t;
      if (s >= winEnd) break;
      const stationary = !isMoving(a.label);
      const st = stationary ? { label: a.label, placeId: a.placeId } : stationaryLabel(a.lat, a.lon, places);
      const holdUntil = Math.min(winEnd, s + (stationary ? MAX_EXTEND_MS : GAP_MS));
      ivs.push({ s, e: holdUntil, label: st.label, placeId: st.placeId, dist: 0, pts: [a] });
      if (holdUntil < winEnd) ivs.push({ s: holdUntil, e: winEnd, label: 'unknown', placeId: null, dist: 0, pts: [] });
      break;
    }
    const dt = b.t - a.t;
    const d = haversine(a.lat, a.lon, b.lat, b.lon);
    if (dt <= GAP_MS) {
      ivs.push({ s: a.t, e: b.t, label: a.label, placeId: a.placeId, dist: isMoving(a.label) ? d : 0, pts: [a] });
    } else if (d < STILL_RADIUS_M) {
      const st = stationaryLabel(b.lat, b.lon, places);
      const label = isMoving(a.label) ? st.label : a.label;
      const placeId = isMoving(a.label) ? st.placeId : a.placeId;
      ivs.push({ s: a.t, e: b.t, label, placeId, dist: 0, pts: [a] });
    } else {
      const avg = d / (dt / 1000);
      const label: Label = avg >= DRIVE_MPS && dt <= 3 * 3_600_000 ? 'driving' : 'unknown';
      ivs.push({ s: a.t, e: b.t, label, placeId: null, dist: label === 'driving' ? d : 0, pts: [a] });
    }
  }

  const clipped = ivs
    .map((iv) => ({ ...iv, s: Math.max(iv.s, winStart), e: Math.min(iv.e, winEnd) }))
    .filter((iv) => iv.e > iv.s);

  const smoothed = smooth(clipped).flatMap(splitStop);

  const placeById = new Map(places.map((p) => [p.id, p]));
  const segments: Segment[] = smoothed.map((iv) => {
    const inWin = iv.pts.filter((p) => p.t >= winStart - GAP_MS && p.t <= winEnd);
    const stationary = iv.label === 'place' || iv.label === 'elsewhere';
    let lat: number | null = null;
    let lon: number | null = null;
    if (stationary && inWin.length) {
      const la = inWin.map((p) => p.lat).sort((x, y) => x - y);
      const lo = inWin.map((p) => p.lon).sort((x, y) => x - y);
      lat = la[Math.floor(la.length / 2)];
      lon = lo[Math.floor(lo.length / 2)];
    }
    const pl = iv.placeId != null ? placeById.get(iv.placeId) : undefined;
    return {
      label: iv.label, start: iv.s, end: iv.e, placeId: iv.placeId, placeName: pl ? pl.name : null,
      lat: pl ? pl.lat : lat, lon: pl ? pl.lon : lon, distance_m: Math.round(iv.dist),
      coords: inWin.map((p) => [p.lon, p.lat] as [number, number]),
    };
  });

  return { segments, ...distances(segments) };
}

function distances(segments: Segment[]) {
  let driving_m = 0, walking_m = 0;
  for (const s of segments) {
    if (s.label === 'driving') driving_m += s.distance_m;
    if (s.label === 'walking') walking_m += s.distance_m;
  }
  return { driving_m: Math.round(driving_m), walking_m: Math.round(walking_m) };
}

export interface SleepSpan { start: number; end: number; nap?: boolean }

/**
 * Replaces whatever the GPS said during WHOOP sleeps with "sleep".
 * Where you slept (the place under the sleep) is kept as placeId for context.
 */
export function overlaySleep(c: Classified, sleeps: SleepSpan[], winStart: number, winEnd: number): Classified {
  const sorted = sleeps
    .map((s) => ({ start: Math.max(s.start, winStart), end: Math.min(s.end, winEnd) }))
    .filter((s) => s.end - s.start >= 5 * 60_000)
    .sort((a, b) => a.start - b.start);
  // merge overlapping sleeps (e.g. a nap recorded inside a main sleep) so time is never counted twice
  const spans: { start: number; end: number }[] = [];
  for (const s of sorted) {
    const last = spans[spans.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else spans.push({ ...s });
  }
  if (!spans.length) return c;

  const out: Segment[] = [];
  for (const seg of c.segments) {
    let pieces: { s: number; e: number }[] = [{ s: seg.start, e: seg.end }];
    for (const sp of spans) {
      const next: { s: number; e: number }[] = [];
      for (const p of pieces) {
        if (sp.end <= p.s || sp.start >= p.e) { next.push(p); continue; }
        if (sp.start > p.s) next.push({ s: p.s, e: sp.start });
        if (sp.end < p.e) next.push({ s: sp.end, e: p.e });
      }
      pieces = next;
    }
    const total = seg.end - seg.start || 1;
    let first = true;
    for (const p of pieces) {
      if (p.e - p.s <= 0) continue;
      const f = (p.e - p.s) / total;
      out.push({ ...seg, start: p.s, end: p.e, distance_m: Math.round(seg.distance_m * f), coords: first ? seg.coords : [] });
      first = false;
    }
  }
  for (const sp of spans) {
    // the stationary segment you were in when you fell asleep, for "slept at"
    const under = c.segments.filter((s) => s.start < sp.end && s.end > sp.start && (s.label === 'place' || s.label === 'elsewhere'))
      .sort((a, b) => (Math.min(b.end, sp.end) - Math.max(b.start, sp.start)) - (Math.min(a.end, sp.end) - Math.max(a.start, sp.start)))[0];
    out.push({
      label: 'sleep', start: sp.start, end: sp.end, placeId: under?.placeId ?? null, placeName: under?.placeName ?? null,
      lat: under?.lat ?? null, lon: under?.lon ?? null, distance_m: 0, coords: [],
    });
  }
  out.sort((a, b) => a.start - b.start);
  // merge neighbours that ended up identical
  const merged: Segment[] = [];
  for (const s of out) {
    const last = merged[merged.length - 1];
    if (last && last.label === s.label && last.placeId === s.placeId && last.end === s.start && s.label !== 'sleep') {
      last.end = s.end; last.distance_m += s.distance_m; last.coords = [...last.coords, ...s.coords];
    } else merged.push({ ...s });
  }
  return { segments: merged, ...distances(merged) };
}
