import type { APIRoute } from 'astro';
import { readAll } from '~/lib/cms';
import type { KvStore } from '~/lib/cms';

/**
 * GET /api/cms — full CMS snapshot (all post types, overlay-merged).
 * The dashboard hydrates from this and every public page renders through
 * the same merged data in KV mode.
 */
export const GET: APIRoute = async (context) => {
  const kvs = (context.cfContext?.env?.CMS_KV ?? undefined) as KvStore | undefined;
  const data = await readAll(kvs);
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
};
