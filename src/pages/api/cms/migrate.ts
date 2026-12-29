import type { APIRoute } from 'astro';
import { kvsFromAstro, migrateLegacyKeys } from '~/lib/cms';
import { parseCookie, sessionConfig, verifySessionToken } from '~/lib/session';

/**
 * POST /api/cms/migrate — manually run the one-shot v1 -> v2 migration
 * (fold legacy per-entry keys into the single-key arrays).
 *
 * The migration also runs automatically (marker-guarded, exactly once) on
 * the first dashboard/API load after deploy; this endpoint exists so it
 * can be triggered or re-run on demand and its result inspected:
 *
 *   curl -X POST https://tricktheology.com/api/cms/migrate -H 'Cookie: ...'
 */
export const POST: APIRoute = async ({ request }) => {
  const { secret } = sessionConfig();
  let authorized = false;
  if (secret) {
    const token = parseCookie(request.headers.get('cookie') ?? undefined, 'tt_session');
    const session = await verifySessionToken(token, secret);
    authorized = Boolean(session);
  }
  if (!authorized) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  const store = kvsFromAstro();
  if (!store) {
    return new Response(JSON.stringify({ ok: false, mode: 'static', error: 'No KV binding' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  const result = await migrateLegacyKeys(store);
  return new Response(JSON.stringify({ ok: true, mode: 'kv', ...result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
};
