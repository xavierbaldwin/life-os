// Parses and stores Overland batches. Format: { locations: GeoJSON Feature<Point>[] }.
import { q, setKV } from './db';
import { invalidateDays } from './cache';

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function ingestOverland(body: any): Promise<number> {
  const feats: any[] = Array.isArray(body?.locations) ? body.locations : [];
  const t: number[] = [], lat: number[] = [], lon: number[] = [], acc: (number | null)[] = [], spd: (number | null)[] = [],
    alt: (number | null)[] = [], mot: string[] = [], bat: (number | null)[] = [];
  for (const f of feats) {
    const c = f?.geometry?.coordinates;
    const p = f?.properties || {};
    const ts = Date.parse(p.timestamp);
    if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(ts)) continue;
    t.push(ts); lon.push(Number(c[0])); lat.push(Number(c[1]));
    acc.push(p.horizontal_accuracy ?? null);
    spd.push(typeof p.speed === 'number' && p.speed >= 0 ? p.speed : null);
    alt.push(p.altitude ?? null);
    mot.push(Array.isArray(p.motion) ? p.motion.join(',') : '');
    bat.push(typeof p.battery_level === 'number' ? p.battery_level : null);
  }
  if (!t.length) return 0;
  const r = await q<{ n: string }>(
    `with ins as (
       insert into location_point (ts, lat, lon, accuracy_m, speed_mps, altitude_m, motion, battery, source)
       select to_timestamp(t / 1000.0), lat, lon, acc, spd, alt,
              case when m = '' then '{}'::text[] else string_to_array(m, ',') end, bat, 'overland'
         from unnest($1::float8[], $2::float8[], $3::float8[], $4::real[], $5::real[], $6::real[], $7::text[], $8::real[])
              as u(t, lat, lon, acc, spd, alt, m, bat)
       on conflict (source, ts) do nothing returning 1)
     select count(*)::text n from ins`,
    [t, lat, lon, acc, spd, alt, mot, bat],
  );
  const n = Number(r[0]?.n || 0);
  const minT = Math.min(...t), maxT = Math.max(...t);
  await invalidateDays(new Date(minT), new Date(maxT));
  // keep the app's own settings/state from the newest point, for troubleshooting gaps
  const lastProps = { ...(feats[feats.length - 1]?.properties || {}) };
  for (const k of ['timestamp', 'altitude', 'speed', 'horizontal_accuracy', 'vertical_accuracy', 'course', 'course_accuracy', 'speed_accuracy']) delete lastProps[k];
  await setKV('overland_last', { at: new Date().toISOString(), points: n, latest: new Date(maxT).toISOString(), battery: bat[bat.length - 1], batch: feats.length, props: lastProps });
  return n;
}
