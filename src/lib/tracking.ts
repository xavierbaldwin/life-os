// "Tracking started" cutoff: time-use views ignore everything before it, and GPS points before it are deleted.
import { q, getKV, setKV } from './db';

let cached: { v: number | null; at: number } | null = null;

/** Epoch ms of the tracking start, or null if not set. Setting in the app wins over TRACKING_START. */
export async function getTrackingStart(): Promise<number | null> {
  if (cached && Date.now() - cached.at < 30_000) return cached.v;
  const kv = await getKV<string>('tracking_start');
  const raw = kv ?? process.env.TRACKING_START ?? null;
  const v = raw ? Date.parse(raw) : NaN;
  cached = { v: Number.isFinite(v) ? v : null, at: Date.now() };
  return cached.v;
}

/** Sets the cutoff, deletes GPS points before it, and clears cached days. Returns points deleted. */
export async function applyTrackingStart(iso: string): Promise<number> {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error('Invalid date/time');
  await setKV('tracking_start', new Date(ms).toISOString());
  cached = null;
  const r = await q<{ n: string }>('with d as (delete from location_point where ts < $1 returning 1) select count(*)::text n from d', [new Date(ms)]);
  await q('delete from day_cache');
  return Number(r[0]?.n || 0);
}

/** On boot: if TRACKING_START is set and not yet applied, apply it once. */
export async function ensureTrackingStart(): Promise<void> {
  const env = process.env.TRACKING_START;
  if (!env) return;
  const applied = await getKV<string>('tracking_start_env_applied');
  if (applied === env) return;
  if (!(await getKV<string>('tracking_start'))) {
    const n = await applyTrackingStart(env);
    console.log(`[life-os] tracking start ${env}: removed ${n} earlier GPS points`);
  }
  await setKV('tracking_start_env_applied', env);
}
