import { Pool, type QueryResultRow } from 'pg';
import { env } from './env';
import { SCHEMA_SQL } from './schema';

// One pool per server process (survives Next dev hot reloads).
const g = globalThis as unknown as { __lifeosPool?: Pool; __lifeosReady?: Promise<void> };

function pool(): Pool {
  if (!g.__lifeosPool) {
    const url = env.databaseUrl;
    const isLocal = /localhost|127\.0\.0\.1|\.railway\.internal/.test(url);
    g.__lifeosPool = new Pool({
      connectionString: url,
      max: 8,
      ssl: isLocal || /sslmode=disable/.test(url) ? undefined : { rejectUnauthorized: false },
    });
  }
  return g.__lifeosPool;
}

/** Creates tables on first use. Idempotent. */
export function ready(): Promise<void> {
  if (!g.__lifeosReady) {
    g.__lifeosReady = pool().query(SCHEMA_SQL).then(() => undefined).catch((e) => {
      g.__lifeosReady = undefined;
      throw e;
    });
  }
  return g.__lifeosReady;
}

export async function q<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  await ready();
  const res = await pool().query<T>(text, params as unknown[]);
  return res.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

// ---- small key/value store for app state (last sync times etc.) ----
export async function getKV<T = unknown>(key: string): Promise<T | null> {
  const r = await one<{ value: T }>('select value from kv where key = $1', [key]);
  return r ? r.value : null;
}
export async function setKV(key: string, value: unknown): Promise<void> {
  await q(
    `insert into kv (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}
