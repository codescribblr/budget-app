import type { MetadataRoute } from 'next';
import { APP_URL } from '@/lib/branding';

/** Budget pages stay crawlable on purpose. They redirect to login or send
 * noindex, and a crawler has to reach a page to see either one. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/', '/api/v1/docs', '/api/v1/openapi'],
      disallow: '/api/',
    },
    sitemap: `${APP_URL}/sitemap.xml`,
  };
}
