import type { APIRoute } from 'astro';
import { parseCookie, sessionConfig, verifySessionToken } from '~/lib/session';

/** GET /api/admin/session — validate the current VeilCipher session. */
export const GET: APIRoute = async (context) => {
  const { secret } = sessionConfig();
  const cookie = context.request.headers.get('Cookie');
  const token = parseCookie(cookie ?? undefined, 'tt_session');
  const session = await verifySessionToken(token, secret);
  if (!session) {
    return new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(
    JSON.stringify({ authenticated: true, email: session.email, exp: session.exp }),
    { headers: { 'Content-Type': 'application/json' } }
  );
};
