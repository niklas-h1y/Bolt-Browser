'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BoltSearchIndex } = require('../bolt-search-index');
const { BoltWebCrawler, isAllowedUrl, isPublicAddress, parseRobots, parseSitemap } = require('../bolt-web-crawler');

function response(status, body = '', headers = {}) {
  const values = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => values[String(name).toLowerCase()] || null },
    text: async () => body
  };
}

test('robots parser applies the longest matching allow/disallow rule', () => {
  const policy = parseRobots('User-agent: *\\nDisallow: /private\\nAllow: /private/public\\nSitemap: https://example.com/sitemap.xml\\n');
  assert.equal(policy.allowed('/public'), true);
  assert.equal(policy.allowed('/private/page'), false);
  assert.equal(policy.allowed('/private/public/page'), true);
  assert.deepEqual(policy.sitemaps, ['https://example.com/sitemap.xml']);
});

test('rejects local hosts and non-public IP addresses', () => {
  assert.equal(isAllowedUrl('http://localhost/admin'), false);
  assert.equal(isAllowedUrl('http://127.0.0.1/'), false);
  assert.equal(isAllowedUrl('https://example.com/'), true);
  assert.equal(isPublicAddress('10.0.0.1'), false);
  assert.equal(isPublicAddress('127.0.0.1'), false);
  assert.equal(isPublicAddress('93.184.216.34'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  assert.equal(isPublicAddress('fe80::1'), false);
});

test('crawls same-origin HTML pages into the independent Bolt index', async () => {
  const index = new BoltSearchIndex();
  const requested = [];
  const pages = new Map([
    ['https://example.com/robots.txt', response(404)],
    ['https://example.com/', response(200,
      '<html><head><title>Bolt Search Home</title></head><body><main>Independent search engine for the open web. <a href="/about">About Bolt</a><a href="https://other.example/">External</a></main></body></html>',
      { 'content-type': 'text/html' })],
    ['https://example.com/about', response(200,
      '<html><head><title>About Bolt</title></head><body><main>Bolt builds its own web search index.</main></body></html>',
      { 'content-type': 'text/html' })]
  ]);
  const crawler = new BoltWebCrawler({
    index,
    maxPages: 5,
    maxDepth: 2,
    delayMs: 0,
    resolveHost: async () => [{ address: '93.184.216.34' }],
    fetch: async url => {
      requested.push(url);
      return pages.get(url) || response(404);
    }
  });
  const result = await crawler.crawl('https://example.com/');
  assert.equal(result.indexed, 2);
  assert.equal(result.errors.length, 0);
  assert.ok(requested.includes('https://example.com/about'));
  assert.equal(requested.some(url => url.includes('other.example')), false);
  const matches = await index.search('independent search engine');
  assert.equal(matches[0].url, 'https://example.com/');
});

test('blocks DNS answers resolving to private networks before fetching', async () => {
  let fetched = false;
  const crawler = new BoltWebCrawler({
    index: new BoltSearchIndex(),
    resolveHost: async () => [{ address: '192.168.1.10' }],
    fetch: async () => { fetched = true; return response(200); }
  });
  const result = await crawler.crawl('https://private.example/');
  assert.equal(fetched, false);
  assert.match(result.errors[0].message, /non-public IP/);
});

test('does not follow redirects to a different origin', async () => {
  const crawler = new BoltWebCrawler({
    index: new BoltSearchIndex(),
    delayMs: 0,
    resolveHost: async () => [{ address: '93.184.216.34' }],
    fetch: async () => response(302, '', { location: 'https://other.example/' })
  });
  const result = await crawler.crawl('https://example.com/');
  assert.match(result.errors[0].message, /cross-origin redirect/);
});

test('parses only same-origin sitemap locations', () => {
  const locations = parseSitemap(
    '<urlset><url><loc>https://example.com/a</loc></url><url><loc>/b?x=1&amp;y=2</loc></url><url><loc>https://other.example/private</loc></url></urlset>',
    'https://example.com/'
  );
  assert.deepEqual(locations, [
    'https://example.com/a',
    'https://example.com/b?x=1&y=2'
  ]);
});
