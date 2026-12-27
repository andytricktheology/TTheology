import type { APIRoute } from 'astro';
import { writeOverlayEntry, type CmsOverlayEntry, type KvStore } from '~/lib/cms';

/**
 * POST /api/comments — reader comment on a blog post.
 * New comments land with status "pending" and are moderated from the
 * dashboard Inbox.
 */
export const POST: APIRoute = async ({ request, context }) => {
  let body: { postId?: string; user?: string; text?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!body.postId || !body.user?.trim() || !body.text?.trim() || body.text.length > 2000) {
    return new Response(JSON.stringify({ ok: false, error: 'A post id, name/email and text are required.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const record = {
    id: `c-${Date.now().toString(36)}`,
    postId: body.postId,
    user: body.user.trim(),
    text: body.text.trim(),
    status: 'pending' as const,
    date: new Date().toISOString(),
  };

  let kvs: KvStore | undefined;
  try {
    kvs = (context.cfContext?.env?.CMS_KV ?? undefined) as KvStore | undefined;
  } catch {
    kvs = undefined;
  }

  const entry: CmsOverlayEntry = { id: record.id, op: 'added', data: record, updatedAt: record.date };
  const persisted = await writeOverlayEntry(kvs, 'comments', entry);

  return new Response(
    JSON.stringify({
      ok: true,
      mode: persisted ? 'kv' : 'static',
      record,
      pending: true,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
};
