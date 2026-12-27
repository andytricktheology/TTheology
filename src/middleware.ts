import { defineMiddleware } from 'astro:middleware';

/**
 * VeilCipher admin gate.
 *
 * The admin UI is NEVER served from the predictable `/admin/*` paths.
 * Instead it is reachable only under a secret path configured via the
 * `ADMIN_PATH` environment variable (default: `veilcipher-gate`).
 *
 * Any direct request to `/admin/*` returns 404 so the surface is not
 * discoverable. Requests to `/${ADMIN_PATH}/*` are internally rewritten
 * to `/admin/*`.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const pathname = context.url.pathname;
  const adminPath = (import.meta.env.ADMIN_PATH as string | undefined)?.replace(/^\/+|\/+$/g, '') || 'veilcipher-gate';

  // Hide the real admin routes entirely.
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return new Response('Not found', { status: 404 });
  }

  // Secret-path aliasing.
  if (pathname === `/${adminPath}` || pathname.startsWith(`/${adminPath}/`)) {
    const rest = pathname.slice(`/${adminPath}`.length) || '/';
    const target = `/admin${rest === '/' ? '/' : rest}`;
    return context.rewrite(target);
  }

  return next();
});
