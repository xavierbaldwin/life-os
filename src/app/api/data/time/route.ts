import { getTimeRange } from '@/lib/timeuse';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(req: Request) {
  const days = Number(new URL(req.url).searchParams.get('days')) || 7;
  return Response.json(await getTimeRange(days), { headers: { 'Cache-Control': 'no-store' } });
}
