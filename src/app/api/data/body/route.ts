import { getBody } from '@/lib/timeuse';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const days = Number(new URL(req.url).searchParams.get('days')) || 30;
  return Response.json(await getBody(days), { headers: { 'Cache-Control': 'no-store' } });
}
