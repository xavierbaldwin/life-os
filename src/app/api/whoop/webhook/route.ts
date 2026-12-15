import { verifyWebhook, syncWhoop, deleteFromWebhook } from '@/lib/whoop';

export const dynamic = 'force-dynamic';

const g = globalThis as unknown as { __whoopDebounce?: ReturnType<typeof setTimeout> };

export async function POST(req: Request) {
  const raw = await req.text();
  const ok = verifyWebhook(raw, req.headers.get('x-whoop-signature'), req.headers.get('x-whoop-signature-timestamp'));
  if (!ok) return new Response('bad signature', { status: 401 });
  let evt: { type?: string; id?: string | number } = {};
  try { evt = JSON.parse(raw); } catch { return new Response('bad json', { status: 400 }); }
  const type = String(evt.type || '');
  if (type.endsWith('.deleted') && evt.id != null) await deleteFromWebhook(type, String(evt.id)).catch(console.error);
  // Webhooks carry only ids; WHOOP often sends several at once, so debounce one small sync.
  if (g.__whoopDebounce) clearTimeout(g.__whoopDebounce);
  g.__whoopDebounce = setTimeout(() => { syncWhoop(2).catch((e) => console.error('whoop sync failed', e)); }, 20_000);
  return new Response(null, { status: 204 });
}
