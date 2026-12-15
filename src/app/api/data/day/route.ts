import { getDay } from '@/lib/day';
import { isDateStr, localDate } from '@/lib/time';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const d = new URL(req.url).searchParams.get('date');
  const date = isDateStr(d) ? d : localDate();
  return Response.json(await getDay(date), { headers: { 'Cache-Control': 'no-store' } });
}
