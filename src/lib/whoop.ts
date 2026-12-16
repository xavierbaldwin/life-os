// WHOOP v2 API: OAuth, token refresh, incremental sync into Postgres.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './env';
import { q, one, setKV } from './db';
import { invalidateDays } from './cache';

const AUTH_URL = 'https://api.prod.whoop.com/oauth/oauth2/auth';
const TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token';
const API = 'https://api.prod.whoop.com/developer';
export const WHOOP_SCOPES = ['offline', 'read:recovery', 'read:cycles', 'read:sleep', 'read:workout', 'read:profile', 'read:body_measurement'];

export const redirectUri = () => `${env.appUrl}/api/whoop/callback`;

export function authorizeUrl(state: string): string {
  const p = new URLSearchParams({
    client_id: env.whoopClientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: WHOOP_SCOPES.join(' '),
    state,
  });
  return `${AUTH_URL}?${p}`;
}

interface TokenResponse { access_token: string; refresh_token: string; expires_in: number }

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const id = env.whoopClientId.trim();
  const secret = env.whoopClientSecret.trim();
  // client_secret_post first; some WHOOP apps only accept HTTP Basic, so fall back to that.
  let res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...body }),
  });
  if (res.status === 401) {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
      body: new URLSearchParams({ client_id: id, ...body }),
    });
  }
  if (!res.ok) throw new Error(`WHOOP token error ${res.status}: ${await res.text()}`);
  return res.json() as Promise<TokenResponse>;
}

async function saveTokens(t: TokenResponse, userId?: number) {
  await q(
    `insert into whoop_token (id, access_token, refresh_token, expires_at, whoop_user_id, updated_at)
     values (1, $1, $2, now() + ($3 || ' seconds')::interval, $4, now())
     on conflict (id) do update set access_token = excluded.access_token, refresh_token = excluded.refresh_token,
       expires_at = excluded.expires_at, whoop_user_id = coalesce(excluded.whoop_user_id, whoop_token.whoop_user_id), updated_at = now()`,
    [t.access_token, t.refresh_token, String(t.expires_in ?? 3600), userId ?? null],
  );
}

export async function exchangeCode(code: string): Promise<void> {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  await saveTokens(t);
  try {
    const profile = await api<{ user_id: number }>('/v2/user/profile/basic');
    await q('update whoop_token set whoop_user_id = $1 where id = 1', [profile.user_id]);
  } catch { /* profile is optional */ }
}

// Only one refresh at a time — WHOOP invalidates the old refresh token on use.
const g = globalThis as unknown as { __whoopRefresh?: Promise<string> | null; __whoopSync?: Promise<SyncResult> | null };

async function refresh(): Promise<string> {
  if (g.__whoopRefresh) return g.__whoopRefresh;
  g.__whoopRefresh = (async () => {
    const row = await one<{ refresh_token: string }>('select refresh_token from whoop_token where id = 1');
    if (!row) throw new Error('WHOOP not connected');
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: row.refresh_token, scope: 'offline' });
    await saveTokens(t);
    return t.access_token;
  })().finally(() => { g.__whoopRefresh = null; });
  return g.__whoopRefresh;
}

async function accessToken(): Promise<string> {
  const row = await one<{ access_token: string; fresh: boolean }>(
    `select access_token, expires_at > now() + interval '5 minutes' as fresh from whoop_token where id = 1`,
  );
  if (!row) throw new Error('WHOOP not connected');
  return row.fresh ? row.access_token : refresh();
}

export async function isConnected(): Promise<boolean> {
  return !!(await one('select 1 from whoop_token where id = 1'));
}

async function api<T>(path: string, params?: Record<string, string>, attempt = 0): Promise<T> {
  const token = await accessToken();
  const url = `${API}${path}${params ? `?${new URLSearchParams(params)}` : ''}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401 && attempt === 0) { await refresh(); return api<T>(path, params, 1); }
  if (res.status === 429 && attempt < 3) {
    const wait = Number(res.headers.get('retry-after') || 5) * 1000;
    await new Promise((r) => setTimeout(r, wait));
    return api<T>(path, params, attempt + 1);
  }
  if (res.status === 404) return null as T;
  if (!res.ok) throw new Error(`WHOOP ${path} ${res.status}: ${await res.text()}`);
  return res.json() as Promise<T>;
}

async function collection<T>(path: string, start: Date, end: Date): Promise<T[]> {
  const out: T[] = [];
  let nextToken: string | undefined;
  for (let page = 0; page < 200; page++) {
    const params: Record<string, string> = { limit: '25', start: start.toISOString(), end: end.toISOString() };
    if (nextToken) params.nextToken = nextToken;
    const r = await api<{ records: T[]; next_token?: string | null }>(path, params);
    if (!r) break;
    out.push(...(r.records || []));
    if (!r.next_token) break;
    nextToken = r.next_token;
  }
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

async function upsertCycle(c: Any) {
  const s = c.score || {};
  await q(
    `insert into whoop_cycle (id, start_at, end_at, strain, kilojoule, avg_hr, max_hr, steps, score_state, raw, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     on conflict (id) do update set start_at=excluded.start_at, end_at=excluded.end_at, strain=excluded.strain,
       kilojoule=excluded.kilojoule, avg_hr=excluded.avg_hr, max_hr=excluded.max_hr, steps=excluded.steps, score_state=excluded.score_state,
       raw=excluded.raw, updated_at=now()`,
    [c.id, c.start, c.end ?? null, s.strain ?? null, s.kilojoule ?? null, s.average_heart_rate ?? null, s.max_heart_rate ?? null,
      c.step_count ?? s.step_count ?? null, c.score_state ?? null, c],
  );
}

async function upsertSleep(x: Any) {
  const s = x.score || {};
  const st = s.stage_summary || {};
  await q(
    `insert into whoop_sleep (id, cycle_id, start_at, end_at, nap, performance_pct, efficiency_pct, consistency_pct,
       respiratory_rate, in_bed_ms, awake_ms, light_ms, deep_ms, rem_ms, disturbances, score_state, raw, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,now())
     on conflict (id) do update set cycle_id=excluded.cycle_id, start_at=excluded.start_at, end_at=excluded.end_at,
       nap=excluded.nap, performance_pct=excluded.performance_pct, efficiency_pct=excluded.efficiency_pct,
       consistency_pct=excluded.consistency_pct, respiratory_rate=excluded.respiratory_rate, in_bed_ms=excluded.in_bed_ms,
       awake_ms=excluded.awake_ms, light_ms=excluded.light_ms, deep_ms=excluded.deep_ms, rem_ms=excluded.rem_ms,
       disturbances=excluded.disturbances, score_state=excluded.score_state, raw=excluded.raw, updated_at=now()`,
    [x.id, x.cycle_id ?? null, x.start, x.end, !!x.nap, s.sleep_performance_percentage ?? null, s.sleep_efficiency_percentage ?? null,
      s.sleep_consistency_percentage ?? null, s.respiratory_rate ?? null, st.total_in_bed_time_milli ?? null, st.total_awake_time_milli ?? null,
      st.total_light_sleep_time_milli ?? null, st.total_slow_wave_sleep_time_milli ?? null, st.total_rem_sleep_time_milli ?? null,
      st.disturbance_count ?? null, x.score_state ?? null, x],
  );
}

async function upsertRecovery(r: Any) {
  const s = r.score || {};
  await q(
    `insert into whoop_recovery (cycle_id, sleep_id, recovery_score, resting_hr, hrv_ms, spo2_pct, skin_temp_c, score_state, created_at, raw, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     on conflict (cycle_id) do update set sleep_id=excluded.sleep_id, recovery_score=excluded.recovery_score,
       resting_hr=excluded.resting_hr, hrv_ms=excluded.hrv_ms, spo2_pct=excluded.spo2_pct, skin_temp_c=excluded.skin_temp_c,
       score_state=excluded.score_state, raw=excluded.raw, updated_at=now()`,
    [r.cycle_id, r.sleep_id ?? null, s.recovery_score ?? null, s.resting_heart_rate ?? null, s.hrv_rmssd_milli ?? null,
      s.spo2_percentage ?? null, s.skin_temp_celsius ?? null, r.score_state ?? null, r.created_at ?? null, r],
  );
}

async function upsertWorkout(w: Any) {
  const s = w.score || {};
  await q(
    `insert into whoop_workout (id, start_at, end_at, sport_name, strain, avg_hr, max_hr, kilojoule, distance_m, score_state, raw, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
     on conflict (id) do update set start_at=excluded.start_at, end_at=excluded.end_at, sport_name=excluded.sport_name,
       strain=excluded.strain, avg_hr=excluded.avg_hr, max_hr=excluded.max_hr, kilojoule=excluded.kilojoule,
       distance_m=excluded.distance_m, score_state=excluded.score_state, raw=excluded.raw, updated_at=now()`,
    [w.id, w.start, w.end, w.sport_name ?? null, s.strain ?? null, s.average_heart_rate ?? null, s.max_heart_rate ?? null,
      s.kilojoule ?? null, s.distance_meter ?? null, w.score_state ?? null, w],
  );
}

export interface SyncResult { cycles: number; sleeps: number; recoveries: number; workouts: number; at: string }

/** Pulls the last `days` days of everything. Safe to call often; runs one at a time. */
export function syncWhoop(days = 3): Promise<SyncResult> {
  if (g.__whoopSync) return g.__whoopSync;
  g.__whoopSync = (async () => {
    const end = new Date(Date.now() + 3_600_000);
    const start = new Date(Date.now() - days * 86_400_000);
    const [cycles, sleeps, recoveries, workouts] = [
      await collection<Any>('/v2/cycle', start, end),
      await collection<Any>('/v2/activity/sleep', start, end),
      await collection<Any>('/v2/recovery', start, end),
      await collection<Any>('/v2/activity/workout', start, end),
    ];
    for (const c of cycles) await upsertCycle(c);
    for (const s of sleeps) await upsertSleep(s);
    for (const r of recoveries) await upsertRecovery(r);
    for (const w of workouts) await upsertWorkout(w);
    const result = { cycles: cycles.length, sleeps: sleeps.length, recoveries: recoveries.length, workouts: workouts.length, at: new Date().toISOString() };
    await setKV('whoop_last_sync', result);
    await invalidateDays(start, end);
    return result;
  })().finally(() => { g.__whoopSync = null; });
  return g.__whoopSync;
}

export async function deleteFromWebhook(type: string, id: string) {
  if (type === 'sleep.deleted') await q('delete from whoop_sleep where id = $1', [id]);
  if (type === 'workout.deleted') await q('delete from whoop_workout where id = $1', [id]);
  if (type === 'recovery.deleted') await q('delete from whoop_recovery where sleep_id = $1', [id]);
}

// ---- webhook signature ----

export function verifyWebhook(rawBody: string, signature: string | null, timestamp: string | null): boolean {
  if (!signature || !timestamp || !env.whoopClientSecret) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 10 * 60_000) return false;
  const expected = createHmac('sha256', env.whoopClientSecret).update(timestamp + rawBody).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
