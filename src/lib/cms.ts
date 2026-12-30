/**
 * CMS data layer — single-key collections (v2).
 *
 * Design notes
 * ------------
 * Free-plan Workers KV allows 1,000 writes/day, 1,000 list requests/day and
 * 100,000 reads/day. The previous implementation stored one key per entry
 * (`cms:<col>:<id>`) and discovered them with `kv.list({ prefix })` on every
 * render. That burned the 1,000/day list budget in a few dozen page views,
 * and `readOverlay()` swallowed the resulting error, so the overlay silently
 * vanished and CMS content disappeared from the site and the dashboard.
 *
 * This version stores each collection as a single JSON array under `cms:<col>`:
 *   read  = 1 get
 *   write = 1 get + 1 put
 * No `list()` calls anywhere.
 *
 * Trade-off: writes are read-modify-write on one key (KV serializes ~1
 * write/sec per key). `writeOverlayEntry()` retries with backoff. Fine for a
 * single-author blog; if concurrent editors are ever needed, move to D1 or
 * Durable Objects.
 *
 * `normalizeData()` is applied on write AND read, so records the dashboard
 * stored with comma-separated string `tags` are healed without a migration,
 * and templates can keep calling `asArray(...).map(...)` safely.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getCollection } from 'astro:content';
import { env } from 'cloudflare:workers';
import type { CmsOverlayEntry, CmsRecord, CollectionName } from './types';

// Re-export so API routes can pull the shared types from '~/lib/cms'.
export type { CmsOverlayEntry, CmsRecord, CollectionName } from './types';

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

export const COLS: CollectionName[] = [
  'posts',
  'podcasts',
  'books',
  'merch',
  'contact',
  'comments',
  'pages',
];

/** One key per collection — a JSON array of overlay entries. */
export const KV_KEY = (col: CollectionName) => `cms:${col}`;

/** KV read failures throw — a silent empty array is what made content vanish. */
export class CmsError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'CmsError';
  }
}

/** Resolve the CMS namespace from Workers env. No context plumbing — impossible to get wrong. */
export function kvsFromAstro(): KvStore | undefined {
  const bound = (env as unknown as { CMS_KV?: KvStore } | undefined)?.CMS_KV;
  if (bound) return bound;
  // Local dev fallback: `astro dev` runs with no KV bindings, so fall back to a
  // JSON file on disk instead of the dashboard's file-export (download) mode.
  if (import.meta.env.DEV) {
    return fileKv();
  }
  return undefined;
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

/* ------------------------------------------------------------------ *
 * Field normalization
 * ------------------------------------------------------------------ */

/** Fields the templates treat as arrays. The dashboard sends these as
 * comma-separated strings, which produced
 * `(post.tags ?? []).slice(...).map is not a function` — `??` does not fire
 * on a non-empty string, so `.slice()` returned a string and `.map` blew up. */
const ARRAY_FIELDS = new Set([
  'tags',
  'tag',
  'categories',
  'category',
  'keywords',
  'authors',
  'author',
  'related',
  'topics',
  'series',
]);

const BOOL_FIELDS = new Set(['draft', 'featured', 'published', 'pinned', 'hidden']);

/** Coerce anything into an array. Safe to call from templates. */
export function asArray<T = unknown>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (v === null || v === undefined || v === '') return [];
  if (typeof v === 'string') {
    return v.split(',').map((s) => s.trim()).filter(Boolean) as unknown as T[];
  }
  return [v as T];
}

/**
 * Normalise a record's fields so CMS-written data matches the shape the
 * markdown files produce. Applied on write AND on read, so records already
 * stored with a string `tags` are healed without a migration.
 */
export function normalizeData(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const [key, value] of Object.entries(out)) {
    const lower = key.toLowerCase();
    if (ARRAY_FIELDS.has(lower)) {
      out[key] = asArray(value);
    } else if (BOOL_FIELDS.has(lower) && typeof value === 'string') {
      out[key] = /^(true|1|on|yes)$/i.test(value.trim());
    }
  }
  return out;
}

export function sanitizeId(id: string): string {
  return String(id)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/* Astro rest params: params.collection === "posts" or "posts/<id>" or "posts/_reset" */
export function parseParts(params: Record<string, string | undefined>): [CollectionName | undefined, string | undefined] {
  const parts = (params.collection ?? '').split('/').filter(Boolean);
  return [parts[0] as CollectionName | undefined, parts[1]];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function dateKey(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') return v;
  return '';
}

function byDateDesc(a: CmsRecord, b: CmsRecord): number {
  const x = dateKey(a.date) || dateKey(a.updatedAt);
  const y = dateKey(b.date) || dateKey(b.updatedAt);
  return x < y ? 1 : -1;
}

/* ------------------------------------------------------------------ *
 * Base content (markdown/json files in the repo)
 * ------------------------------------------------------------------ */

/** Serialize one collection into plain records. */
export async function baseCollection(col: CollectionName): Promise<CmsRecord[]> {
  const entries = await getCollection(col);
  const out: CmsRecord[] = [];
  for (const e of entries) {
    // Astro 5 content-layer ids include the file extension ("foo.md", "msg-1.json");
    // normalize so URLs, KV keys and export filenames stay clean.
    const cleanId = e.id.replace(/\.[^.]+$/, '');
    if (col === 'contact' || col === 'comments') {
      // data collections: the record fields live in `e.data` (schema-validated
      // JSON), not `e.body` — that is why these used to come back as bare {id}.
      out.push({
        id: cleanId,
        ...normalizeData((e.data ?? {}) as Record<string, unknown>),
      } as CmsRecord);
      continue;
    }
    // markdown collections — convert the raw markdown body to html.
    // (The runtime's `astro/server` render module is not importable from app
    // code in this Astro version, so content collections use the built-in
    // renderer; `entry.body` is the raw markdown string.)
    const raw = typeof e.body === 'string' ? e.body : '';
    out.push({
      id: cleanId,
      slug: cleanId,
      ...normalizeData(e.data as Record<string, unknown>),
      content: raw.trim() ? mdToHtml(raw) : '',
    } as CmsRecord);
  }
  return out.sort(byDateDesc);
}

/* ------------------------------------------------------------------ *
 * Overlay (KV)
 * ------------------------------------------------------------------ */

/**
 * Read the overlay for one collection: exactly one KV read, no listing.
 * Throws on failure — a silent empty array is what made content vanish.
 */
export async function readOverlay(kvs: KvStore | undefined, col: CollectionName): Promise<CmsOverlayEntry[]> {
  if (!kvs) return [];
  try {
    const raw = await kvs.get(KV_KEY(col), 'json');
    return Array.isArray(raw) ? (raw as CmsOverlayEntry[]) : [];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[cms] readOverlay failed col=${col}: ${message}`);
    throw new CmsError(`KV read failed for "${col}": ${message}`, err);
  }
}

/** Upsert one entry in the single collection key. Retries rate-limit failures. */
export async function writeOverlayEntry(
  kvs: KvStore | undefined,
  col: CollectionName,
  entry: CmsOverlayEntry
): Promise<boolean> {
  if (!kvs) return false;

  const key = KV_KEY(col);

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const current = await kvs.get(key, 'json');
      const list: CmsOverlayEntry[] = Array.isArray(current) ? (current as CmsOverlayEntry[]) : [];
      const at = list.findIndex((e) => e.id === entry.id);
      if (at === -1) list.push(entry);
      else list[at] = entry;

      await kvs.put(key, JSON.stringify(list));
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[cms] writeOverlayEntry failed col=${col} id=${entry.id} attempt=${attempt + 1}: ${message}`);

      const retryable = /429|rate.?limit|too many|try again/i.test(message);
      if (!retryable || attempt === 3) return false;

      await sleep(1000 * 2 ** attempt);
    }
  }

  return false;
}

/** Drop the entire overlay for a collection (restore pure source-of-truth). */
export async function clearOverlay(kvs: KvStore | undefined, col: CollectionName): Promise<boolean> {
  if (!kvs) return false;
  try {
    await kvs.delete(KV_KEY(col));
    return true;
  } catch (err) {
    console.error(`[cms] clearOverlay failed col=${col}: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * One-shot migration: per-entry keys (v1) -> single-key arrays (v2)
 * ------------------------------------------------------------------ */

const MIGRATED_KEY = 'cms:migrated-v2';

/**
 * Fold legacy per-entry keys (`cms:<col>:<id>`) into the v2 single-key
 * arrays, then delete them. Runs exactly once (marker key guards it);
 * if it fails (e.g. list() quota), the marker is NOT set and it retries
 * on the next call. Uses exactly one `list()` call — never on the hot
 * read path.
 */
export async function migrateLegacyKeys(
  kvs: KvStore | undefined
): Promise<{ migrated: number; entries: number }> {
  if (!kvs) return { migrated: 0, entries: 0 };

  try {
    if (await kvs.get(MIGRATED_KEY)) return { migrated: 0, entries: 0 };

    // One listing call (paginated, though there are few keys in practice).
    const legacyNames: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await kvs.list({ prefix: 'cms:', cursor });
      for (const k of page.keys) {
        // Legacy v1 keys are three segments: cms:<col>:<id>
        if (/^cms:[a-z]+:[^:]+$/.test(k.name)) legacyNames.push(k.name);
      }
      cursor = page.listComplete ? undefined : page.cursor;
    } while (cursor);

    if (legacyNames.length === 0) {
      await kvs.put(MIGRATED_KEY, new Date().toISOString());
      return { migrated: 0, entries: 0 };
    }

    let entries = 0;
    for (const name of legacyNames) {
      const val = await kvs.get(name, 'json');
      const entry = val as CmsOverlayEntry;
      if (!entry || typeof entry !== 'object' || !entry.id || !entry.op) continue;

      const colMatch = /^cms:([a-z]+):/.exec(name);
      const col = colMatch?.[1] as CollectionName | undefined;
      if (!col || !COLS.includes(col)) {
        await kvs.delete(name); // stray key, drop it
        continue;
      }

      // Merge into the v2 array (dedupe by id — existing wins over legacy).
      const current = await kvs.get(KV_KEY(col), 'json');
      const list: CmsOverlayEntry[] = Array.isArray(current) ? (current as CmsOverlayEntry[]) : [];
      if (!list.some((e) => e.id === entry.id)) {
        list.push(entry);
        entries++;
        await kvs.put(KV_KEY(col), JSON.stringify(list));
      }
      await kvs.delete(name);
    }

    await kvs.put(MIGRATED_KEY, new Date().toISOString());
    console.log(`[cms] legacy migration complete: ${entries} entr${entries === 1 ? 'y' : 'ies'} folded into v2 arrays`);
    return { migrated: legacyNames.length, entries };
  } catch (err) {
    // No marker written — retry on the next call.
    console.error(`[cms] migrateLegacyKeys failed (will retry): ${err instanceof Error ? err.message : err}`);
    return { migrated: 0, entries: 0 };
  }
}

/* ------------------------------------------------------------------ *
 * Merge
 * ------------------------------------------------------------------ */

function applyOverlay(
  col: CollectionName,
  base: CmsRecord[],
  overlay: CmsOverlayEntry[]
): CmsRecord[] {
  if (overlay.length === 0) return base;

  const map = new Map<string, CmsRecord>(base.map((r) => [r.id, r]));

  for (const entry of overlay) {
    if (entry.op === 'deleted') {
      map.delete(entry.id);
      continue;
    }

    const existing = map.get(entry.id);
    const next: CmsRecord = {
      ...(existing ?? {}),
      // Normalised on read, so a record stored with a string `tags` cannot
      // crash the page that renders it.
      ...normalizeData(entry.data ?? {}),
      // Set after the spread so a stray `id` in the body cannot win.
      id: entry.id,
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

  return [...map.values()].sort(byDateDesc);
}

/** Strict merge — throws if KV is unreadable. Use in the admin/API. */
export async function mergedCollection(
  col: CollectionName,
  kvs: KvStore | undefined
): Promise<CmsRecord[]> {
  const [base, overlay] = await Promise.all([baseCollection(col), readOverlay(kvs, col)]);
  return applyOverlay(col, base, overlay);
}

/**
 * Lenient merge — falls back to repo content and logs, so a KV outage
 * degrades the site instead of taking it down. Use on public pages.
 */
export async function safeMergedCollection(
  col: CollectionName,
  kvs: KvStore | undefined
): Promise<CmsRecord[]> {
  try {
    return await mergedCollection(col, kvs);
  } catch (err) {
    console.error(`[cms] falling back to repo content for "${col}": ${err instanceof Error ? err.message : err}`);
    return baseCollection(col);
  }
}

/** Read every collection (strict — the dashboard should see KV failures, not visitors). */
export async function readAll(kvs: KvStore | undefined): Promise<{
  storage: 'kv' | 'static';
  [key: string]: CmsRecord[] | 'kv' | 'static';
}> {
  const out = {} as { storage: 'kv' | 'static'; [key: string]: CmsRecord[] | 'kv' | 'static' };
  out.storage = kvs ? 'kv' : 'static';
  // One-shot v1->v2 migration (marker-guarded; one list() call total, ever).
  await migrateLegacyKeys(kvs);
  for (const col of COLS) {
    out[col] = await mergedCollection(col, kvs);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Response shape
 * ------------------------------------------------------------------ */

/**
 * The single canonical record shape for write responses. Every write response
 * must match what `GET` returns, otherwise the dashboard renders the wrong
 * thing (raw `{id, op, data}` entries leaked into the UI before).
 */
export function toRecord(col: CollectionName, entry: CmsOverlayEntry, base?: CmsRecord): CmsRecord {
  const record: CmsRecord = {
    ...normalizeData(entry.data ?? {}),
    id: entry.id,
    updatedAt: entry.updatedAt ?? new Date().toISOString(),
  };

  if (col !== 'contact' && col !== 'comments') {
    record.slug = entry.id;
    if (entry.content !== undefined) record.content = mdToHtml(entry.content);
    else if (base?.content) record.content = base.content;
  }

  return record;
}

/* ------------------------------------------------------------------ *
 * HTML sanitization — inline rich text (color, size, underline, ...)
 * ------------------------------------------------------------------ */

const ALLOWED_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'code', 'del', 'em', 'figcaption', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'mark', 'ol',
  'p', 'pre', 's', 'span', 'sub', 'sup', 'strong', 'table', 'tbody', 'td',
  'th', 'thead', 'tr', 'u', 'ul',
]);

const SAFE_STYLE_PROPS = new Set([
  'color', 'background-color', 'background', 'font-size', 'font-weight',
  'font-style', 'text-decoration', 'line-height', 'letter-spacing', 'text-align',
]);

function escAttr(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Only http(s)/relative/fragment/mailto URLs. */
function safeUrl(v: string): boolean {
  return /^(https?:\/\/|\/|\/\/|#|mailto:)/i.test(v.trim());
}

/** Keep a whitelist of style declarations; drop anything executable. */
function sanitizeStyleAttr(v: string): string {
  if (!v || /url\s*\(|expression\s*\(|javascript:|data:/i.test(v)) return '';
  const parts: string[][] = [];
  for (const decl of v.split(';')) {
    const i = decl.indexOf(':');
    if (i <= 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (SAFE_STYLE_PROPS.has(prop) && val && !/url\s*\(|expression/i.test(val)) parts.push([prop, val]);
  }
  return parts.map(([p, val]) => `${p}: ${val}`).join('; ');
}

function sanitizeAttrs(tag: string, raw: string): string {
  let attrs = '';
  const re = /([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    const val = m[3] ?? m[4] ?? m[5] ?? '';
    if (name === 'style') {
      const s = sanitizeStyleAttr(val);
      if (s) attrs += ` style="${s}"`;
    } else if (name === 'href' && tag === 'a' && safeUrl(val)) {
      attrs += ` href="${escAttr(val)}"`;
    } else if (
      tag === 'img' &&
      name === 'src' &&
      (safeUrl(val) || /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(val))
    ) {
      // data:image/* lets dashboard-embedded pictures (resized, base64) stay
      // self-contained inside KV records. SVG data URLs are deliberately
      // excluded — they can carry executable script.
      attrs += ` src="${escAttr(val)}"`;
    } else if (tag === 'img' && name === 'alt') {
      attrs += ` alt="${escAttr(val)}"`;
    }
  }
  return attrs;
}

/**
 * Drop script/style (including their contents), keep a whitelist of tags
 * with only safe attributes. Unknown tags are stripped while their text
 * is kept — rich text in, no XSS out.
 */
export function sanitizeHtml(html: string): string {
  let out = String(html ?? '');
  out = out
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<style\b[^>]*\/?>/gi, '');
  out = out.replace(/<([a-zA-Z][a-zA-Z0-9]*)([^<>]*?)(\/?\s*)>/g, (_m, tag, rawAttrs, selfClose) => {
    const t = tag.toLowerCase();
    if (!ALLOWED_TAGS.has(t)) return '';
    const voidTag = selfClose.trim() === '/' || t === 'br' || t === 'img' || t === 'hr';
    return `<${t}${sanitizeAttrs(t, rawAttrs ?? '')}${voidTag ? ' /' : ''}>`;
  });
  // Closing tags: keep only whitelisted ones (opening tags were already
  // consumed and rewritten by the pass above).
  out = out.replace(/<\/([a-zA-Z][a-zA-Z0-9]*)\s*>/g, (_m, tag) =>
    ALLOWED_TAGS.has(tag.toLowerCase()) ? _m : ''
  );
  return out;
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Minimal markdown -> html for dashboard-created content.
 * (Base content is rendered by Astro itself; this is a fallback.) */
export function mdToHtml(md: string): string {
  // The editor is pre-filled with the record's current content, which after
  // the first save is already rendered HTML. So we must handle MIXED input:
  // markdown lines get converted (bold/italic/heading/lists) while standalone
  // HTML block lines pass through the sanitizer untouched. The previous
  // all-or-nothing guard (whole string -> sanitizeHtml) meant that once a
  // post's body began with an HTML tag, any markdown typed afterwards was
  // left as literal `**`, `#`, etc. — the "stars on the frontend" bug.
  const lines = (md ?? '').split('\n');
  const html: string[] = [];
  let inList = false;
  let inQuote = false;
  let inCode = false;
  let codeBuf: string[] = [];

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };
  const closeQuote = () => {
    if (inQuote) {
      html.push('</blockquote>');
      inQuote = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        html.push(`<pre><code>${codeBuf.join('\n')}</code></pre>`);
        codeBuf = [];
        inCode = false;
      } else {
        closeList();
        closeQuote();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(esc(line));
      continue;
    }
    if (!line.trim()) {
      closeList();
      closeQuote();
      continue;
    }

    // A standalone HTML block line (e.g. <p>…</p>, <ul>, <li>, </ul>,
    // <img …>) must not be wrapped in another <p>. If the line also carries
    // markdown markers (e.g. `<span>…</span> **bold**`), run the full inline
    // renderer so those markers convert; a pure HTML block line just
    // sanitizes through — which also avoids re-escaping entities we already
    // emitted on the previous save.
    if (line.trimStart().startsWith('<')) {
      closeList();
      closeQuote();
      const looksMarkdown = /\*\*|`|\[[^\]]+\]\([^)\s]+\)|(^|[^*])\*/;
      html.push(looksMarkdown.test(line) ? richInline(line) : sanitizeHtml(line));
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      closeQuote();
      const level = heading[1].length;
      html.push(`<h${level}>${richInline(heading[2])}</h${level}>`);
      continue;
    }

    if (/^>\s?/.test(line)) {
      closeList();
      if (!inQuote) {
        html.push('<blockquote>');
        inQuote = true;
      }
      html.push(`<p>${richInline(line.replace(/^>\s?/, ''))}</p>`);
      continue;
    }

    if (/^[-*+]\s+/.test(line)) {
      closeQuote();
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${richInline(line.replace(/^[-*+]\s+/, ''))}</li>`);
      continue;
    }

    closeList();
    closeQuote();
    if (line.trim() === '---') {
      html.push('<hr>');
      continue;
    }
    html.push(`<p>${richInline(line)}</p>`);
  }

  if (inCode && codeBuf.length) html.push(`<pre><code>${codeBuf.join('\n')}</code></pre>`);
  closeList();
  closeQuote();

  return html.join('\n');

  function richInline(s: string): string {
    // Escape text segments; let safe HTML tags (span/u/s/sub/sup/...) through
    // so the editor toolbar's color, size and decoration snippets survive
    // the markdown render.
    let out = s
      .split(/(<[^>\n]*>)/g)
      .map((tok) => (tok.startsWith('<') && tok.endsWith('>') && tok.length > 1 ? sanitizeHtml(tok) : esc(tok)))
      .join('');
    return out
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
