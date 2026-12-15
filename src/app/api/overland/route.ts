import { ingestOverland } from '@/lib/overland';
import { safeEqual } from '@/lib/auth';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

// Overland sends the token as "Authorization: Bearer <token>"; ?token= also works.
export async function POST(req: Request) {
  const url = new URL(req.url);
  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const token = bearer || url.searchParams.get('token') || '';
  if (!safeEqual(token, env.ingestToken)) return Response.json({ error: 'unauthorized' }, { status: 401 });
  let body: unknown;
  try { body = await req.json(); } catch { return Response.json({ error: 'bad json' }, { status: 400 }); }
  try {
    const n = await ingestOverland(body);
    return Response.json({ result: 'ok', saved: n });
  } catch (e) {
    console.error('overland ingest failed', e);
    // non-"ok" makes Overland keep the batch and retry later
    return Response.json({ error: 'storage failed' }, { status: 500 });
  }
}
