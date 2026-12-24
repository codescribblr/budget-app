import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { SEARCH_PATHS, searchPage, sharedOpenGraph } from './public-metadata';

/** Longest matching rule wins, and allow wins a tie, as Google documents it. */
function crawlable(path: string) {
  const { allow, disallow } = robots().rules as { allow: string[]; disallow: string };
  const longest = (rules: string[]) => Math.max(-1, ...rules.filter(rule => path.startsWith(rule)).map(rule => rule.length));
  return longest(allow) >= longest([disallow]);
}

describe('search engine listing', () => {
  it('lists each public page once at its canonical jarback.com address', () => {
    expect(robots().sitemap).toBe('https://jarback.com/sitemap.xml');
    expect(sitemap().map(entry => entry.url)).toEqual([
      'https://jarback.com/', 'https://jarback.com/features', 'https://jarback.com/envelope-budgeting',
      'https://jarback.com/jarback-vs-ynab', 'https://jarback.com/jarback-vs-everydollar',
      'https://jarback.com/jarback-vs-goodbudget', 'https://jarback.com/jarback-vs-rocket-money',
      'https://jarback.com/signup', 'https://jarback.com/login', 'https://jarback.com/privacy', 'https://jarback.com/terms',
    ]);
  });

  it('lets crawlers reach public pages, API guides and noindex pages, but not the API', () => {
    for (const path of [...SEARCH_PATHS, '/api/v1/docs', '/api/v1/docs-reporting', '/api/v1/openapi.json', '/invite/token', '/dashboard']) {
      expect(crawlable(path), path).toBe(true);
    }
    for (const path of ['/api/transactions', '/api/v1/accounts', '/api/auth/signup-with-invite']) {
      expect(crawlable(path), path).toBe(false);
    }
  });

  it('gives link previews the page address and an image that exists', () => {
    const page = searchPage('/features', { title: 'Features', description: 'Compare plans' });
    expect(page.alternates?.canonical).toBe('/features');
    expect(page.openGraph).toMatchObject({ url: '/features', siteName: 'Jarback' });
    expect(existsSync('public' + sharedOpenGraph.images[0].url)).toBe(true);
  });
});
