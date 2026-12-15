import { handleMcp } from '@/lib/mcp';
import { safeEqual } from '@/lib/auth';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ secret: string }> };

async function authorised(ctx: Ctx) {
  const { secret } = await ctx.params;
  return safeEqual(secret || '', env.mcpSecret);
}

export async function POST(req: Request, ctx: Ctx) {
  if (!(await authorised(ctx))) return new Response('Not found', { status: 404 });
  let body: unknown;
  try { body = await req.json(); } catch {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
  }
  const [status, out] = await handleMcp(body);
  return out === null ? new Response(null, { status }) : Response.json(out, { status });
}

// Stateless server: no SSE stream, no sessions.
export async function GET(_req: Request, ctx: Ctx) {
  if (!(await authorised(ctx))) return new Response('Not found', { status: 404 });
  return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
}
export async function DELETE(_req: Request, ctx: Ctx) {
  if (!(await authorised(ctx))) return new Response('Not found', { status: 404 });
  return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
}
