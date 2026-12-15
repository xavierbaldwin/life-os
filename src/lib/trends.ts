import { q } from './db';
import { env } from './env';
import { addDays, localDate } from './time';
import { getActivity } from './day';
import type { Label } from './classify';

export interface TrendDay {
  date: string;
  recovery: number | null;
  hrv_ms: number | null;
  resting_hr: number | null;
  sleep_h: number | null;
  sleep_perf: number | null;
  strain: number | null;
  calories: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  meals: number;
  activity: Record<Label, number> | null; // minutes
  driving_km: number | null;
  walking_km: number | null;
}

export async function getTrends(days: number, endDate = localDate()): Promise<TrendDay[]> {
  const n = Math.max(1, Math.min(366, Math.round(days)));
  const startDate = addDays(endDate, -(n - 1));
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const rows = await q<any>(
    `with d as (select generate_series($1::date, $2::date, interval '1 day')::date as day),
     b as (select day, (day::timestamp at time zone $3) s, ((day + 1)::timestamp at time zone $3) e from d)
     select to_char(b.day, 'YYYY-MM-DD') as date,
            sl.in_bed_ms, sl.awake_ms, sl.performance_pct,
            r.recovery_score, r.hrv_ms, r.resting_hr,
            c.strain,
            f.calories, f.protein, f.carbs, f.fat, coalesce(f.n, 0) as n
       from b
       left join lateral (select * from whoop_sleep where nap = false and end_at >= b.s and end_at < b.e order by end_at desc limit 1) sl on true
       left join whoop_recovery r on r.cycle_id = sl.cycle_id
       left join whoop_cycle c on c.id = sl.cycle_id
       left join lateral (select sum(calories) calories, sum(protein_g) protein, sum(carbs_g) carbs, sum(fat_g) fat, count(*) n
                            from food_entry where eaten_at >= b.s and eaten_at < b.e) f on true
      order by b.day`,
    [startDate, endDate, env.tz],
  );

  const pointDays = new Set(
    (await q<{ d: string }>(
      `select distinct to_char((ts at time zone $3)::date, 'YYYY-MM-DD') d from location_point
        where ts >= ($1::date::timestamp at time zone $3) and ts < (($2::date + 1)::timestamp at time zone $3)`,
      [startDate, endDate, env.tz],
    )).map((r) => r.d),
  );

  const out: TrendDay[] = [];
  for (const r of rows) {
    let activity: TrendDay['activity'] = null;
    let driving_km: number | null = null;
    let walking_km: number | null = null;
    if (pointDays.has(r.date)) {
      const a = await getActivity(r.date, { geocodeBudget: 0 });
      activity = a.totals;
      driving_km = Math.round(a.driving_m / 100) / 10;
      walking_km = Math.round(a.walking_m / 100) / 10;
    }
    const round1 = (v: any) => (v == null ? null : Math.round(Number(v) * 10) / 10);
    out.push({
      date: r.date,
      recovery: r.recovery_score,
      hrv_ms: round1(r.hrv_ms),
      resting_hr: r.resting_hr,
      sleep_h: r.in_bed_ms != null ? Math.round((Number(r.in_bed_ms) - Number(r.awake_ms || 0)) / 36_000) / 100 : null,
      sleep_perf: r.performance_pct,
      strain: round1(r.strain),
      calories: r.n > 0 ? Math.round(Number(r.calories) || 0) : null,
      protein_g: r.n > 0 ? Math.round(Number(r.protein) || 0) : null,
      carbs_g: r.n > 0 ? Math.round(Number(r.carbs) || 0) : null,
      fat_g: r.n > 0 ? Math.round(Number(r.fat) || 0) : null,
      meals: Number(r.n),
      activity,
      driving_km,
      walking_km,
    });
  }
  return out;
}
