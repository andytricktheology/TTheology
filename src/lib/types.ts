/** Shared CMS record shapes (mirrors the original tt_* localStorage models). */

export type CollectionName =
  | 'posts'
  | 'podcasts'
  | 'books'
  | 'merch'
  | 'contact'
  | 'comments'
  | 'pages';

export interface CmsRecord {
  id: string;
  /** For markdown-backed collections */
  slug?: string;
  content?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface CmsOverlayEntry {
  id: string;
  op: 'added' | 'updated' | 'deleted';
  data?: Record<string, unknown>;
  /** raw markdown body for markdown-backed collections */
  content?: string;
  updatedAt?: string;
}

export interface CmsSnapshot {
  storage: 'kv' | 'static';
  posts: CmsRecord[];
  podcasts: CmsRecord[];
  books: CmsRecord[];
  merch: CmsRecord[];
  contact: CmsRecord[];
  comments: CmsRecord[];
  pages: CmsRecord[];
}

export const CONTENT_COLLECTIONS: CollectionName[] = [
  'posts',
  'podcasts',
  'books',
  'pages',
];

export const DATA_COLLECTIONS: CollectionName[] = [
  'contact',
  'comments',
];
