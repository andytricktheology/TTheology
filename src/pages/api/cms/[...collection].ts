import type { APIRoute, Context } from 'astro';
import {
  clearOverlay,
  kvsFromAstro,
  mergedCollection,
  writeOverlayEntry,
  type CmsOverlayEntry,
  type CollectionName,
  type KvStore,
} from '~/lib/cms';
import { parseCookie, sessionConfig, verifySessionToken } from '~/lib/session';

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

function sanitizeId(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
}

/* Astro rest params: params.collection === "posts" or "posts/<id>" or "posts/_reset" */
function parseParts(params: Record<string, string | undefined>): [CollectionName | undefined, string | undefined] {
  const parts = (params.collection ?? '').split('/').filter(Boolean);
  return [parts[0] as CollectionName | undefined, parts[1]];
}

/** GET /api/cms/:collection[/:id] — list a post type, or one record. */
export const GET: APIRoute = async ({ params }) => {
  const [col, id] = parseParts(params);
  if (!col || !VALID.includes(col)) return json({ ok: false, error: 'Unknown collection' }, 404);
  const store = kvs();
  const records = await mergedCollection(col, store);
  const mode = store ? 'kv' : 'static';
  if (id) {
    const rec = records.find((r) => r.id === id);
    return rec
      ? json({ ok: true, mode, record: rec })
      : json({ ok: false, error: 'Not found' }, 404);
  }
  return json({ ok: true, mode, records, [col]: records });
};

interface WriteBody {
  id?: string;
  data?: Record<string, unknown>;
  content?: string;
}

/** POST /api/cms/:collection — create. POST /api/cms/:collection/_reset — clear overlay. */
export const POST: APIRoute = async ({ params, request }) => {
  const [col, action] = parseParts(params);
  if (!col || !VALID.includes(col)) return json({ error: 'Unknown collection' }, 404);

  if (!(await requireAuth(request))) return json({ error: 'Unauthorized' }, 401);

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

  if (action === '_reset') {
    await clearOverlay(store, col);
    return json({ ok: true, reset: col });
  }

  let body: WriteBody;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  // Tolerate both { data: {...}, content } and flat { title, content, ... } bodies.
  const data = body.data ?? body;
  const id = sanitizeId(body.id || String(data.title || 'item') || crypto.randomUUID());
  const entry: CmsOverlayEntry = {
    id,
    op: 'added',
    data,
    content: body.content,
    updatedAt: new Date().toISOString(),
  };
  await writeOverlayEntry(store, col, entry);
  return json({
    ok: true,
    mode: 'kv',
    id,
    record: { id, ...entry.data, content: entry.content, updatedAt: entry.updatedAt },
  });
};

/** PUT /api/cms/:collection/:id — update. */
export const PUT: APIRoute = async ({ params, request }) => {
  const [col, id] = parseParts(params);
  if (!col || !VALID.includes(col) || !id) return json({ error: 'Invalid collection or id' }, 404);

  if (!(await requireAuth(request))) return json({ error: 'Unauthorized' }, 401);

  const store = kvs();
  if (!store) return json({ ok: false, mode: 'static', error: 'Export Mode: live writes unavailable.' }, 503);

  let body: WriteBody;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  // Tolerate both { data: {...}, content } and flat { title, content, ... } bodies.
  const data = body.data ?? body;
  const entry: CmsOverlayEntry = {
    id: sanitizeId(id),
    op: 'updated',
    data,
    content: body.content,
    updatedAt: new Date().toISOString(),
  };
  await writeOverlayEntry(store, col, entry);
  return json({ ok: true, mode: 'kv', id: entry.id, record: entry });
};

/** DELETE /api/cms/:collection/:id — remove (source files stay untouched; overlay delete). */
export const DELETE: APIRoute = async ({ params, request }) => {
  const [col, id] = parseParts(params);
  if (!col || !VALID.includes(col) || !id) return json({ error: 'Invalid collection or id' }, 404);

  if (!(await requireAuth(request))) return json({ error: 'Unauthorized' }, 401);

  const store = kvs();
  if (!store) return json({ ok: false, mode: 'static', error: 'Export Mode: live writes unavailable.' }, 503);

  const entry: CmsOverlayEntry = {
    id: sanitizeId(id),
    op: 'deleted',
    updatedAt: new Date().toISOString(),
  };
  await writeOverlayEntry(store, col, entry);
  return json({ ok: true, mode: 'kv', id: entry.id, record: entry });
};
