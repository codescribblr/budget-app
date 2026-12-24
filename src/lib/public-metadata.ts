import type { Metadata } from 'next';
import { APP_NAME } from '@/lib/branding';

/** Signed-out pages meant for search results. The sitemap lists exactly these. */
export const SEARCH_PATHS = [
  '/',
  '/features',
  '/envelope-budgeting',
  '/jarback-vs-ynab',
  '/jarback-vs-everydollar',
  '/jarback-vs-goodbudget',
  '/jarback-vs-rocket-money',
  '/signup',
  '/login',
  '/privacy',
  '/terms',
] as const;

const shareImage = {
  url: '/marketing/share.jpg',
  width: 1200,
  height: 630,
  alt: `${APP_NAME}: a savings jar holding a little cabin in the mountains.`,
};

/** Next.js replaces a layout's openGraph object instead of merging into it, so
 * every page that sets a URL needs the shared fields again. */
export const sharedOpenGraph = {
  type: 'website',
  siteName: APP_NAME,
  locale: 'en_US',
  images: [shareImage],
} satisfies Metadata['openGraph'];

/** `path` is the one address search engines should keep, without query strings
 * such as the login page's `redirectTo`. */
export function searchPage(
  path: (typeof SEARCH_PATHS)[number],
  { title, description }: { title: string; description: string },
): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { ...sharedOpenGraph, url: path },
  };
}
