import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { authorizeUrl } from '@/lib/whoop';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export function GET() {
  if (!env.whoopClientId || !env.whoopClientSecret) {
    return new Response('Set WHOOP_CLIENT_ID and WHOOP_CLIENT_SECRET first.', { status: 500 });
  }
  const state = randomBytes(12).toString('hex');
  const res = NextResponse.redirect(authorizeUrl(state));
  res.cookies.set('whoop_state', state, { httpOnly: true, secure: env.appUrl.startsWith('https'), sameSite: 'lax', path: '/', maxAge: 600 });
  return res;
}
