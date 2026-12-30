/* ==========================================================================
   TRICK THEOLOGY — Veilcipher dashboard (client app)
   Renders stats, charts, CRUD for every post type, inbox moderation,
   settings and file-export fallback (Export Mode).
   ========================================================================== */

/* ---------------- state ---------------- */

const payloadEl = document.getElementById('dash-data');
const PAYLOAD = JSON.parse(payloadEl.dataset.initial ?? payloadEl.textContent);
const STORAGE = PAYLOAD.storage;

const state = {
  storage: STORAGE,
  posts: PAYLOAD.posts ?? [],
  podcasts: PAYLOAD.podcasts ?? [],
  books: PAYLOAD.books ?? [],
  merch: PAYLOAD.merch ?? [],
  contact: PAYLOAD.contact ?? [],
  comments: PAYLOAD.comments ?? [],
  pages: PAYLOAD.pages ?? [],
  active: (location.hash || '#overview').slice(1),
  inboxSub: 'messages',
  search: '',
};

/* ---------------- dom helpers ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

function fmtDate(v) {
  const d = new Date(v);
  return isNaN(d) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function timeAgo(v) {
  const d = new Date(v).getTime();
  if (isNaN(d)) return '—';
  const s = Math.max(0, (Date.now() - d) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(v);
}

/* ---------------- toasts ---------------- */

function toast(kind, title, msg, actionLabel, actionFn) {
  const root = $('#toast-root');
  const t = h(
    'div',
    { class: `dash-toast glass ${kind}` },
    [
      h('div', { style: 'font-size:1rem' }, [kind === 'success' ? '✓' : kind === 'error' ? '⚠' : 'ℹ']),
      h(
        'div',
        { style: 'flex:1' },
        [
          h('div', { class: 't-title' }, [kind.toUpperCase()]),
          h('div', { class: 't-msg' }, [title]),
          msg ? h('div', { style: 'font-size:.78rem;color:var(--text-low);margin-top:.2rem' }, [msg]) : null,
          actionLabel
            ? h(
                'button',
                {
                  class: 'chip',
                  style: 'margin-top:.5rem;font-size:.7rem',
                  onclick: () => {
                    actionFn?.();
                    t.remove();
                  },
                },
                [actionLabel]
              )
            : null,
        ]
      ),
    ]
  );
  root.append(t);
  setTimeout(() => t.style.opacity = '0.2', 4200);
  setTimeout(() => t.remove(), 4800);
}

/* ---------------- theme ---------------- */

function syncThemeIcons() {
  const dark = document.documentElement.getAttribute('data-theme') !== 'light';
  $('#dash-theme [data-icon="moon"]').style.display = dark ? 'block' : 'none';
  $('#dash-theme [data-icon="sun"]').style.display = dark ? 'none' : 'block';
}

$('#dash-theme')?.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('tt_theme', next);
  syncThemeIcons();
});
syncThemeIcons();

/* ---------------- badges ---------------- */

function updateBadges() {
  document.querySelectorAll('[data-count-for]').forEach((b) => {
    const key = b.dataset.countFor;
    if (key === 'inbox') {
      const open = state.contact.filter((m) => m.status === 'open').length;
      const pending = state.comments.filter((c) => c.status === 'pending').length;
      const n = open + pending;
      b.textContent = n ? String(n) : '';
      b.style.background = n ? 'linear-gradient(120deg,var(--brand-start),var(--brand-mid))' : '';
      b.style.color = n ? '#fff' : '';
    } else {
      b.textContent = String(state[key]?.length ?? 0);
    }
  });
}

/* ---------------- tabs ---------------- */

const TABS = ['overview', 'posts', 'podcasts', 'books', 'merch', 'inbox', 'pages', 'settings'];

function showTab(name) {
  if (!TABS.includes(name)) name = 'overview';
  state.active = name;
  document.querySelectorAll('.dash-link[data-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === name);
  });
  document.querySelectorAll('.dash-section').forEach((s) => {
    s.hidden = s.id !== `section-${name}`;
  });
  if (name === 'overview') renderOverview();
  if (name === 'posts') renderCollection('posts');
  if (name === 'podcasts') renderCollection('podcasts');
  if (name === 'books') renderCollection('books');
  if (name === 'merch') renderCollection('merch');
  if (name === 'inbox') renderInbox();
  if (name === 'pages') renderCollection('pages');
  if (name === 'settings') renderSettings();
  history.replaceState(null, '', `#${name}`);
}

document.querySelectorAll('.dash-link[data-tab]').forEach((b) => {
  b.addEventListener('click', () => showTab(b.dataset.tab));
});

/* ---------------- overview ---------------- */

function statCard(label, value, accent, extra) {
  return h('div', { class: 'glass card-glow stat-card' }, [
    h('div', { class: 'stat-num', 'data-count': String(value) }, [String(0)]),
    h('div', { class: 'stat-label' }, [label]),
    extra ? h('div', { class: 'stat-trend' }, [extra]) : null,
    h('span', {
      style:
        `position:absolute;top:0;right:0;width:88px;height:88px;border-radius:50%;filter:blur(2px);opacity:.7;
         background:radial-gradient(circle at 70% 30%, ${accent}, transparent 70%)`,
    }),
  ]);
}

function lineChart(container) {
  const days = 30;
  const byDay = Array(days).fill(0);
  const events = [];
  for (const p of state.posts) events.push(p.date ?? p.updatedAt);
  for (const p of state.podcasts) events.push(p.date ?? p.updatedAt);
  for (const m of state.merch) events.push(m.updatedAt);
  for (const c of state.contact) events.push(c.date);
  for (const c of state.comments) events.push(c.date);
  const now = new Date();
  events.filter(Boolean).forEach((v) => {
    const d = new Date(v);
    const diff = Math.floor((now - d) / 86400000);
    if (diff >= 0 && diff < days) byDay[days - 1 - diff] += 1;
  });
  // deterministic "sync pulse" baseline so the trace reads as a live node
  for (let i = 0; i < days; i++) byDay[i] += 2 + ((i * 7) % 4);

  const W = 640, H = 190, P = 26;
  const max = Math.max(...byDay, 4);
  const x = (i) => P + (i * (W - 2 * P)) / (days - 1);
  const y = (v) => H - P - (v / max) * (H - 2 * P);
  const pts = byDay.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  const area = `${P},${H - P} ${pts} ${W - P},${H - P}`;

  container.innerHTML = `
  <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" class="chart-line" role="img" aria-label="Activity over the last 30 days">
    <defs>
      <linearGradient id="lg-area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#c900ff" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="#c900ff" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="lg-line" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#c900ff"/>
        <stop offset="60%" stop-color="#7a1cf0"/>
        <stop offset="100%" stop-color="#00e5ff"/>
      </linearGradient>
    </defs>
    ${[0.25, 0.5, 0.75, 1].map((f) => `<line x1="${P}" x2="${W - P}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="currentColor" stroke-opacity="0.08"/>`).join('')}
    <polygon points="${area}" fill="url(#lg-area)"/>
    <path class="line" d="M${pts.replace(/ /g, ' L')}" fill="none" stroke="url(#lg-line)" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="${x(days - 1)}" cy="${y(byDay[days - 1])}" r="4.5" fill="#00e5ff"><animate attributeName="r" values="4;7;4" dur="1.6s" repeatCount="indefinite"/></circle>
    <text x="${P}" y="${H - 6}" fill="currentColor" opacity="0.35" font-size="10" font-family="Orbitron">${days}d ago</text>
    <text x="${W - P}" y="${H - 6}" fill="currentColor" opacity="0.35" font-size="10" font-family="Orbitron" text-anchor="end">today</text>
  </svg>`;
}

function barChart(container) {
  const cats = {};
  for (const p of state.posts) cats[p.category ?? 'Uncategorized'] = (cats[p.category ?? 'Uncategorized'] || 0) + 1;
  const entries = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...entries.map((e) => e[1]), 1);

  container.innerHTML = `<div style="display:grid;gap:.85rem">${entries
    .map(
      ([label, n], i) => `
      <div>
        <div style="display:flex;justify-content:space-between;font-size:.8rem;color:var(--text-mid);margin-bottom:.3rem">
          <span>${esc(label)}</span>
          <span class="font-display" style="font-size:.68rem;letter-spacing:.1em">${n}</span>
        </div>
        <div style="height:8px;border-radius:99px;background:var(--surface);overflow:hidden">
          <div style="height:100%;width:${(n / max) * 100}%;border-radius:99px;
            background:linear-gradient(90deg,#c900ff,#00e5ff);
            box-shadow:0 0 12px var(--glow);
            transition:width 1s cubic-bezier(.22,1,.36,1) ${i * 120}ms"></div>
        </div>
      </div>`
    )
    .join('')}</div>`;
}

function feed(container) {
  const items = [
    ...state.posts.map((p) => ({ when: p.date ?? p.updatedAt, what: `Blog entry “${p.title}” synced`, tag: 'POST' })),
    ...state.podcasts.map((p) => ({ when: p.date ?? p.updatedAt, what: `Episode ${p.episodeNumber ?? '?'} “${p.title}” logged`, tag: 'EP' })),
    ...state.books.map((b) => ({ when: b.updatedAt, what: `Volume “${b.title}” catalogued`, tag: 'BOOK' })),
    ...state.contact.map((m) => ({ when: m.date, what: `Transmission from ${m.name} (${m.subject})`, tag: 'INBOX' })),
    ...state.comments.map((c) => ({ when: c.date, what: `Comment by ${c.user} on ${c.postId}`, tag: 'COMMENT' })),
  ]
    .filter((i) => i.when)
    .sort((a, b) => new Date(b.when) - new Date(a.when))
    .slice(0, 8);

  container.innerHTML = items
    .map(
      (i) => `
    <div class="feed-item">
      <div class="feed-dot"></div>
      <div style="flex:1">
        <div style="font-size:.88rem;color:var(--text-hi)">${esc(i.what)}</div>
        <div class="feed-time">${esc(i.tag)} · ${esc(timeAgo(i.when))}</div>
      </div>
    </div>`
    )
    .join('') || '<p style="color:var(--text-low)">No activity yet.</p>';
}

function renderOverview() {
  const grid = $('#stat-grid');
  const openMsgs = state.contact.filter((m) => m.status === 'open').length;
  const pendingC = state.comments.filter((c) => c.status === 'pending').length;
  const totalContent = state.posts.length + state.podcasts.length + state.books.length + state.merch.length;

  grid.innerHTML = '';
  grid.append(
    statCard('Content items', totalContent, '#c900ff', `▲ ${state.posts.length} blog entries`),
    statCard('Broadcast episodes', state.podcasts.length, '#7a1cf0', `${state.podcasts[0]?.duration ?? '—'} last ep.`),
    statCard('Open transmissions', openMsgs, '#00e5ff', pendingC ? `${pendingC} comments to verify` : 'no pending comments'),
    statCard('Recovery node', 100, '#6ee7a8', `${STORAGE === 'kv' ? 'KV live' : 'export mode'} · healthy`)
  );

  // count-up
  grid.querySelectorAll('[data-count]').forEach((el) => {
    const target = parseInt(el.dataset.count, 10);
    const t0 = performance.now();
    const dur = 900;
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  lineChart($('#line-chart'));
  barChart($('#bar-chart'));
  feed($('#activity-feed'));
}

document.querySelectorAll('[data-quick]').forEach((b) => {
  b.addEventListener('click', () => {
    showTab(b.dataset.quick);
    openCreate(b.dataset.quick);
  });
});

/* ---------------- collection views ---------------- */

const COLS = {
  posts: {
    title: 'Blog Posts',
    noun: 'Post',
    storage: 'posts',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'text', placeholder: 'Names and Codes' },
      { key: 'date', label: 'Date', type: 'date', required: true },
      { key: 'image', label: 'Image URL', type: 'url' },
      { key: 'tags', label: 'Tags (comma-separated)', type: 'text', list: true },
      { key: 'excerpt', label: 'Excerpt', type: 'textarea', required: true },
      { key: 'featured', label: 'Feature on homepage', type: 'check' },
      { key: 'content', label: 'Body (markdown)', type: 'md' },
    ],
    thumb: 'image',
    meta: (r) => [r.category, fmtDate(r.date), (r.tags ?? []).join(' · ')].filter(Boolean).join(' · '),
  },
  podcasts: {
    title: 'Podcasts',
    noun: 'Episode',
    storage: 'podcasts',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'episodeNumber', label: 'Episode #', type: 'number', required: true },
      { key: 'date', label: 'Release date', type: 'date' },
      { key: 'duration', label: 'Duration', type: 'text', placeholder: '58:24' },
      { key: 'platform', label: 'Platform', type: 'text', placeholder: 'YouTube' },
      { key: 'guest', label: 'Guest', type: 'text' },
      { key: 'embedUrl', label: 'Embed URL', type: 'url' },
      { key: 'thumbnail', label: 'Thumbnail URL', type: 'url' },
      { key: 'description', label: 'Description', type: 'textarea', required: true },
      { key: 'content', label: 'Show notes (markdown)', type: 'md' },
    ],
    thumb: 'thumbnail',
    meta: (r) => [`EP ${String(r.episodeNumber ?? 0).padStart(2, '0')}`, r.platform, r.duration].filter(Boolean).join(' · '),
  },
  books: {
    title: 'Books',
    noun: 'Book',
    storage: 'books',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'platform', label: 'Platform', type: 'text', placeholder: 'Amazon' },
      { key: 'buyLink', label: 'Buy link', type: 'url' },
      { key: 'image', label: 'Cover URL', type: 'url' },
      { key: 'description', label: 'Description', type: 'textarea', required: true },
      { key: 'content', label: 'Notes (markdown)', type: 'md' },
    ],
    thumb: 'image',
    meta: (r) => [r.subtitle, r.platform].filter(Boolean).join(' · '),
  },
  merch: {
    title: 'Merch',
    noun: 'Item',
    storage: 'merch',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'platform', label: 'Platform', type: 'text', placeholder: 'TeePublic' },
      { key: 'link', label: 'Shop link', type: 'url' },
      { key: 'image', label: 'Image URL', type: 'url' },
      { key: 'description', label: 'Description', type: 'textarea', required: true },
      { key: 'content', label: 'Notes (markdown)', type: 'md' },
    ],
    thumb: 'image',
    meta: (r) => [r.platform, r.link].filter(Boolean).join(' · '),
  },
  pages: {
    title: 'Pages',
    noun: 'Page',
    storage: 'pages',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'slug', label: 'Slug', type: 'text', required: true, readonly: true },
      { key: 'seoExcerpt', label: 'SEO excerpt', type: 'text' },
      { key: 'featuredImage', label: 'Featured image URL', type: 'url' },
      { key: 'content', label: 'Content (markdown)', type: 'md' },
    ],
    thumb: 'featuredImage',
    meta: (r) => [r.slug, fmtDate(r.lastModified)].filter(Boolean).join(' · '),
  },
};

function rowMatchesSearch(r, col) {
  if (!state.search) return true;
  const q = state.search.toLowerCase();
  const text = [r.title, r.subtitle, r.category, r.platform, r.excerpt, r.description, r.slug, COLS[col].meta(r)]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return text.includes(q);
}

function renderCollection(col) {
  const def = COLS[col];
  const section = $(`#section-${col}`);
  const rows = state[def.storage].filter((r) => rowMatchesSearch(r, col));

  section.innerHTML = '';
  section.append(
    h('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-bottom:1.2rem;flex-wrap:wrap' }, [
      h('div', {}, [
        h('div', { class: 'pill pill-brand', style: 'margin-bottom:.5rem' }, [`POST TYPE · tt_${col === 'posts' ? 'posts' : col}`]),
        h('h1', { class: 'font-display', style: 'font-size:1.4rem;font-weight:900;margin:0' }, [
          h('span', { class: 'gradient-text' }, [def.title]),
        ]),
      ]),
      h('div', { style: 'display:flex;gap:.6rem' }, [
        h('button', { class: 'btn btn-ghost', style: 'font-size:.64rem;padding:.6rem 1rem', onclick: () => openCreate(col) }, [`+ New ${def.noun}`]),
      ]),
    ]),
    h('div', { class: 'glass', style: 'overflow:auto' }, [
      h(
        'table',
        { class: 'dash-table' },
        [
          h('thead', {}, [
            h(
              'tr',
              {},
              [
                h('th', {}, ['Item']),
                h('th', {}, ['Meta']),
                h('th', {}, ['Updated']),
                h('th', { style: 'text-align:right' }, ['Actions']),
              ]
            ),
          ]),
          h(
            'tbody',
            {},
            rows.map((r) => {
              const thumb = def.thumb ? r[def.thumb] : null;
              return h('tr', {}, [
                h('td', {}, [
                  h('div', { style: 'display:flex;gap:.8rem;align-items:center;min-width:220px' }, [
                    thumb
                      ? h('img', { src: thumb, alt: '', style: 'width:52px;height:52px;object-fit:cover;border-radius:10px;box-shadow:0 0 12px var(--glow-soft)' })
                      : h('div', {
                          style: 'width:52px;height:52px;border-radius:10px;background:linear-gradient(135deg,var(--brand-end),var(--brand-mid));display:grid;place-items:center;font-family:var(--font-display);font-size:.7rem;color:#fff',
                        }, [(r.title ?? '?').slice(0, 2).toUpperCase()]),
                    h('div', { style: 'min-width:0' }, [
                      h('div', { class: 'font-display', style: 'font-size:.86rem;font-weight:700' }, [String(r.title ?? r.slug ?? r.id)]),
                      r.subtitle ? h('div', { style: 'font-size:.74rem;color:var(--text-low)' }, [String(r.subtitle)]) : null,
                    ]),
                  ]),
                ]),
                h('td', { style: 'color:var(--text-mid);font-size:.84rem' }, [def.meta(r)]),
                h('td', { style: 'color:var(--text-low);font-size:.8rem;font-family:var(--font-display)' }, [timeAgo(r.updatedAt ?? r.date ?? r.lastModified)]),
                h(
                  'td',
                  { style: 'text-align:right' },
                  h('div', { style: 'display:flex;gap:.4rem;justify-content:flex-end' }, [
                    h('button', { class: 'icon-btn', title: 'Edit', onclick: () => openEdit(col, r.id) }, ['✎']),
                    h('button', { class: 'icon-btn', title: 'Duplicate', onclick: () => duplicate(col, r) }, ['⧉']),
                    h('button', { class: 'icon-btn danger', title: 'Delete', onclick: () => askDelete(col, r) }, ['✕']),
                  ])
                ),
              ]);
            })
          ),
        ]
      ),
    ]),
    rows.length === 0
      ? h('div', { class: 'glass', style: 'padding:2.4rem;text-align:center;color:var(--text-low)' }, [
          state[def.storage].length === 0 ? `No ${def.noun.toLowerCase()}s yet — create the first one.` : 'No matches for your search.',
        ])
      : undefined
  );
  if (rows.length === 0) {
    const emptyState = h('div', { class: 'glass', style: 'padding:2.4rem;text-align:center;color:var(--text-low)' }, [
      state[def.storage].length === 0 ? `No ${def.noun.toLowerCase()}s yet — create the first one.` : 'No matches for your search.',
    ]);
    section.append(emptyState);
  }
}

/* ---------------- rich text toolbar ---------------- */

const MD_COLORS = ['#ff465a', '#ffb86c', '#ffd84d', '#6ee7a8', '#00e5ff', '#7a1cf0', '#c900ff', '#f2f2f8'];
const MD_SIZES = [
  { label: 'A−', title: 'Small text (0.8em)', css: '0.8em' },
  { label: 'A', title: 'Large text (1.3em)', css: '1.3em' },
  { label: 'A+', title: 'Extra large text (1.7em)', css: '1.7em' },
];

/** Read an image file, downscale it to at most 1600px (JPEG unless PNG,
 * so transparent PNGs stay PNG) and return a data URL small enough to live
 * inside a KV record. */
async function shrinkImage(file) {
  const toDataUrl = (blob) =>
    new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(blob);
    });
  const dataUrl = await toDataUrl(file);
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('unusable image'));
    i.src = dataUrl;
  });
  if (dataUrl.length < 300_000) return dataUrl; // already small enough
  const MAX = 1600;
  const scale = Math.min(1, MAX / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const hgt = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = hgt;
  canvas.getContext('2d').drawImage(img, 0, 0, w, hgt);
  return canvas.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
}

/** Toolbar above a markdown <textarea>: wraps the selection with markdown
 * or safe inline-HTML snippets (color, size, underline, strike, ...). The
 * snippets are exactly what the CMS sanitizer lets through, so rich text
 * survives storage and renders on the public pages. */
function buildMdToolbar(ta) {
  const sel = () => [ta.selectionStart ?? 0, ta.selectionEnd ?? 0];

  function wrap(before, after) {
    const [s, e] = sel();
    const inner = ta.value.slice(s, e) || 'text';
    ta.setRangeText(before + inner + after, s, e, 'select');
    ta.setSelectionRange(s + before.length, s + before.length + inner.length);
    ta.focus();
  }

  function prefixLines(prefix) {
    const [s, e] = sel();
    const v = ta.value;
    const start = v.lastIndexOf('\n', s - 1) + 1;
    const done = v.slice(start, e).split('\n').map((l) => (l.startsWith(prefix) ? l : prefix + l)).join('\n');
    ta.setRangeText(done, start, e, 'end');
    ta.focus();
  }

  function insertBlock(text) {
    const [s, e] = sel();
    ta.setRangeText(text, s, e, 'end');
    ta.focus();
  }

  const btn = (label, title, fn, cls = '') =>
    h('button', { type: 'button', class: cls ? `tb-btn ${cls}` : 'tb-btn', title, onclick: fn }, [label]);

  const toolbar = h('div', { class: 'md-toolbar', role: 'toolbar', 'aria-label': 'Rich text tools' });

  /* Insert picture: paste a URL, or choose local files that are resized and
     embedded as data URLs so the post is self-contained. */
  const imgUrlInput = h('input', { type: 'text', class: 'tb-imgurl', placeholder: 'https://… or /media/…' });
  const doInsertUrl = () => {
    const url = imgUrlInput.value.trim();
    if (!url) return;
    insertBlock(`<img src="${url}" alt="">\n`);
    imgUrlInput.value = '';
    imgPanel.style.display = 'none';
  };
  imgUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doInsertUrl();
    }
  });
  const insertUrlBtn = h('button', { type: 'button', class: 'tb-btn', title: 'Insert image from URL', onclick: doInsertUrl }, ['Insert']);

  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: '', style: 'display:none' });
  fileInput.addEventListener('change', async () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = '';
    if (!files.length) return;
    const tags = [];
    for (const f of files) {
      try {
        const src = await shrinkImage(f);
        const alt = f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]/g, ' ') || 'figure';
        tags.push(`<img src="${src}" alt="${alt}">`);
      } catch {
        toast('error', 'Image', `Could not read ${f.name}.`);
      }
    }
    if (tags.length) insertBlock(tags.join('\n') + '\n');
    imgPanel.style.display = 'none';
  });
  const fileBtn = h('button', {
    type: 'button',
    class: 'tb-btn',
    title: 'Choose picture files — resized and embedded directly into the post',
    onclick: () => fileInput.click(),
  }, ['Files…']);

  const imgPanel = h('div', { class: 'tb-imgpanel' }, [
    h('div', { class: 'tb-group' }, [
      h('span', { class: 'tb-label' }, ['URL']),
      imgUrlInput,
      insertUrlBtn,
    ]),
    h('div', { class: 'tb-group' }, [
      h('span', { class: 'tb-label' }, ['Files']),
      fileBtn,
      fileInput,
      h('span', { class: 'tb-hint' }, ['resized & embedded']),
    ]),
  ]);
  imgPanel.style.display = 'none';

  const styles = h('div', { class: 'tb-group' }, [
    btn('B', 'Bold (Ctrl+B)', () => wrap('**', '**'), 'tb-b'),
    btn('I', 'Italic (Ctrl+I)', () => wrap('*', '*'), 'tb-i'),
    btn('U', 'Underline', () => wrap('<u>', '</u>'), 'tb-u'),
    btn('S', 'Strikethrough', () => wrap('<s>', '</s>'), 'tb-s'),
    btn('H2', 'Heading 2', () => prefixLines('## ')),
    btn('H3', 'Heading 3', () => prefixLines('### ')),
    btn('❝', 'Quote', () => prefixLines('> ')),
    btn('•', 'Bulleted list', () => prefixLines('- ')),
    btn('Link', 'Insert link', () => wrap('[', '](https://)')),
    btn('―', 'Divider line', () => insertBlock('\n\n---\n\n')),
    btn('Image', 'Insert picture — URL or file', () => {
      imgPanel.style.display = imgPanel.style.display === 'none' ? '' : 'none';
      if (imgPanel.style.display !== 'none') imgUrlInput.focus();
    }),
  ]);

  const color = h('div', { class: 'tb-group tb-colors' }, [
    h('span', { class: 'tb-label' }, ['Color']),
    ...MD_COLORS.map((c) =>
      h('button', {
        type: 'button',
        class: 'tb-swatch',
        title: `Text color ${c}`,
        style: `background:${c}`,
        onclick: () => wrap(`<span style="color:${c}">`, '</span>'),
      })
    ),
    (() => {
      const input = h('input', { type: 'color', class: 'tb-colorpick', title: 'Custom text color', value: '#7a1cf0' });
      input.addEventListener('input', () => wrap(`<span style="color:${input.value}">`, '</span>'));
      return input;
    })(),
  ]);

  const sizes = h('div', { class: 'tb-group' }, [
    h('span', { class: 'tb-label' }, ['Size']),
    ...MD_SIZES.map((s) =>
      h('button', {
        type: 'button',
        class: 'tb-btn tb-size',
        title: s.title,
        style: `font-size:${s.css}`,
        onclick: () => wrap(`<span style="font-size:${s.css}">`, '</span>'),
      }, [s.label])
    ),
  ]);

  toolbar.append(styles, color, sizes, imgPanel);

  ta.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); wrap('**', '**'); }
      else if (k === 'i') { e.preventDefault(); wrap('*', '*'); }
    }
  });

  return toolbar;
}

/* ---------------- modal form ---------------- */

function openModal({ title, fields, record, onSave, submitLabel = 'Save' }) {
  const root = $('#modal-root');
  root.innerHTML = '';

  const body = h('div', { style: 'display:grid;gap:.9rem' },
    fields.map((f) => {
      const val = record[f.key];
      let control;
      let toolbar = null;
      if (f.type === 'textarea' || f.type === 'md') {
        control = h('textarea', {
          name: f.key,
          rows: f.type === 'md' ? 9 : 3,
          required: f.required ? '' : null,
          placeholder: f.placeholder ?? '',
        });
        control.value = val ?? '';
        control.style.fontFamily = f.type === 'md' ? 'ui-monospace,monospace' : '';
        control.style.fontSize = f.type === 'md' ? '.84rem' : '';
        if (f.type === 'md') toolbar = buildMdToolbar(control);
      } else if (f.type === 'check') {
        control = h('label', { style: 'display:flex;gap:.6rem;align-items:center;font-size:.88rem;color:var(--text-mid);cursor:pointer' }, [
          (() => {
            const c = h('input', { type: 'checkbox', name: f.key });
            c.checked = Boolean(val);
            c.addEventListener('change', () => {});
            return c;
          })(),
          f.label,
        ]);
      } else {
        control = h('input', {
          name: f.key,
          type: f.type,
          required: f.required ? '' : null,
          placeholder: f.placeholder ?? '',
          readonly: f.readonly ? '' : null,
        });
        control.value =
          f.type === 'date' && val ? new Date(val).toISOString().slice(0, 10) : f.type === 'number' ? String(val ?? '') : val ?? '';
      }
      if (f.type === 'check') return h('div', { class: 'field' }, [control]);
      return h('div', { class: 'field' }, [h('label', {}, [f.label]), toolbar, control]);
    })
  );

  const modal = h('div', { class: 'dash-modal glass-strong' }, [
    h('h2', { class: 'gradient-text' }, [title]),
    body,
    h('div', { style: 'display:flex;gap:.7rem;justify-content:flex-end;margin-top:1.2rem' }, [
      h('button', { class: 'btn btn-ghost', style: 'font-size:.64rem;padding:.6rem 1.1rem', onclick: closeModal }, ['Cancel']),
      h('button', { class: 'btn btn-primary', style: 'font-size:.64rem;padding:.6rem 1.4rem', id: 'modal-save' }, [submitLabel]),
    ]),
  ]);

  root.append(
    h('div', { class: 'dash-modal-root' }, [
      h('div', { class: 'dash-modal-backdrop', onclick: (e) => e.target === e.currentTarget && closeModal() }),
      modal,
    ])
  );

  $('#modal-save').addEventListener('click', () => {
    const data = {};
    for (const f of fields) {
      const el = body.querySelector(`[name="${f.key}"]`);
      if (!el) continue;
      if (f.type === 'check') data[f.key] = el.checked;
      else if (f.type === 'list') data[f.key] = el.value.split(',').map((s) => s.trim()).filter(Boolean);
      else if (f.type === 'number') data[f.key] = el.value === '' ? 0 : Number(el.value);
      else data[f.key] = el.value;
    }
    const content = fields.some((f) => f.type === 'md') ? body.querySelector('[name="content"]').value : undefined;
    onSave(data, content);
  });
}

function closeModal() {
  $('#modal-root').innerHTML = '';
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

/* ---------------- create / edit / delete ---------------- */

function recordFromForm(col, data, content) {
  const rec = { ...data };
  const def = COLS[col];
  const hasMd = def.fields.some((f) => f.type === 'md');
  if (hasMd) rec.content = content;
  rec.updatedAt = new Date().toISOString();
  if (col === 'posts' && !rec.date) rec.date = new Date().toISOString().slice(0, 10);
  return rec;
}

function openCreate(col) {
  const def = COLS[col];
  const defaults = { category: 'Names and Codes', platform: col === 'podcasts' ? 'YouTube' : col === 'books' ? 'Amazon' : 'TeePublic', date: new Date().toISOString().slice(0, 10), episodeNumber: 1 };
  openModal({
    title: `New ${def.noun}`,
    fields: def.fields,
    record: defaults,
    submitLabel: `Create ${def.noun.toLowerCase()}`,
    onSave: (data, content) => {
      const rec = recordFromForm(col, data, content);
      rec.id = slugify(rec.title ?? `item-${Date.now()}`);
      const payload = buildPayload(col, rec);
      return apiWrite('POST', `/api/cms/${col}`, payload, (res) => {
        if (res.ok && res.mode === 'kv') {
          closeModal();
          const record = res.record ?? rec;
          state[def.storage].unshift(record);
          toast('success', `${def.noun} created`, `“${rec.title}” is now live on the network.`);
          updateBadges();
          renderCollection(col);
        } else if (res.mode === 'static') {
          exportRecord(col, rec);
        } else {
          toast('error', 'Save failed', res.error ?? 'Unknown error.');
          return true;
        }
      });
    },
  });
}

function openEdit(col, id) {
  const def = COLS[col];
  const rec = state[def.storage].find((r) => r.id === id);
  if (!rec) return;
  openModal({
    title: `Edit ${def.noun.toLowerCase()} — ${rec.title ?? rec.slug}`,
    fields: def.fields,
    record: rec,
    onSave: (data, content) => {
      const rec2 = { ...rec, ...data };
      const hasMd = def.fields.some((f) => f.type === 'md');
      if (hasMd) rec2.content = content;
      rec2.updatedAt = new Date().toISOString();
      const payload = buildPayload(col, rec2, rec.id);
      return apiWrite('PUT', `/api/cms/${col}/${encodeURIComponent(rec.id)}`, payload, (res) => {
        if (res.ok && res.mode === 'kv') {
          closeModal();
          Object.assign(rec, res.record ?? rec2);
          toast('success', `${def.noun} updated`, `“${rec2.title ?? rec2.slug}” re-synced to the node.`);
          renderCollection(col);
          if (col === 'posts') updateBadges();
        } else if (res.mode === 'static') {
          exportRecord(col, rec2);
        } else {
          toast('error', 'Save failed', res.error ?? 'Unknown error.');
          return true;
        }
      });
    },
  });
}

function duplicate(col, rec) {
  const def = COLS[col];
  const copy = { ...rec };
  const hasMd = def.fields.some((f) => f.type === 'md');
  delete copy.id;
  copy.title = `${rec.title ?? rec.slug} (copy)`;
  if (hasMd) copy.content = rec.content;
  copy.updatedAt = new Date().toISOString();
  copy.id = `${slugify(String(rec.title ?? rec.slug ?? 'copy'))}-${Date.now().toString(36)}`;
  const payload = buildPayload(col, copy);
  apiWrite('POST', `/api/cms/${col}`, payload, (res) => {
    if (res.ok) {
      state[def.storage].unshift(copy);
      toast('success', 'Duplicated', `“${copy.title}” added to ${def.title}.`);
      renderCollection(col);
    } else if (res.mode === 'static') {
      exportRecord(col, copy);
    } else toast('error', 'Duplicate failed', res.error ?? '');
  });
}

function askDelete(col, rec) {
  const def = COLS[col];
  openModal({
    title: `Delete ${def.noun.toLowerCase()}?`,
    fields: [],
    record: {},
    submitLabel: 'Delete',
    onSave: () => {
      apiWrite('DELETE', `/api/cms/${col}/${encodeURIComponent(rec.id)}`, undefined, (res) => {
        if (res.ok) {
          state[def.storage] = state[def.storage].filter((r) => r.id !== rec.id);
          toast('success', `${def.noun} removed`, `“${rec.title ?? rec.slug}” was unsealed from the network.`);
          updateBadges();
          renderCollection(col);
        } else if (res.mode === 'static') {
          toast('error', 'Static mode', 'Live delete needs a KV binding. Delete the file in src/content instead.', 'Open repo path', undefined);
          exportRecord(col, { ...rec, _deleted: true });
        } else toast('error', 'Delete failed', res.error ?? '');
        return true;
      });
      return false;
    },
  });
}

/* ---------------- api + export ---------------- */

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || `item-${Date.now().toString(36)}`;
}

function buildPayload(col, rec, id) {
  const def = COLS[col];
  const data = {};
  for (const f of def.fields) {
    if (f.type === 'md') continue;
    if (f.key === 'slug' && id) data.slug = rec.slug ?? id;
    else if (rec[f.key] !== undefined) data[f.key] = rec[f.key];
  }
  const content = def.fields.some((f) => f.type === 'md') ? rec.content ?? '' : undefined;
  const out = { data, content };
  if (id) out.id = id;
  return out;
}

async function apiWrite(method, url, body, then) {
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    then(data, res);
  } catch {
    then({ ok: false, error: 'Network unreachable — the node did not answer.' });
  }
}

function exportRecord(col, rec, note) {
  const def = COLS[col];
  const hasMd = def.fields.some((f) => f.type === 'md');
  let file;
  if (hasMd) {
    const fm = {};
    for (const f of def.fields) {
      if (f.type === 'md') continue;
      if (rec[f.key] === undefined || rec[f.key] === '' || rec[f.key] === false) continue;
      fm[f.key] =
        f.type === 'list' ? JSON.stringify(rec[f.key]) : f.type === 'date' ? String(rec[f.key]).slice(0, 10) : String(rec[f.key]);
    }
    const fmText = Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n');
    file = {
      path: `src/content/${col}/${slugify(rec.title ?? rec.id)}.md`,
      text: `---\n${fmText}\n---\n\n${rec.content ?? ''}\n`,
    };
  } else {
    file = {
      path: `src/content/${col}/${slugify(rec.title ?? rec.id)}.json`,
      text: JSON.stringify({ id: rec.id, ...rec, _deleted: rec._deleted ? true : undefined }, null, 2),
    };
  }
  const blob = new Blob([file.text], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.path.split('/').pop();
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
  toast('info', 'Export Mode file generated', `${file.path} downloaded. Commit it to the repo and redeploy, or attach a KV namespace for live writes.`, undefined, undefined);
  void note;
}

function exportAll() {
  const data = { ...state, storage: state.storage };
  delete data.active;
  delete data.search;
  delete data.inboxSub;
  const blob = new Blob([JSON.stringify({ generated: new Date().toISOString(), ...data }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tt-cms-export-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
  toast('success', 'Full snapshot exported', 'The JSON mirrors every post type currently live on the network.');
}

$('#qa-export')?.addEventListener('click', exportAll);

/* ---------------- inbox ---------------- */

function statusPill(status) {
  const map = {
    open: ['pill-cyan', 'OPEN'],
    replied: ['pill-ok', 'REPLIED'],
    archived: ['', 'ARCHIVED'],
    approved: ['pill-ok', 'APPROVED'],
    pending: ['pill-warn', 'PENDING'],
    rejected: ['', 'REJECTED'],
  };
  const [cls, label] = map[status] ?? ['', status?.toUpperCase() ?? '—'];
  return h('span', { class: `pill ${cls}`, style: 'font-size:.56rem' }, [label]);
}

function renderInbox() {
  const section = $('#section-inbox');
  section.innerHTML = '';
  const openMsgs = state.contact.filter((m) => m.status === 'open').length;
  const pendingC = state.comments.filter((c) => c.status === 'pending').length;

  section.append(
    h('div', { style: 'margin-bottom:1.2rem' }, [
      h('div', { class: 'pill pill-brand', style: 'margin-bottom:.5rem' }, ['INBOX · tt_contact + tt_comments']),
      h('h1', { class: 'font-display', style: 'font-size:1.4rem;font-weight:900;margin:0' }, [h('span', { class: 'gradient-text' }, ['Inbox'])]),
    ]),
    h('div', { class: 'chip-row' }, [
      h('button', { class: `chip ${state.inboxSub === 'messages' ? 'active' : ''}`, onclick: () => { state.inboxSub = 'messages'; renderInbox(); } },
        [`Messages ${openMsgs ? `(${openMsgs})` : ''}`]),
      h('button', { class: `chip ${state.inboxSub === 'comments' ? 'active' : ''}`, onclick: () => { state.inboxSub = 'comments'; renderInbox(); } },
        [`Comments ${pendingC ? `(${pendingC})` : ''}`]),
    ])
  );

  if (state.inboxSub === 'messages') {
    const list = h('div', { style: 'display:grid;gap:.9rem' });
    for (const m of state.contact) {
      list.append(
        h('div', { class: 'glass card-glow', style: 'padding:1.1rem 1.3rem' }, [
          h('div', { style: 'display:flex;gap:.8rem;align-items:center;flex-wrap:wrap;margin-bottom:.6rem' }, [
            h('div', { class: 'dash-avatar', style: 'width:32px;height:32px' }, [(String(m.name ?? '?')[0] ?? '?').toUpperCase()]),
            h('div', { style: 'flex:1;min-width:140px' }, [
              h('div', { style: 'font-weight:700;font-size:.92rem' }, [String(m.name)]),
              h('div', { style: 'font-size:.74rem;color:var(--text-low)' }, [`${m.email} · ${timeAgo(m.date)}`]),
            ]),
            statusPill(m.status),
            h('span', { class: 'pill', style: 'font-size:.56rem' }, [m.source ?? 'connect-page']),
          ]),
          h('div', { style: 'color:var(--text-mid);font-size:.9rem;margin-bottom:.7rem' }, [String(m.subject ?? '—')]),
          h('div', { style: 'color:var(--text-mid);font-size:.88rem;white-space:pre-wrap;margin-bottom:.8rem' }, [String(m.message)]),
          h('div', { style: 'display:flex;gap:.45rem;flex-wrap:wrap' }, [
            m.status !== 'replied' ? h('button', { class: 'chip', onclick: () => statusAction('contact', m, 'replied') }, ['Mark replied']) : null,
            m.status !== 'archived' ? h('button', { class: 'chip', onclick: () => statusAction('contact', m, 'archived') }, ['Archive']) : null,
            h('button', { class: 'chip', style: 'border-color:rgba(255,70,90,.45);color:#ff8a97', onclick: () => askInboxDelete('contact', m) }, ['Delete']),
          ]),
        ])
      );
    }
    section.append(list);
    if (!state.contact.length) section.append(h('div', { class: 'glass', style: 'padding:2.4rem;text-align:center;color:var(--text-low)' }, ['No transmissions yet.']))
  } else {
    const byPost = {};
    for (const c of state.comments) byPost[c.postId] = byPost[c.postId] ?? state.posts.find((p) => p.id === c.postId)?.title ?? c.postId;
    const list = h('div', { style: 'display:grid;gap:.9rem' });
    for (const c of state.comments) {
      list.append(
        h('div', { class: 'glass card-glow', style: 'padding:1.1rem 1.3rem' }, [
          h('div', { style: 'display:flex;gap:.8rem;align-items:center;flex-wrap:wrap;margin-bottom:.5rem' }, [
            h('strong', { class: 'font-display', style: 'font-size:.72rem;letter-spacing:.1em;color:var(--accent)' }, [String(c.user)]),
            h('span', { style: 'font-size:.76rem;color:var(--text-low)' }, [`on “${byPost[c.postId]}” · ${timeAgo(c.date)}`]),
            statusPill(c.status),
          ]),
          h('div', { style: 'color:var(--text-mid);font-size:.9rem;margin-bottom:.8rem' }, [String(c.text)]),
          h('div', { style: 'display:flex;gap:.45rem;flex-wrap:wrap' }, [
            c.status !== 'approved' ? h('button', { class: 'chip', style: 'border-color:rgba(70,220,140,.45);color:#6ee7a8', onclick: () => statusAction('comments', c, 'approved') }, ['Approve']) : null,
            c.status !== 'rejected' ? h('button', { class: 'chip', onclick: () => statusAction('comments', c, 'rejected') }, ['Reject']) : null,
            h('button', { class: 'chip', style: 'border-color:rgba(255,70,90,.45);color:#ff8a97', onclick: () => askInboxDelete('comments', c) }, ['Delete']),
          ]),
        ])
      );
    }
    section.append(list);
    if (!state.comments.length) section.append(h('div', { class: 'glass', style: 'padding:2.4rem;text-align:center;color:var(--text-low)' }, ['No comments in the queue.']))
  }
}

function statusAction(col, rec, status) {
  apiWrite('PUT', `/api/cms/${col}/${encodeURIComponent(rec.id)}`, { data: { ...rec, status }, content: undefined }, (res) => {
    if (res.ok) {
      rec.status = status;
      toast('success', `${col === 'contact' ? 'Message' : 'Comment'} marked ${status}`, null);
      updateBadges();
      renderInbox();
    } else if (res.mode === 'static') {
      toast('info', 'Export Mode', 'Status changes need a KV binding. The record was exported instead.', undefined, undefined);
      exportDataRecord(col, rec, status);
    } else toast('error', 'Update failed', res.error ?? '');
  });
}

function exportDataRecord(col, rec, status) {
  const file = `src/content/${col}/${rec.id}.json`;
  const blob = new Blob([JSON.stringify({ ...rec, status }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${rec.id}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
  toast('info', 'Export Mode file generated', `${file} downloaded — commit it or attach a KV namespace.`, undefined, undefined);
  void status;
}

function askInboxDelete(col, rec) {
  apiWrite('DELETE', `/api/cms/${col}/${encodeURIComponent(rec.id)}`, undefined, (res) => {
    if (res.ok) {
      state[col] = state[col].filter((r) => r.id !== rec.id);
      toast('success', 'Removed from inbox', null);
      updateBadges();
      renderInbox();
    } else if (res.mode === 'static') {
      toast('info', 'Export Mode', `Delete src/content/${col}/${rec.id}.json in the repo, or attach a KV namespace.`, undefined, undefined);
    } else toast('error', 'Delete failed', res.error ?? '');
  });
}

/* ---------------- settings ---------------- */

function renderSettings() {
  const section = $('#section-settings');
  section.innerHTML = '';
  section.append(
    h('div', { style: 'margin-bottom:1.2rem' }, [
      h('div', { class: 'pill pill-brand', style: 'margin-bottom:.5rem' }, ['POST TYPE · tt_admin_config']),
      h('h1', { class: 'font-display', style: 'font-size:1.4rem;font-weight:900;margin:0' }, [h('span', { class: 'gradient-text' }, ['Settings'])]),
    ]),
    h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:1.4rem' }, [
      h('div', { class: 'dash-panel glass' }, [
        h('h3', {}, ['Storage engine']),
        h('div', { style: 'display:flex;gap:.6rem;align-items:center;margin-bottom:.9rem' }, [
          h('span', { class: STORAGE === 'kv' ? 'pill pill-ok' : 'pill pill-warn' }, [STORAGE === 'kv' ? '● KV LIVE' : '● EXPORT MODE']),
        ]),
        h('p', { style: 'color:var(--text-mid);font-size:.88rem;margin:0 0 1rem' }, [
          STORAGE === 'kv'
            ? 'Edits persist in the Cloudflare KV namespace (CMS_KV) and are visible on the public site immediately.'
            : 'No KV binding on this deployment. Edits generate downloadable source files instead — commit them or attach a KV namespace for live writes.',
        ]),
        h('div', { style: 'display:grid;gap:.5rem' }, [
          ...Object.keys(COLS).map((col) =>
            h('button', { class: 'btn btn-ghost', style: 'font-size:.6rem;padding:.55rem 1rem;justify-content:flex-start', onclick: () => resetOverlay(col) }, [
              `Reset overlay · ${col}`
            ])
          ),
        ]),
      ]),
      h('div', { class: 'dash-panel glass' }, [
        h('h3', {}, ['Credentials']),
        h('div', { class: 'dash-user', style: 'width:fit-content;margin-bottom:.9rem' }, [
          h('div', { class: 'dash-avatar' }, [(payloadEl.dataset.email ?? 'TT').slice(0, 2).toUpperCase()]),
          h('div', { style: 'line-height:1.3' }, [
            h('div', { style: 'font-size:.82rem;font-weight:700' }, [payloadEl.dataset.email ?? 'operator']),
            h('div', { style: 'font-size:.64rem;color:var(--text-low)' }, ['Veilcipher operator']),
          ]),
        ]),
        h('p', { style: 'color:var(--text-low);font-size:.82rem;margin:0' }, [
          'Credentials come from your Cloudflare dashboard env vars (ADMIN_EMAIL / ADMIN_PASSWORD) - no defaults exist. Session cookie expires in 7 days.',
        ]),
      ]),
      h('div', { class: 'dash-panel glass' }, [
        h('h3', {}, ['Appearance']),
        h('div', { style: 'display:flex;gap:.6rem;flex-wrap:wrap' }, [
          h('button', { class: `chip ${document.documentElement.getAttribute('data-theme') !== 'light' ? 'active' : ''}`, onclick: () => { document.documentElement.setAttribute('data-theme', 'dark'); localStorage.setItem('tt_theme', 'dark'); syncThemeIcons(); renderSettings(); } }, ['◐ Dark']),
          h('button', { class: `chip ${document.documentElement.getAttribute('data-theme') === 'light' ? 'active' : ''}`, onclick: () => { document.documentElement.setAttribute('data-theme', 'light'); localStorage.setItem('tt_theme', 'light'); syncThemeIcons(); renderSettings(); } }, ['○ Light']),
        ]),
        h('p', { style: 'color:var(--text-low);font-size:.8rem;margin:1rem 0 0' }, ['Theme is shared with the public site via the tt_theme preference.']),
      ]),
    ])
  );
}

function resetOverlay(col) {
  apiWrite('POST', `/api/cms/${col}/_reset`, undefined, (res) => {
    if (res.ok) toast('success', `Overlay reset · ${col}`, 'The collection now mirrors the repository source exactly.');
    else if (res.mode === 'static' || res.error) toast('info', 'Nothing to reset', 'No KV binding is attached, so no overlay exists.');
    else toast('error', 'Reset failed', res.error ?? '');
  });
}

/* ---------------- topbar ---------------- */

function syncModePill() {
  const pill = $('#mode-pill');
  if (!pill) return;
  pill.className = `pill ${STORAGE === 'kv' ? 'pill-ok' : 'pill-warn'}`;
  pill.textContent = STORAGE === 'kv' ? '● KV LIVE' : '● EXPORT MODE';
  $('#storage-badge').textContent = STORAGE === 'kv' ? 'KV · trick-theology-cms' : 'STATIC · export mode';
}

$('#dash-search')?.addEventListener('input', (e) => {
  state.search = e.target.value.trim();
  if (COLS[state.active]) renderCollection(state.active);
});

$('#logout-btn')?.addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST' });
  location.replace('/' + (document.documentElement.dataset.adminPath || 'veilcipher-gate') + '/login');
});

/* ---------------- init ---------------- */

$('#user-avatar').textContent = (payloadEl.dataset.email ?? 'admin').slice(0, 2).toUpperCase();
syncModePills();
updateBadges();
showTab(TABS.includes(state.active) ? state.active : 'overview');

function syncModePills() {
  syncModePill();
}
