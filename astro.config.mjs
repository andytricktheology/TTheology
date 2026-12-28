// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import sitemap from '@astrojs/sitemap';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);

/**
 * Decide whether the local Cloudflare `workerd` runtime can actually run on
 * this machine.
 *
 * workerd bundles V8, whose x86-64 baseline needs instructions (SSE4.x /
 * POPCNT / AVX-class) that are absent on older CPUs. On such hardware the
 * native binary dies with STATUS_ILLEGAL_INSTRUCTION (0xC000001D) before it
 * can serve anything, which breaks the dev server's platform proxy.
 *
 * The probe runs `workerd --version` through the package's JS shim and only
 * returns true when it exits 0. `TT_PLATFORM_PROXY=0|1` overrides either way.
 */
function workerdProbe() {
  if (process.env.TT_PLATFORM_PROXY === '0') return false;
  if (process.env.TT_PLATFORM_PROXY === '1') return true;
  try {
    const shim = require.resolve('workerd/bin/workerd');
    const r = spawnSync(process.execPath, [shim, '--version'], {
      timeout: 20000,
      stdio: 'ignore',
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

const useProxy = workerdProbe();
if (!useProxy) {
  console.warn(
    '[astro] workerd probe failed - dev runs in EXPORT MODE (no platform proxy).\n' +
      '  The native workerd binary cannot execute on this CPU (V8 needs SSE4.x/POPCNT/AVX-class instructions).\n' +
      '  All pages + the dashboard UI still work; KV-based CMS writes return 503 (graceful static fallback).\n' +
      '  Production deploys to Cloudflare are unaffected.\n' +
      '  Set TT_PLATFORM_PROXY=1 to force the proxy on, or TT_PLATFORM_PROXY=0 to silence this check.'
  );
}

// Trick Theology - Astro 5 edition
// Deploys to a Cloudflare Worker (wrangler.jsonc) via the @astrojs/cloudflare
// adapter. The CMS layer persists edits in a Cloudflare KV binding (CMS_KV) so
// the dashboard can do real CRUD; without a binding the site degrades
// gracefully to a read-only "export" mode.
export default defineConfig({
  site: 'https://tricktheology.com',
  output: 'server',
  adapter: cloudflare({ platformProxy: { enabled: useProxy } }),
  // Admin credentials / session config. With the Cloudflare adapter these keys
  // are read lazily at RUNTIME from the Worker's env bindings (the dashboard's
  // "Variables and Secrets") via the adapter's getEnv bridge - they are NOT
  // inlined at build time. Access them in server code with
  // `import { env } from 'astro:env/server'`. All are optional, so the build
  // succeeds without them; admin routes 503 "Admin not configured" when unset.
  env: {
    schema: {
      ADMIN_EMAIL: {
        context: 'server',
        access: 'secret',
        type: 'string',
        optional: true,
      },
      ADMIN_PASSWORD: {
        context: 'server',
        access: 'secret',
        type: 'string',
        optional: true,
      },
      SESSION_SECRET: {
        context: 'server',
        access: 'secret',
        type: 'string',
        optional: true,
      },
      ADMIN_PATH: {
        context: 'server',
        access: 'public',
        type: 'string',
        optional: true,
      },
    },
  },
  integrations: [
    sitemap({
      serialize(item) {
        // Skip admin paths (dashboard, login) from the sitemap
        if (item.loc && item.loc.startsWith('https://tricktheology.com/admin/')) {
          return null;
        }
        return {
          ...item,
          images: item.page && item.page?.image ? [item.page.image] : undefined,
        };
      },
    }),
  ],
  // Cloudflare KV binding used by the CMS API routes.
  // Create it in wrangler.jsonc: { "type": "kv", "binding": "CMS_KV", "id": "..." }
  kvBindings: {
    CMS_KV: 'trick-theology-cms',
  },
  redirect: {
    // keep the legacy SPA deep-link working
    '/veilcipher/login': '/admin/login',
  },
  build: {
    inlineStyleFiles: true,
  },
});
