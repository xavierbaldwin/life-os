import { importTimeline } from '@/lib/timeline-import';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') return Response.json({ error: 'file required' }, { status: 400 });
  let data: unknown;
  try { data = JSON.parse(await file.text()); } catch { return Response.json({ error: 'Not a JSON file' }, { status: 400 }); }
  try {
    return Response.json(await importTimeline(data));
  } catch (e) {
    console.error(e);
    return Response.json({ error: String((e as Error).message || e) }, { status: 500 });
  }
}
