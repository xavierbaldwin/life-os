import { getPeriod, getLastDays } from '@/lib/timeuse';
import { isDateStr } from '@/lib/time';
import type { Period } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const PERIODS: Period[] = ['week', 'month', 'year', 'all'];

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const period = sp.get('period') as Period | null;
  const anchor = sp.get('anchor');
  const data = period && PERIODS.includes(period)
    ? await getPeriod(period, isDateStr(anchor) ? anchor : undefined)
    : await getLastDays(Number(sp.get('days')) || 30);
  return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
