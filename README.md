# Trick Theology — Astro Edition

A complete Astro 5 rebuild of [tricktheology.com](https://tricktheology.com),
engineered for **Cloudflare Pages** with a glossy, modern UI, full dark/light
mode, and a recreated CMS.

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                    Astro 5 (output: "server")               │
│  ┌──────────────┐   ┌──────────────────┐   ┌──────────────┐ │
│  │ Public pages │   │  Admin dashboard │   │   API routes │ │
│  │ (SSR, static│   │  /admin/* (auth- │   │  /api/cms    │ │
│  │  + data)     │   │  gated)          │   │  /api/contact│ │
│  └──────┬───────┘   └────────┬─────────┘   │  /api/admin  │ │
│         │                     │             └──────┬───────┘ │
│  ┌──────▼─────────────────────▼───────────────────▼───────┐ │
│  │  CMS layer                                              │ │
│  │  • Content collections (Blog, Podcasts, Books, Merch,  │ │
│  │    Contact inbox, Comments, Pages) = the "post types"  │ │
│  │  • Cloudflare KV overlay (CMS_KV) = live edits         │ │
│  │  • No KV? → read-only "Export mode" (download changes) │ │
│  └─────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

- **CMS post types** (from `src/content/config.ts`, mirroring the original
  localStorage keys `tt_posts`, `tt_podcasts`, `tt_books`, `tt_merch`,
  `tt_comments`, `tt_admin_config`, `tt_pages`):
  | Collection | Original key | Post type fields |
  |---|---|---|
  | `posts` | `tt_posts` | title, excerpt, category, image, date, tags, body (markdown) |
  | `podcasts` | `tt_podcasts` | title, description, episodeNumber, duration, embedUrl, platform, guest, thumbnail |
  | `books` | `tt_books` | title, subtitle, description, image, buyLink, platform |
  | `merch` | `tt_merch` | title, description, image, link, platform |
  | `contact` | (new inbox) | name, email, subject, message, source, status |
  | `comments` | `tt_comments` | postId, user, text, status (approved/pending) |
  | `pages` | `tt_pages` | title, slug, seoExcerpt, featuredImage, content |

## Getting started

```bash
npm install
npm run dev        # local dev (http://localhost:4321)
npm run build      # build to dist/ (Cloudflare worker bundle)
npm run preview    # preview the SSR build locally
```

Admin: `http://localhost:4321/admin/login`
Default credentials: `admin@gmail.com` / `veilcipher`
(override with `ADMIN_EMAIL`, `ADMIN_PASSWORD` env vars — see `.env.example`).

## Local dev note: workerd & CPU requirements

The `@astrojs/cloudflare` adapter's dev platform proxy spawns the native
`workerd` binary (which bundles V8). V8's x86-64 baseline needs
SSE4.x / POPCNT / AVX-class instructions, so the binary crashes with an
illegal-instruction error on older CPUs (e.g. AMD Athlon II / pre-2010
parts). `astro.config.mjs` probes `workerd --version` on startup:

- probe succeeds → full platform proxy (real KV emulation, `cf` globals)
- probe fails → dev falls back to **Export Mode**: every page and the
  dashboard UI still work; KV-backed CMS *writes* return `503 {mode:'static'}`
  and the dashboard's export-file fallback takes over. Reads are served from
  content collections, so the whole site remains functional.
- `TT_PLATFORM_PROXY=1` / `TT_PLATFORM_PROXY=0` forces either behaviour.

Production deploys to Cloudflare are never affected (the edge runtime is
Cloudflare's own modern workerd).

## Deploying to Cloudflare Pages

1. `npx wrangler pages deploy dist` (or connect the repo in the CF dashboard
   with build command `npm run build` and output `dist`).
2. For a fully editable CMS in production:
   - `npx wrangler kv:namespace create trick-theology-cms`
   - put the printed `id` into `wrangler.jsonc`
   - redeploy. The dashboard automatically switches from **Export Mode**
     to **KV Live Mode** and all CRUD writes persist.

## Dashboard features

- Glassmorphic sidebar + animated gradient-mesh backdrop
- Overview: animated stat counters, engagement line chart, category bar
  chart, activity feed, quick actions
- Full CRUD for every post type (modals, search, filters, duplicate)
- Inbox: contact messages + comment moderation (approve / reject)
- Pages editor, site settings, session & storage status, one-click
  "export all changes as files" fallback when no KV binding is present
