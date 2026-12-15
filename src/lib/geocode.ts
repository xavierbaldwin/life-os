// Reverse geocoding for unnamed stops, via OpenStreetMap Nominatim (free; max 1 req/sec).
import { q, one } from './db';

const g = globalThis as unknown as { __lastGeocode?: number };

function key(lat: number, lon: number) {
  return `${lat.toFixed(4)},${lon.toFixed(4)}`;
}

export async function cachedName(lat: number, lon: number): Promise<string | null> {
  const r = await one<{ name: string }>('select name from geocode_cache where key = $1', [key(lat, lon)]);
  return r?.name ?? null;
}

async function lookup(lat: number, lon: number): Promise<string | null> {
  const wait = (g.__lastGeocode ?? 0) + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  g.__lastGeocode = Date.now();
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat}&lon=${lon}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'life-os personal tracker (self-hosted)', 'Accept-Language': 'en' } });
  if (!res.ok) return null;
  const j = (await res.json()) as { name?: string; address?: Record<string, string> };
  const a = j.address || {};
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  const area = a.neighbourhood || a.suburb || a.city || a.town || a.village || '';
  const name = j.name || a.amenity || a.shop || a.building || street || area;
  if (!name) return null;
  return area && name !== area ? `${name}, ${area}` : name;
}

/** Names as many coordinates as allowed this call; the rest resolve on a later load. */
export async function nameStops(coords: { lat: number; lon: number }[], budget = 6): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let used = 0;
  for (const c of coords) {
    const k = key(c.lat, c.lon);
    if (out.has(k)) continue;
    const hit = await cachedName(c.lat, c.lon);
    if (hit) { out.set(k, hit); continue; }
    if (used >= budget) continue;
    used++;
    try {
      const name = await lookup(c.lat, c.lon);
      if (name) {
        out.set(k, name);
        await q('insert into geocode_cache (key, name) values ($1, $2) on conflict (key) do nothing', [k, name]);
      }
    } catch { /* network hiccup: try again next load */ }
  }
  return out;
}

export { key as geocodeKey };
