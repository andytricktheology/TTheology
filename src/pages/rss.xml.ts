import type { APIRoute } from 'astro';
import { mergedCollection, kvsFromAstro } from '~/lib/cms';

/** RSS: blog entries + podcast episodes. */
export const GET: APIRoute = async (context) => {
  const kvs = kvsFromAstro(context);
  const [posts, podcasts] = await Promise.all([
    mergedCollection('posts', kvs),
    mergedCollection('podcasts', kvs),
  ]);

  const site = 'https://tricktheology.com';

  const items = [
    ...posts.map((p) => `
    <item>
      <title><![CDATA[${p.title}]]></title>
      <description><![CDATA[${p.excerpt}]]></description>
      <link>${site}/blog/${p.slug}</link>
      <guid isPermaLink="true">${site}/blog/${p.slug}</guid>
      <category>${p.category}</category>
      <pubDate>${new Date(p.date as string).toUTCString()}</pubDate>
    </item>`),
    ...podcasts.map((p) => `
    <item>
      <title><![CDATA[EP ${String(p.episodeNumber ?? 0).padStart(2, '0')} — ${p.title}]]></title>
      <description><![CDATA[${p.description}]]></description>
      <link>${site}/podcast/</link>
      <guid isPermaLink="false">${site}/p/${p.id}</guid>
      <category>Podcast</category>
      <pubDate>${new Date((p.date as string) ?? new Date()).toUTCString()}</pubDate>
    </item>`),
  ].join('\n');

  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Trick Theology | Unlocking Biblical Secrets</title>
    <link>${site}</link>
    <description>Research entries and broadcast episodes from the unsealed network.</description>
    <atom:link href="${site}/rss.xml" rel="self" type="application/rss+xml"/>
    <language>en</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`;

  return new Response(rss, { headers: { 'Content-Type': 'application/rss+xml' } });
};
