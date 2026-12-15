import { NextResponse } from 'next/server';
import { createSession, safeEqual, SESSION_COOKIE, SESSION_DAYS } from '@/lib/auth';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const form = await req.formData();
  const password = String(form.get('password') || '');
  const next = String(form.get('next') || '/');
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/';
  if (!safeEqual(password, env.appPassword)) {
    await new Promise((r) => setTimeout(r, 800));
    return NextResponse.redirect(new URL(`/login?error=1&next=${encodeURIComponent(safeNext)}`, env.appUrl), 303);
  }
  const res = NextResponse.redirect(new URL(safeNext, env.appUrl), 303);
  res.cookies.set(SESSION_COOKIE, await createSession(env.sessionSecret), {
    httpOnly: true, secure: env.appUrl.startsWith('https'), sameSite: 'lax', path: '/', maxAge: SESSION_DAYS * 86400,
  });
  return res;
}
