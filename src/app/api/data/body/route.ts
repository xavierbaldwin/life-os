import { getBodyPeriod } from '@/lib/timeuse';
import { isDateStr, type Period } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const PERIODS: Period[] = ['week', 'month', 'year', 'all'];

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const p = sp.get('period') as Period | null;
  const anchor = sp.get('anchor');
  return Response.json(await getBodyPeriod(p && PERIODS.includes(p) ? p : 'month', isDateStr(anchor) ? anchor : undefined), { headers: { 'Cache-Control': 'no-store' } });
}
