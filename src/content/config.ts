import { defineCollection, z } from 'astro:content';

/**
 * Trick Theology CMS — content collection schemas.
 *
 * These are the "post types" of the recreated CMS. They mirror the
 * original site's data models (localStorage keys tt_posts, tt_podcasts,
 * tt_books, tt_merch, tt_comments, tt_pages, tt_admin_config).
 */

const posts = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    excerpt: z.string(),
    category: z.string().default('Names and Codes'),
    image: z.string().optional(),
    date: z.coerce.date(),
    tags: z.array(z.string()).default([]),
    featured: z.boolean().default(false),
  }),
});

const podcasts = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    description: z.string(),
    thumbnail: z.string().optional(),
    episodeNumber: z.number().default(1),
    duration: z.string().optional(),
    embedUrl: z.string().optional(),
    platform: z.string().default('YouTube'),
    guest: z.string().optional(),
    date: z.coerce.date(),
  }),
});

const books = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    subtitle: z.string().default(''),
    description: z.string(),
    image: z.string().optional(),
    buyLink: z.string().optional(),
    platform: z.string().default('Amazon'),
  }),
});

const merch = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    description: z.string(),
    image: z.string().optional(),
    link: z.string().optional(),
    platform: z.string().default('TeePublic'),
  }),
});

/* Contact inbox — submissions arrive via POST /api/contact; the seed file
   keeps the type discoverable and gives the dashboard something to show. */
const contact = defineCollection({
  type: 'data',
  schema: z.object({
    name: z.string(),
    email: z.string().email(),
    subject: z.string().default('General'),
    message: z.string(),
    source: z.string().default('connect-page'),
    status: z.enum(['open', 'replied', 'archived']).default('open'),
    date: z.string(),
  }),
});

/* Reader comments (original tt_comments) — moderated from the dashboard. */
const comments = defineCollection({
  type: 'data',
  schema: z.object({
    postId: z.string(),
    user: z.string(),
    text: z.string(),
    status: z.enum(['approved', 'pending', 'rejected']).default('approved'),
    date: z.string(),
  }),
});

/* Static pages (original tt_pages). */
const pages = defineCollection({
  type: 'content',
  // NOTE: `slug` is reserved by Astro (auto-generated from the entry id) —
  // it is present on entry.data at runtime but must not be declared here.
  schema: z.object({
    title: z.string(),
    seoExcerpt: z.string(),
    featuredImage: z.string().optional(),
    lastModified: z.string().optional(),
  }),
});

export const collections = {
  posts,
  podcasts,
  books,
  merch,
  contact,
  comments,
  pages,
};
