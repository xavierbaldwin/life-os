import { q } from './db';
import { env } from './env';

/** Drops cached day computations that overlap [start, end] (plus the day after, which seeds from it). */
export async function invalidateDays(start: Date, end: Date): Promise<void> {
  await q(
    `delete from day_cache where day between ($1::timestamptz at time zone $3)::date and ($2::timestamptz at time zone $3)::date + 1`,
    [start.toISOString(), end.toISOString(), env.tz],
  );
}

export async function invalidateAll(): Promise<void> {
  await q('delete from day_cache');
}
