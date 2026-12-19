'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPage, textContent } = require('../bolt-search-crawler');

test('extracts readable page text, metadata, and normalized links', () => {
  const page = extractPage(`
    <!doctype html><html><head>
      <title>Bolt &amp; Browser</title>
      <meta name="description" content="A browser built for speed &amp; focus">
    </head><body>
      <header>Navigation that should be ignored</header>
      <main><h1>Welcome to Bolt</h1><p>Search the open web.</p>
      <script>secretToken()</script><a href="/docs?q=1#top">Documentation</a>
      <a href="javascript:alert(1)">Unsafe</a>
      <a href="https://user:pass@example.com/">Credentials</a>
      <a href="https://example.org/other">External</a></main>
      <footer>Footer that should be ignored</footer>
    </body></html>`, 'https://example.com/start');
  assert.equal(page.title, 'Bolt & Browser');
  assert.equal(page.description, 'A browser built for speed & focus');
  assert.match(page.content, /Welcome to Bolt/);
  assert.match(page.content, /Search the open web/);
  assert.doesNotMatch(page.content, /secretToken|Navigation|Footer/);
  assert.deepEqual(page.links, [
    'https://example.com/docs?q=1',
    'https://example.org/other'
  ]);
  assert.equal(page.noindex, false);
});

test('respects noindex and none directives', () => {
  const page = extractPage(
    '<html><head><title>Private</title><meta name="robots" content="index, nofollow, noindex"></head><body>Text</body></html>',
    'https://example.com/private'
  );
  assert.equal(page.noindex, true);
});

test('falls back to hostname when title is absent and safely decodes entities', () => {
  const page = extractPage('<body>Tom &amp; Jerry &#x1F600;</body>', 'https://example.com/');
  assert.equal(page.title, 'example.com');
  assert.match(page.content, /Tom & Jerry 😀/);
  assert.equal(textContent('<p>A&nbsp;B</p>'), 'A B');
});

test('rejects invalid and non-web page URLs', () => {
  assert.throws(() => extractPage('<p>text</p>', 'file:///etc/passwd'), /HTTP and HTTPS/);
  assert.throws(() => extractPage('<p>text</p>', 'not a URL'), /valid page URL/);
});
