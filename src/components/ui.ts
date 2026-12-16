// Shared client-side helpers: label colours, formatting.
export interface Cat { id: number; key: string | null; name: string; color: string; sort: number; system: boolean }

export function catIndex(cats: Cat[]) {
  const byId = new Map(cats.map((c) => [c.id, c]));
  const byKey = new Map(cats.filter((c) => c.key).map((c) => [c.key!, c]));
  return {
    byId, byKey,
    get: (id: number | string) => byId.get(Number(id)) ?? { id: -1, key: null, name: 'Other', color: '#a6abb4', sort: 999, system: false },
    /** user-assignable categories for places */
    placeCats: cats.filter((c) => !c.system),
  };
}

/** Category ids ordered by total minutes, "No data" always last. */
export function orderByTotal(totals: Record<string, number>, cats: Cat[]): Cat[] {
  const ix = catIndex(cats);
  return Object.entries(totals)
    .filter(([, m]) => m > 0)
    .map(([id, m]) => ({ c: ix.get(id), m }))
    .sort((a, b) => (a.c.key === 'unknown' ? 1 : 0) - (b.c.key === 'unknown' ? 1 : 0) || b.m - a.m)
    .map((x) => x.c);
}

export function fmtClock(t: number | string | Date, tz?: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true })
    .format(new Date(t))
    .replace(/\s?([ap])\.?m\.?/i, (_, a) => a.toLowerCase() + 'm');
}

export function fmtDur(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export function fmtHours(h: number | null | undefined): string {
  if (h == null) return '–';
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export function fmtKm(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}

export function fmtNum(n: number | null | undefined, digits = 0): string {
  if (n == null || Number.isNaN(n)) return '–';
  return n.toLocaleString('en-CA', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function recoveryStatus(score: number | null | undefined) {
  if (score == null) return null;
  if (score >= 67) return { label: 'Green', color: 'var(--good)', ico: '▲' };
  if (score >= 34) return { label: 'Yellow', color: 'var(--warn)', ico: '■' };
  return { label: 'Red', color: 'var(--bad)', ico: '▼' };
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function longDate(date: string): string {
  return new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
}

export function shortDate(date: string): string {
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
}

export function todayIn(tz?: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  if (res.status === 401) { window.location.href = '/login'; throw new Error('unauthorized'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j as { error?: string }).error || `HTTP ${res.status}`);
  return j as T;
}
