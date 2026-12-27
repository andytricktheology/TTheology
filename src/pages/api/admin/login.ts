import type { APIRoute } from 'astro';
import { clearFailures, createSessionToken, getLock, recordFailure, sessionConfig } from '~/lib/session';
import type { KvStore } from '~/lib/cms';

/**
 * POST /api/admin/login — VeilCipher authentication.
 * Rate-limited (5 attempts / 15 min) via KV when available.
 */
export const POST: APIRoute = async (context) => {
  const kvs = (context.cfContext?.env?.CMS_KV ?? undefined) as KvStore | undefined;
  const lock = await getLock(kvs);
  if (lock.until > Date.now()) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Too many failed attempts. Locked out for 15 minutes.' }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let body: { email?: string; password?: string };
  try {
    body = await context.request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { email: adminEmail, password: adminPassword, secret } = sessionConfig();
  if (!adminEmail || !adminPassword || !secret) {
    return new Response(JSON.stringify({ ok: false, error: 'Admin not configured. Set ADMIN_EMAIL, ADMIN_PASSWORD and SESSION_SECRET in your environment.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (body.email?.trim().toLowerCase() === adminEmail.toLowerCase() && body.password === adminPassword) {
    const token = await createSessionToken(adminEmail, secret);
    await clearFailures(kvs);
    const res = new Response(JSON.stringify({ ok: true, email: adminEmail }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    res.headers.set('Set-Cookie', `tt_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`);
    return res;
  }

  const next = await recordFailure(kvs);
  const remaining = Math.max(0, 5 - next.count);
  return new Response(
    JSON.stringify({
      ok: false,
      error:
        next.until > Date.now()
          ? 'Account locked for 15 minutes after too many failed attempts.'
          : `Invalid credentials. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
    }),
    { status: 401, headers: { 'Content-Type': 'application/json' } }
  );
};
