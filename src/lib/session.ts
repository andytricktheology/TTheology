/**
 * VeilCipher session — signed, HttpOnly admin cookies.
 *
 * Credentials come from runtime env vars (ADMIN_EMAIL / ADMIN_PASSWORD /
 * SESSION_SECRET) declared in astro.config.mjs's `env.schema`. On Cloudflare
 * they are set in the dashboard's "Variables and Secrets" and reach this code
 * via the @astrojs/cloudflare getEnv bridge. There are no in-repo defaults;
 * when unset, `isConfigured()` is false and the admin APIs respond 503.
 */

import { ADMIN_EMAIL, ADMIN_PASSWORD, SESSION_SECRET } from 'astro:env/server';

export const SESSION_COOKIE = 'tt_session';
const TTL_SECONDS = 7 * 24 * 60 * 60;
const LOCK_KEY = 'tt:login:lock';
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

type KvLike = {
  get(key: string, type?: 'json' | 'text'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
};

export function sessionConfig() {
  const secret = (SESSION_SECRET as string | undefined)?.trim();
  const email = (ADMIN_EMAIL as string | undefined)?.trim();
  const password = ADMIN_PASSWORD;
  return { secret, email, password };
}

/** True when admin credentials + secret are configured (private env). */
export function isConfigured(): boolean {
  const { secret, email, password } = sessionConfig();
  return Boolean(secret && email && password);
}

/* ---------- encoding helpers ---------- */

const enc = new TextEncoder();

function b64urlFromBytes(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToStr(s: string): string {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return atob(s);
}

async function hmacSign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return b64urlFromBytes(new Uint8Array(sig));
}

/* ---------- session token ---------- */

export async function createSessionToken(email: string, secret: string): Promise<string> {
  const payload = b64urlFromBytes(enc.encode(JSON.stringify({ email, exp: Date.now() + TTL_SECONDS * 1000 })));
  const sig = await hmacSign(payload, secret);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string | undefined,
  secret: string
): Promise<{ email: string; exp: number } | null> {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = await hmacSign(payload, secret);
  // constant-time-ish compare
  if (sig.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const data = JSON.parse(b64urlToStr(payload)) as { email: string; exp: number };
    if (data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

function cookieFlags(): string {
  const secure = import.meta.env.PROD ? '; Secure' : '';
  return `Path=/; HttpOnly; SameSite=Strict${secure}`;
}

export function sessionCookieHeader(value: string): string {
  return `${SESSION_COOKIE}=${value}; ${cookieFlags()}; Max-Age=${TTL_SECONDS}`;
}

export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; ${cookieFlags()}; Max-Age=0`;
}

/* ---------- login rate limiting (KV-backed, in-memory fallback) ---------- */

const memoryLock: { count: number; until: number } = { count: 0, until: 0 };

interface LockState {
  count: number;
  until: number;
}

export async function getLock(kvs: KvLike | undefined): Promise<LockState> {
  if (!kvs) {
    if (memoryLock.until > Date.now() && memoryLock.count >= MAX_ATTEMPTS) return memoryLock;
    return { count: 0, until: 0 };
  }
  try {
    const state = await kvs.get(LOCK_KEY, 'json');
    if (state && typeof state === 'object' && (state as LockState).until > Date.now()) return state as LockState;
    return { count: 0, until: 0 };
  } catch {
    return { count: 0, until: 0 };
  }
}

export async function recordFailure(kvs: KvLike | undefined): Promise<LockState> {
  const current = await getLock(kvs);
  const count = current.count + 1;
  const next: LockState =
    count >= MAX_ATTEMPTS ? { count, until: Date.now() + LOCK_MS } : { count, until: 0 };
  if (kvs) await kvs.put(LOCK_KEY, JSON.stringify(next));
  else {
    memoryLock.count = next.count;
    memoryLock.until = next.until;
  }
  return next;
}

export async function clearFailures(kvs: KvLike | undefined): Promise<void> {
  if (kvs) await kvs.put(LOCK_KEY, JSON.stringify({ count: 0, until: 0 }));
  else {
    memoryLock.count = 0;
    memoryLock.until = 0;
  }
}
