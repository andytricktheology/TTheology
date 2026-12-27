import type { APIRoute } from 'astro';
import { clearSessionCookieHeader } from '~/lib/session';

/** POST /api/admin/logout */
export const POST: APIRoute = async () => {
  const res = new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  res.headers.set('Set-Cookie', clearSessionCookieHeader());
  return res;
};
