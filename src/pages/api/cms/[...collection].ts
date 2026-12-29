import type { APIRoute } from 'astro';
import {
  clearOverlay,
  kvsFromAstro,
  mergedCollection,
  parseParts,
  sanitizeId,
  toRecord,
  writeOverlayEntry,
  type CmsOverlayEntry,
  type CollectionName,
  type KvStore,
} from '~/lib/cms';
import { parseCookie, sessionConfig, verifySessionToken } from '~/lib/session';

/**
 * /api/cms/[...collection]
 *
 * Every response — success or failure — is JSON with the same envelope:
 *   { ok, mode, record?, records?, id?, error? }
 *
 * That matters: the dashboard does `await res.json()`, so a plain-text 500
 * surfaces to the user as "Save Failed, Network Unavailable". The top-level
 * try/catch below guarantees a JSON body even when KV throws.
 */

async function requireAuth(request: Request): Promise<boolean> {
  const { secret } = sessionConfig();
  if (!secret) return false;
  const token = parseCookie(request.headers.get('cookie') ?? undefined, 'tt_session');
  const session = await verifySessionToken(token, secret);
  return Boolean(session);
}

const VALID: CollectionName[] = ['posts', 'podcasts', 'books', 'merch', 'contact', 'comments', 'pages'];

function kvs(): KvStore | undefined {
  return kvsFromAstro();
}

function json(res: unknown, status = 200): Response {
  return new Response(JSON.stringify(res), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function fail(err: unknown, where: string): Response {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[cms] ${where} failed: ${message}`);
  return json({ ok: false, error: `${where} failed: ${message}` }, 500);
}

function kvQuotaError(where: string): Response {
  return json(
    {
      ok: false,
      mode: 'static',
      error:
        'KV write failed — daily quota or rate limit reached. Retry after 00:00 UTC, or check Workers Logs for the exact error.',
    },
    503
  );
}

/** GET /api/cms/:collection[/:id] — list a post type, or one record. */
export const GET: APIRoute = async ({ params }) => {
  const [col, id] = parseParts(params);
  if (!col || !VALID.includes(col)) return json({ ok: false, error: 'Unknown collection' }, 404);

  try {
    const store = kvs();
    const records = await mergedCollection(col, store);
    const mode = store ? 'kv' : 'static';

    if (id) {
      const rec = records.find((r) => r.id === id);
      return rec
        ? json({ ok: true, mode, record: rec })
        : json({ ok: false, mode, error: 'Not found' }, 404);
    }

    // `records` for new code, `[col]` for anything still reading the
    // collection-keyed shape.
    return json({ ok: true, mode, records, [col]: records });
  } catch (err) {
    return fail(err, 'GET');
  }
};

interface WriteBody {
  id?: string;
  data?: Record<string, unknown>;
  content?: string;
  action?: string;
}

/** POST /api/cms/:collection — create. POST /api/cms/:collection/_reset — clear overlay. */
export const POST: APIRoute = async ({ params, request }) => {
  const [col, action] = parseParts(params);
  if (!col || !VALID.includes(col)) return json({ error: 'Unknown collection' }, 404);

  if (!(await requireAuth(request))) return json({ error: 'Unauthorized' }, 401);

  let body: WriteBody;
  try {
    body = await request.json().catch(() => ({}));
  } catch {
    return json({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  // The dashboard calls `POST /col/_reset`; also accept `{"action":"reset"}`.
  if (action === '_reset' || body.action === 'reset') {
    const store = kvs();
    if (!store) return json({ ok: false, mode: 'static', error: 'No KV binding on this deployment' }, 503);
    const cleared = await clearOverlay(store, col);
    return cleared
      ? json({ ok: true, mode: 'kv', reset: col })
      : json({ ok: false, mode: 'kv', error: 'Reset failed' }, 500);
  }

  try {
    // Tolerate both `{ data: {...}, content }` and flat `{ title, content, ... }` bodies.
    const data = (body.data ?? body) as Record<string, unknown>;
    const id = sanitizeId(String(body.id ?? data.id ?? data.title ?? '')) || crypto.randomUUID();

    const entry: CmsOverlayEntry = {
      id,
      op: 'added',
      data,
      content: typeof body.content === 'string' ? body.content : undefined,
      updatedAt: new Date().toISOString(),
    };

    const store = kvs();
    if (!store) {
      return json(
        {
          ok: false,
          mode: 'static',
          error:
            'No KV binding available (Export Mode). Download the generated file from the dashboard and commit it to the repository, or attach a KV namespace (CMS_KV) in wrangler.jsonc to enable live writes.',
        },
        503
      );
    }

    const persisted = await writeOverlayEntry(store, col, entry);
    if (!persisted) return kvQuotaError('POST');

    return json({ ok: true, mode: 'kv', id, record: toRecord(col, entry) });
  } catch (err) {
    return fail(err, 'POST');
  }
};

/** PUT /api/cms/:collection/:id — update. */
export const PUT: APIRoute = async ({ params, request }) => {
  const [col, rawId] = parseParts(params);
  if (!col || !VALID.includes(col) || !rawId) return json({ error: 'Invalid collection or id' }, 404);

  if (!(await requireAuth(request))) return json({ error: 'Unauthorized' }, 401);

  let body: WriteBody;
  try {
    body = await request.json().catch(() => ({}));
  } catch {
    return json({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  try {
    // Tolerate both `{ data: {...}, content }` and flat bodies.
    const data = (body.data ?? body) as Record<string, unknown>;
    const id = sanitizeId(rawId);

    const entry: CmsOverlayEntry = {
      id,
      op: 'updated',
      data,
      content: typeof body.content === 'string' ? body.content : undefined,
      updatedAt: new Date().toISOString(),
    };

    const store = kvs();
    if (!store) {
      return json({ ok: false, mode: 'static', error: 'Export Mode: live writes unavailable.' }, 503);
    }

    const persisted = await writeOverlayEntry(store, col, entry);
    if (!persisted) return kvQuotaError('PUT');

    // `toRecord` flattens — the raw overlay entry (`{id, op, data}`) used to
    // leak into the UI and made the dashboard merge garbage.
    return json({ ok: true, mode: 'kv', id: entry.id, record: toRecord(col, entry) });
  } catch (err) {
    return fail(err, 'PUT');
  }
};

/** DELETE /api/cms/:collection/:id — remove (source files stay untouched; overlay delete). */
export const DELETE: APIRoute = async ({ params, request }) => {
  const [col, rawId] = parseParts(params);
  if (!col || !VALID.includes(col) || !rawId) return json({ error: 'Invalid collection or id' }, 404);

  if (!(await requireAuth(request))) return json({ error: 'Unauthorized' }, 401);

  try {
    const id = sanitizeId(rawId);

    const entry: CmsOverlayEntry = {
      id,
      op: 'deleted',
      updatedAt: new Date().toISOString(),
    };

    const store = kvs();
    if (!store) {
      return json({ ok: false, mode: 'static', error: 'Export Mode: live writes unavailable.' }, 503);
    }

    const persisted = await writeOverlayEntry(store, col, entry);
    if (!persisted) return kvQuotaError('DELETE');

    // No `record`: merging a tombstone into client state would insert a
    // phantom row with no title. The dashboard removes by `id`.
    return json({ ok: true, mode: 'kv', id, deleted: true });
  } catch (err) {
    return fail(err, 'DELETE');
  }
};
