import { getTrends } from '@/lib/trends';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const days = Number(new URL(req.url).searchParams.get('days')) || 30;
  return Response.json(await getTrends(Math.min(366, Math.max(1, days))), { headers: { 'Cache-Control': 'no-store' } });
}
