import { syncWhoop, isConnected } from '@/lib/whoop';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!(await isConnected())) return Response.json({ error: 'WHOOP not connected' }, { status: 400 });
  const days = Number(new URL(req.url).searchParams.get('days')) || 7;
  try {
    return Response.json(await syncWhoop(Math.min(365, days)));
  } catch (e) {
    return Response.json({ error: String((e as Error).message || e) }, { status: 502 });
  }
}
