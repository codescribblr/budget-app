import type { MetadataRoute } from 'next';
import { APP_URL } from '@/lib/branding';
import { SEARCH_PATHS } from '@/lib/public-metadata';

// No lastModified: Google ignores the field sitewide once a date proves wrong,
// and a build date changes on releases that never touch these pages.
export default function sitemap(): MetadataRoute.Sitemap {
  return SEARCH_PATHS.map(path => ({ url: new URL(path, APP_URL).href }));
}
