import { defineMiddleware } from 'astro:middleware';
import { ADMIN_PATH } from 'astro:env/server';

export const onRequest = defineMiddleware(async (context, next) => {
  const pathname = context.url.pathname;
  const adminPath = (ADMIN_PATH as string | undefined)?.replace(/^\/+|\/+$/g, '') || 'veilcipher-gate';

  // Allow internally rewritten admin requests.
  if (context.locals?.adminRewrite) {
    return next();
  }

  // Hide the real admin routes from direct public access.
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return new Response('Not found', { status: 404 });
  }

  // Secret-path aliasing.
  if (pathname === `/${adminPath}` || pathname.startsWith(`/${adminPath}/`)) {
    const rest = pathname.slice(`/${adminPath}`.length) || '/';
    const target = `/admin${rest === '/' ? '/' : rest}`;
    context.locals.adminRewrite = true;
    return context.rewrite(target);
  }

  return next();
});
