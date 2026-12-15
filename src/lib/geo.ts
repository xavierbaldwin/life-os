// Pure geometry helpers (no imports, safe to unit-test).

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Parses "geo:43.65,-79.38", "43.65°, -79.38°", or "43.65,-79.38". */
export function parseLatLng(s: unknown): [number, number] | null {
  if (typeof s !== 'string') return null;
  const m = s.replace(/^geo:/, '').replace(/°/g, '').split(',').map((x) => parseFloat(x.trim()));
  if (m.length < 2 || !Number.isFinite(m[0]) || !Number.isFinite(m[1])) return null;
  if (Math.abs(m[0]) > 90 || Math.abs(m[1]) > 180) return null;
  return [m[0], m[1]];
}

/** Drops points closer than minMeters to the last kept point (keeps first and last). */
export function thin<T extends { lat: number; lon: number }>(pts: T[], minMeters: number): T[] {
  if (pts.length <= 2) return pts.slice();
  const out: T[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const last = out[out.length - 1];
    if (haversine(last.lat, last.lon, pts[i].lat, pts[i].lon) >= minMeters) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Polygon ring approximating a circle, for drawing place radii on the map. */
export function circleRing(lat: number, lon: number, radiusM: number, steps = 48): [number, number][] {
  const ring: [number, number][] = [];
  const dLat = radiusM / 111320;
  const dLon = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    ring.push([lon + dLon * Math.cos(t), lat + dLat * Math.sin(t)]);
  }
  return ring;
}
