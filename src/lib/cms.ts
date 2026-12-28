import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getCollection, render } from 'astro:content';
import type { CmsOverlayEntry, CmsRecord, CollectionName } from './types';

/**
 * CMS core: content collections are the source of truth for the public site.
 * Dashboard edits land in a Cloudflare KV namespace (`CMS_KV`) as an overlay
 * of {id, op, data?, content?} entries; reads merge overlay over base.
 *
 * Without a KV binding (local dev / static export) the API degrades to
 * read-only "static" mode and the dashboard offers file export instead.
 */

export const KV_KEY = (col: CollectionName) => `cms:${col}`;
export const KV_ENTRY_KEY = (col: CollectionName, id: string) => `cms:${col}:${id}`;

/** Minimal KV surface used by the CMS layer (matches @cloudflare/workers-types KVNamespace). */
export type KvStore = {
  get(key: string, type?: 'json' | 'text'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: {
    prefix?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ keys: { name: string }[]; listComplete: boolean; cursor?: string }>;
};

/** Read the KV binding out of an Astro request context (public pages + API routes). */
export function kvsFromAstro(
  context: unknown
): KvStore | undefined {
  const ctx = context as { locals?: { runtime?: { env?: Record<string, unknown> } }; cfContext?: { env?: Record<string, unknown> } } | undefined;
  const bound = (ctx?.locals?.runtime?.env?.CMS_KV ?? ctx?.cfContext?.env?.CMS_KV ?? undefined) as KvStore | undefined;
  if (bound) return bound;
  // Local dev fallback: `astro dev` runs with no KV bindings, so fall back to a JSON
  // file on disk instead of the dashboard's file-export (download) mode.
  if (!import.meta.env.DEV) return undefined;
  return fileKv();
}

const FILE_KV_FILE = '.data/cms-kv.json';

/** Dev-only KV replacement backed by a local JSON file. */
function fileKv(): KvStore {
  const load = (): Record<string, string> => {
    try {
      if (!existsSync(resolve(FILE_KV_FILE))) return {};
      return JSON.parse(readFileSync(resolve(FILE_KV_FILE), 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  };
  const save = (data: Record<string, string>): void => {
    mkdirSync(dirname(resolve(FILE_KV_FILE)), { recursive: true });
    writeFileSync(resolve(FILE_KV_FILE), JSON.stringify(data), 'utf8');
  };
  return {
    async get(key: string, type?: 'json' | 'text') {
      const value = load()[key];
      if (value === undefined) return null;
      if (type === 'json') {
        try {
          return JSON.parse(value);
        } catch {
          return value;
        }
      }
      return value;
    },
    async put(key: string, value: string) {
      const data = load();
      data[key] = value;
      save(data);
    },
    async delete(key: string) {
      const data = load();
      delete data[key];
      save(data);
    },
    async list(options?: { prefix?: string; cursor?: string; limit?: number }) {
      const data = load();
      const prefix = options?.prefix ?? '';
      const keys = Object.keys(data)
        .filter((k) => k.startsWith(prefix))
        .sort();
      let start = 0;
      if (options?.cursor) {
        const idx = keys.indexOf(options.cursor);
        start = idx >= 0 ? idx + 1 : keys.length;
      }
      const limit = options?.limit ?? 1000;
      const page = keys.slice(start, start + limit);
      const listComplete = start + page.length >= keys.length;
      return {
        keys: page.map((name) => ({ name })),
        listComplete,
        ...(listComplete ? {} : { cursor: page[page.length - 1]?.name ?? '' }),
      };
    },
  };
}

const COLS: CollectionName[] = [
  'posts',
  'podcasts',
  'books',
  'merch',
  'contact',
  'comments',
  'pages',
];

/** Serialize one collection into plain records. */
export async function baseCollection(col: CollectionName): Promise<CmsRecord[]> {
  const entries = await getCollection(col);
  const out: CmsRecord[] = [];
  for (const e of entries) {
    // Astro 5 content-layer ids include the file extension ("foo.md", "msg-1.json");
    // normalize so URLs, KV keys and export filenames stay clean.
    const cleanId = e.id.replace(/\.[^.]+$/, '');
    if (col === 'contact' || col === 'comments') {
      // data collections: body is the record object (body may carry its own `id`)
      out.push({ id: cleanId, ...(e.body as unknown as Record<string, unknown>) } as CmsRecord);
      continue;
    }
    // markdown collections — pre-render to html for page/API consumption
    const rendered = await render(e);
    out.push({
      id: cleanId,
      slug: cleanId,
      ...e.data,
      content: rendered.html,
    } as CmsRecord);
  }
  return out.sort((a, b) => {
      const da = (a.date as string | undefined) ?? (a.updatedAt as string | undefined) ?? '';
      const db = (b.date as string | undefined) ?? (b.updatedAt as string | undefined) ?? '';
      return da < db ? 1 : -1;
    });
}

/** Read the raw overlay from KV, tolerant of absence.
 *
 * Overlay entries are stored one-per-key (`cms:<col>:<id>`) so concurrent
 * saves to different records never clobber each other (KV serializes per-key
 * writes and is ~1 write/sec per key).
 */
export async function readOverlay(kvs: KvStore | undefined, col: CollectionName): Promise<CmsOverlayEntry[]> {
  if (!kvs) return [];
  const entries: CmsOverlayEntry[] = [];
  const prefix = KV_ENTRY_KEY(col, ''); // 'cms:<col>:'
  try {
    let listed = await kvs.list({ prefix });
    for (const key of listed.keys) {
      const val = await kvs.get(key.name, 'json');
      if (val) entries.push(val as CmsOverlayEntry);
    }
    while (!listed.listComplete) {
      listed = await kvs.list({ prefix, cursor: listed.cursor });
      for (const key of listed.keys) {
        const val = await kvs.get(key.name, 'json');
        if (val) entries.push(val as CmsOverlayEntry);
      }
    }
    return entries;
  } catch {
    return entries;
  }
}

/** Merge base collection + KV overlay. */
export async function mergedCollection(
  col: CollectionName,
  kvs: KvStore | undefined
): Promise<CmsRecord[]> {
  const base = await baseCollection(col);
  const overlay = await readOverlay(kvs, col);
  if (overlay.length === 0) return base;

  const map = new Map<string, CmsRecord>();
  for (const rec of base) map.set(rec.id, rec);

  for (const entry of overlay) {
    if (entry.op === 'deleted') {
      map.delete(entry.id);
      continue;
    }
    const data = entry.data ?? {};
    const existing = map.get(entry.id);
    const next: CmsRecord = {
      id: entry.id,
      ...data,
      updatedAt: entry.updatedAt ?? new Date().toISOString(),
    };
    if (col !== 'contact' && col !== 'comments') {
      // overlay entries carry raw markdown; render it so consumers see html
      if (entry.content !== undefined) next.content = mdToHtml(entry.content);
      else if (existing?.content) next.content = existing.content;
      next.slug = entry.id;
    }
    map.set(entry.id, next);
  }

  const out2 = [...map.values()];
  return out2.sort((a, b) => {
    const x = (a.date as string) || (a.updatedAt as string) || '';
    const y = (b.date as string) || (b.updatedAt as string) || '';
    return x < y ? 1 : -1;
  });
}

/** Read every collection for the dashboard/API. */
export async function readAll(kvs: KvStore | undefined): Promise<{
  storage: 'kv' | 'static';
  [key: string]: CmsRecord[] | 'kv' | 'static';
}> {
  const out = {} as { storage: 'kv' | 'static'; [key: string]: CmsRecord[] | 'kv' | 'static' };
  out.storage = kvs ? 'kv' : 'static';
  for (const col of COLS) {
    out[col] = await mergedCollection(col, kvs);
  }
  return out;
}

/**
 * Write one overlay entry to its own KV key (`cms:<col>:<id>`).
 *
 * One key per entry means concurrent saves to different records never
 * read-modify-write the same key, so they cannot silently clobber each other.
 * KV serializes writes to the same key (~1 write/sec per key), so rapid
 * edits to the same record last-write-wins — acceptable for a CMS.
 * Base records are never mutated — only the overlay is touched.
 */
export async function writeOverlayEntry(
  kvs: KvStore | undefined,
  col: CollectionName,
  entry: CmsOverlayEntry
): Promise<boolean> {
  if (!kvs) return false;
  await kvs.put(KV_ENTRY_KEY(col, entry.id), JSON.stringify(entry));
  return true;
}

/** Drop the entire overlay for a collection (restore pure source-of-truth). */
export async function clearOverlay(kvs: KvStore | undefined, col: CollectionName): Promise<void> {
  if (!kvs) return;
  const prefix = KV_ENTRY_KEY(col, ''); // 'cms:<col>:'
  const names: string[] = [];
  try {
    let listed = await kvs.list({ prefix });
    names.push(...listed.keys.map((k) => k.name));
    while (!listed.listComplete) {
      listed = await kvs.list({ prefix, cursor: listed.cursor });
      names.push(...listed.keys.map((k) => k.name));
    }
  } catch {
    // best effort
  }
  for (const name of names) await kvs.delete(name);
}

/* ------------------------------------------------------------------ */
/* Minimal markdown -> html for dashboard-created content.            */
/* (Base content is rendered by Astro itself; this is a fallback.)    */
/* ------------------------------------------------------------------ */


function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function mdToHtml(md: string): string {
  const lines = esc(md).split('\n');
  const html: string[] = [];
  let inList = false;
  let inQuote = false;
  let inCode = false;
  let codeBuf: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        html.push(`<pre><code>${codeBuf.join('\n')}</code></pre>`);
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }
    if (/^#{1,4}\s/.test(line)) {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      if (inQuote) {
        html.push('</blockquote>');
        inQuote = false;
      }
      const level = line.match(/^#+/)![0].length;
      const text = line.replace(/^#+\s*/, '');
      html.push(`<h${level}>${inline(text)}</h${level}>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      if (!inQuote) {
        html.push('<blockquote>');
        inQuote = true;
      }
      html.push(line.replace(/^>\s?/, '') + '<br>');
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (!inList) {
        if (inQuote) {
          html.push('</blockquote>');
          inQuote = false;
        }
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${inline(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }
    // close open structures on blank/plain line
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
    if (inQuote) {
      html.push('</blockquote>');
      inQuote = false;
    }
    if (line.trim() === '---') {
      html.push('<hr>');
      continue;
    }
    if (line.trim() === '') continue;
    html.push(`<p>${inline(line)}</p>`);
  }
  if (inList) html.push('</ul>');
  if (inQuote) html.push('</blockquote>');
  if (inCode && codeBuf.length) html.push(`<pre><code>${codeBuf.join('\n')}</code></pre>`);
  return html.join('\n');

  function inline(s: string): string {
    return s
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(
        /\[([^\]]+)\]\(([^)\s]+)\)/g,
        '<a href="$2" rel="noopener" target="_blank">$1</a>'
      );
  }
}

/** Record content is always html (Astro-rendered for base entries, mini-rendered for overlay entries). */
export function contentHtml(record: CmsRecord): string {
  const c = record.content;
  if (typeof c === 'string') return c;
  if (c && typeof c === 'object' && 'html' in c) return String((c as { html: string }).html);
  return '';
}
