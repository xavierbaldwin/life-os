// Imports a Google Maps Timeline export (iOS location-history.json, Android Timeline.json, or old Takeout Records.json).
import { q } from './db';
import { parseLatLng } from './geo';
import { invalidateAll } from './cache';

interface Row { t: number; lat: number; lon: number; acc: number | null; speed: number | null; motion: string[] }
interface Hint { kind: 'home' | 'work'; lat: number; lon: number }

/* eslint-disable @typescript-eslint/no-explicit-any */
function motionFor(type: unknown): string[] {
  const s = String(type || '').toLowerCase();
  if (/vehicle|driving|car|bus|taxi|motor|train|tram|subway|ferry|flying/.test(s)) return ['driving'];
  if (/walk|run|hik|foot/.test(s)) return ['walking'];
  if (/cycl|bik/.test(s)) return ['cycling'];
  return [];
}

function semantic(t: unknown): 'home' | 'work' | null {
  const s = String(t || '').toLowerCase();
  if (s.includes('home')) return 'home';
  if (s.includes('work')) return 'work';
  return null;
}

function visitPoints(startMs: number, endMs: number, lat: number, lon: number, out: Row[]) {
  // one point every 30 min through the visit so it renders as a stay
  for (let t = startMs; t < endMs; t += 30 * 60_000) out.push({ t, lat, lon, acc: 50, speed: 0, motion: ['stationary'] });
  out.push({ t: endMs, lat, lon, acc: 50, speed: 0, motion: ['stationary'] });
}

export function parseTimeline(data: any): { rows: Row[]; hints: Hint[] } {
  const rows: Row[] = [];
  const hints: Hint[] = [];
  const moves: { s: number; e: number; motion: string[] }[] = [];

  // Old Takeout Records.json
  if (data && Array.isArray(data.locations)) {
    for (const l of data.locations) {
      const t = l.timestamp ? Date.parse(l.timestamp) : Number(l.timestampMs);
      if (!Number.isFinite(t) || l.latitudeE7 == null) continue;
      rows.push({ t, lat: l.latitudeE7 / 1e7, lon: l.longitudeE7 / 1e7, acc: l.accuracy ?? null, speed: l.velocity ?? null, motion: motionFor(l.activity?.[0]?.activity?.[0]?.type) });
    }
    return { rows, hints };
  }

  const segments: any[] = Array.isArray(data) ? data : Array.isArray(data?.semanticSegments) ? data.semanticSegments : [];

  for (const seg of segments) {
    const s = Date.parse(seg.startTime);
    const e = Date.parse(seg.endTime);
    if (!Number.isFinite(s)) continue;

    if (seg.visit) {
      const loc = parseLatLng(seg.visit.topCandidate?.placeLocation?.latLng ?? seg.visit.topCandidate?.placeLocation);
      if (loc && Number.isFinite(e)) {
        visitPoints(s, e, loc[0], loc[1], rows);
        const sem = semantic(seg.visit.topCandidate?.semanticType);
        if (sem) hints.push({ kind: sem, lat: loc[0], lon: loc[1] });
      }
    }
    if (seg.activity) {
      const motion = motionFor(seg.activity.topCandidate?.type);
      if (motion.length && Number.isFinite(e)) moves.push({ s, e, motion });
      const a = parseLatLng(seg.activity.start?.latLng ?? seg.activity.start);
      const b = parseLatLng(seg.activity.end?.latLng ?? seg.activity.end);
      if (a) rows.push({ t: s, lat: a[0], lon: a[1], acc: 50, speed: null, motion });
      if (b && Number.isFinite(e)) rows.push({ t: e, lat: b[0], lon: b[1], acc: 50, speed: null, motion });
    }
    if (Array.isArray(seg.timelinePath)) {
      for (const p of seg.timelinePath) {
        const ll = parseLatLng(p.point);
        if (!ll) continue;
        const t = p.time ? Date.parse(p.time) : s + Number(p.durationMinutesOffsetFromStartTime || 0) * 60_000;
        if (Number.isFinite(t)) rows.push({ t, lat: ll[0], lon: ll[1], acc: 50, speed: null, motion: [] });
      }
    }
  }

  // Android rawSignals carry real GPS fixes (handled below), then path points inherit the activity they fall in
  if (Array.isArray(data?.rawSignals)) {
    for (const r of data.rawSignals) {
      const pos = r.position;
      if (!pos) continue;
      const ll = parseLatLng(pos.LatLng ?? pos.latLng);
      const t = Date.parse(pos.timestamp);
      if (ll && Number.isFinite(t)) rows.push({ t, lat: ll[0], lon: ll[1], acc: pos.accuracyMeters ?? null, speed: pos.speedMetersPerSecond ?? null, motion: [] });
    }
  }
  for (const r of rows) {
    if (r.motion.length) continue;
    const m = moves.find((x) => r.t >= x.s && r.t <= x.e);
    if (m) r.motion = m.motion;
  }
  return { rows, hints };
}

/** Most common home/work location among hints (clustered to ~100 m). */
function pickHint(hints: Hint[], kind: 'home' | 'work'): Hint | null {
  const counts = new Map<string, { h: Hint; n: number }>();
  for (const h of hints.filter((x) => x.kind === kind)) {
    const k = `${h.lat.toFixed(3)},${h.lon.toFixed(3)}`;
    const c = counts.get(k);
    if (c) c.n++; else counts.set(k, { h, n: 1 });
  }
  let best: { h: Hint; n: number } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best?.h ?? null;
}

export async function importTimeline(data: unknown, sinceMs?: number | null): Promise<{ inserted: number; parsed: number; skipped: number; from: string | null; to: string | null; placesCreated: string[] }> {
  const parsedAll = parseTimeline(data);
  const { getTrackingStart } = await import('./tracking');
  const cutoff = Math.max(sinceMs ?? 0, (await getTrackingStart()) ?? 0);
  const keep = (t: number) => !cutoff || t >= cutoff;
  const rows = parsedAll.rows.filter((r) => keep(r.t));
  const skipped = parsedAll.rows.length - rows.length;
  const hints = parsedAll.hints;
  rows.sort((a, b) => a.t - b.t);
  let inserted = 0;
  const BATCH = 2000;
  for (let i = 0; i < rows.length; i += BATCH) {
    const b = rows.slice(i, i + BATCH);
    const r = await q<{ n: string }>(
      `with ins as (
         insert into location_point (ts, lat, lon, accuracy_m, speed_mps, motion, source)
         select to_timestamp(t / 1000.0), lat, lon, acc, speed,
                case when m is null or m = '' then '{}'::text[] else string_to_array(m, ',') end, 'google'
           from unnest($1::float8[], $2::float8[], $3::float8[], $4::real[], $5::real[], $6::text[]) as u(t, lat, lon, acc, speed, m)
         on conflict (source, ts) do nothing returning 1)
       select count(*)::text as n from ins`,
      [b.map((x) => x.t), b.map((x) => x.lat), b.map((x) => x.lon), b.map((x) => x.acc), b.map((x) => x.speed), b.map((x) => x.motion.join(','))],
    );
    inserted += Number(r[0]?.n || 0);
  }

  const placesCreated: string[] = [];
  const existing = await q<{ kind: string }>(`select c.key as kind from place p join category c on c.id = p.category_id`);
  for (const kind of ['home', 'work'] as const) {
    if (existing.some((p) => p.kind === kind)) continue;
    const h = pickHint(hints, kind);
    if (h) {
      await q(`insert into place (name, kind, lat, lon, radius_m, category_id) values ($1, $2, $3, $4, $5, (select id from category where key = $2))`, [kind === 'home' ? 'Home' : 'Work', kind, h.lat, h.lon, kind === 'home' ? 100 : 200]);
      placesCreated.push(kind);
    }
  }
  await invalidateAll();
  return {
    inserted,
    parsed: rows.length,
    skipped,
    from: rows.length ? new Date(rows[0].t).toISOString() : null,
    to: rows.length ? new Date(rows[rows.length - 1].t).toISOString() : null,
    placesCreated,
  };
}
