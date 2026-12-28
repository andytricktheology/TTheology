// Run after `astro build` (see package.json "build" script).
//
// The @astrojs/cloudflare adapter emits the server worker at dist/_worker.js.
// When deploying via `wrangler deploy` with the `assets` config (directory
// dist), wrangler refuses to upload _worker.js as a public static asset.
// Writing dist/.assetsignore keeps the server code out of the asset bundle.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)); // <project>/scripts
const root = resolve(here, '..'); // <project>
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });
writeFileSync(join(dist, '.assetsignore'), '_worker.js\n');
console.log('[build] wrote dist/.assetsignore (excludes _worker.js from static assets)');
