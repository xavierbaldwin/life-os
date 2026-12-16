import { applyTrackingStart, getTrackingStart } from '@/lib/tracking';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ts = await getTrackingStart();
  return Response.json({ trackingStart: ts ? new Date(ts).toISOString() : null });
}

/** Body: { at: ISO string with offset }. Deletes GPS points before it. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  try {
    const removed = await applyTrackingStart(String(b.at || ''));
    return Response.json({ ok: true, removed });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
