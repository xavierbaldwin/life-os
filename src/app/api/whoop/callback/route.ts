import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { exchangeCode, syncWhoop } from '@/lib/whoop';
import { env } from '@/lib/env';
import { setKV } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const jar = await cookies();
  const expected = jar.get('whoop_state')?.value;
  const back = (q: string) => NextResponse.redirect(new URL(`/settings?${q}`, env.appUrl));
  if (url.searchParams.get('error')) return back(`whoop=denied`);
  if (!code || !state || state !== expected) return back('whoop=state_mismatch');
  try {
    await exchangeCode(code);
  } catch (e) {
    console.error(e);
    return back('whoop=token_error');
  }
  // 90-day backfill runs in the background; the server stays up so this completes.
  syncWhoop(90).then((r) => setKV('whoop_backfilled', r.at)).catch((e) => console.error('whoop backfill failed', e));
  const res = back('whoop=connected');
  res.cookies.delete('whoop_state');
  return res;
}
