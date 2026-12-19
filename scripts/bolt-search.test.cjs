'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { searchWeb } = require('../bolt-search');

function response(html, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => html };
}

test('extracts and decodes live results and DuckDuckGo redirect URLs', async () => {
  const html = [
    '<a rel="nofollow" class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs&amp;rut=abc">A &amp; B &lt;Guide&gt;</a>',
    '<a class="result__snippet" href="#">Read &quot;the docs&quot; &amp; examples.</a>'
  ].join('');
  let requested = '';
  const results = await searchWeb('bolt browser', async (url, options) => {
    requested = url;
    assert.equal(options.headers.Accept, 'text/html');
    return response(html);
  });
  assert.match(requested, /html\.duckduckgo\.com\/html\/\?q=bolt%20browser/);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'A & B <Guide>');
  assert.equal(results[0].url, 'https://example.com/docs');
  assert.equal(results[0].snippet, 'Read "the docs" & examples.');
});

test('rejects non-web protocols, credential URLs, and duplicate destinations', async () => {
  const html = [
    '<a class="result__a" href="javascript:alert(1)">Unsafe</a>',
    '<a class="result__snippet">Unsafe snippet</a>',
    '<a class="result__a" href="https://user:pass@example.com/private">Credentials</a>',
    '<a class="result__snippet">Credential snippet</a>',
    '<a class="result__a" href="https://example.com/page">First</a>',
    '<a class="result__snippet">First snippet</a>',
    '<a class="result__a" href="https://example.com/page">Duplicate</a>',
    '<a class="result__snippet">Duplicate snippet</a>'
  ].join('');
  const results = await searchWeb('safe links', async () => response(html));
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'First');
  assert.equal(results[0].url, 'https://example.com/page');
});

test('caps the query and returns at most ten results', async () => {
  let requested = '';
  const html = Array.from({ length: 15 }, (_, i) =>
    '<a class="result__a" href="https://example.com/' + i + '">Result ' + i + '</a>' +
    '<a class="result__snippet">Snippet ' + i + '</a>'
  ).join('');
  const results = await searchWeb('x'.repeat(500), async url => {
    requested = url;
    return response(html);
  });
  assert.equal(new URL(requested).searchParams.get('q').length, 400);
  assert.equal(results.length, 10);
});

test('empty queries do not make a network request', async () => {
  let called = false;
  const results = await searchWeb('   ', async () => { called = true; return response(''); });
  assert.deepEqual(results, []);
  assert.equal(called, false);
});

test('replaces invalid numeric HTML entities without crashing', async () => {
  const html = '<a class="result__a" href="https://example.com/">Bad &#x110000; entity</a>';
  const results = await searchWeb('entities', async () => response(html));
  assert.equal(results[0].title, 'Bad ' + String.fromCodePoint(0xfffd) + ' entity');
});

test('reports provider errors clearly', async () => {
  await assert.rejects(
    () => searchWeb('query', async () => response('', 503)),
    /HTTP 503/
  );
});
