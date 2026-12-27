import type { APIRoute } from 'astro';
import { writeOverlayEntry, type CmsOverlayEntry, type KvStore } from '~/lib/cms';

/**
 * POST /api/contact — the /connect form submission.
 * Persists to KV when available (appears in the dashboard Inbox);
 * otherwise the client is told to keep it locally (Export Mode).
 */
export const POST: APIRoute = async ({ request, context }) => {
  let body: { name?: string; email?: string; subject?: string; message?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!body.name?.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email ?? '') || !body.message?.trim()) {
    return new Response(JSON.stringify({ ok: false, error: 'Name, a valid email and a message are required.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const record = {
    id: `msg-${Date.now().toString(36)}`,
    name: body.name.trim(),
    email: body.email.trim(),
    subject: (body.subject || 'General').trim(),
    message: body.message.trim(),
    source: 'connect-page',
    status: 'open',
    date: new Date().toISOString(),
  };

  let kvs: KvStore | undefined;
  try {
    kvs = (context.cfContext?.env?.CMS_KV ?? undefined) as KvStore | undefined;
  } catch {
    kvs = undefined;
  }

  const entry: CmsOverlayEntry = { id: record.id, op: 'added', data: record, updatedAt: record.date };
  const persisted = await writeOverlayEntry(kvs, 'contact', entry);

  const res = new Response(
    JSON.stringify(
      persisted
        ? { ok: true, mode: 'kv', record }
        : {
            ok: true,
            mode: 'static',
            record,
            note: 'This deployment runs in Export Mode (no KV binding). Your message was validated and will be kept locally until the site is deployed with a KV namespace.',
          }
    ),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
  return res;
};
