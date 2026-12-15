import { importTimeline } from '@/lib/timeline-import';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') return Response.json({ error: 'file required' }, { status: 400 });
  const since = String(form.get('since') || '');
  const sinceMs = /^\d{4}-\d{2}-\d{2}$/.test(since) ? Date.parse(`${since}T00:00:00-05:00`) : null;
  let data: unknown;
  try { data = JSON.parse(await file.text()); } catch { return Response.json({ error: 'Not a JSON file' }, { status: 400 }); }
  try {
    return Response.json(await importTimeline(data, sinceMs));
  } catch (e) {
    console.error(e);
    return Response.json({ error: String((e as Error).message || e) }, { status: 500 });
  }
}
