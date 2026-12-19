'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { searchBolt, resolveEndpoint } = require('../bolt-search');

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload
  };
}

test('queries the configured Bolt Search API and accepts only Bolt results', async () => {
  let requested = '';
  const results = await searchBolt('bolt browser', async url => {
    requested = url;
    return response({
      engine: 'Bolt',
      results: [{
        title: 'Bolt Browser',
        url: 'https://example.com/bolt',
        snippet: 'An independent browser and search engine.'
      }]
    });
  }, 'https://search.example');
  assert.equal(new URL(requested).origin, 'https://search.example');
  assert.equal(new URL(requested).pathname, '/search');
  assert.equal(new URL(requested).searchParams.get('q'), 'bolt browser');
  assert.deepEqual(results, [{
    title: 'Bolt Browser',
    url: 'https://example.com/bolt',
    snippet: 'An independent browser and search engine.'
  }]);
});

test('rejects endpoints that are not configured as Bolt Search', async () => {
  await assert.rejects(
    () => searchBolt('query', async () => response({ engine: 'Google', results: [] }), 'https://search.example'),
    /not a Bolt Search server/
  );
});

test('requires a configured endpoint and HTTPS outside localhost', () => {
  assert.throws(() => resolveEndpoint(''), /not connected/);
  assert.throws(() => resolveEndpoint('http://search.example'), /requires HTTPS/);
  assert.equal(resolveEndpoint('http://127.0.0.1:8787'), 'http://127.0.0.1:8787/search');
});

test('caps query length and result count and filters unsafe destinations', async () => {
  let requested = '';
  const results = await searchBolt('x'.repeat(500), async url => {
    requested = url;
    return response({
      engine: 'Bolt',
      results: [
        ...Array.from({ length: 12 }, (_, index) => ({
          title: 'Result ' + index,
          url: 'https://example.com/' + index,
          snippet: 'Snippet'
        })),
        { title: 'Unsafe', url: 'javascript:alert(1)' },
        { title: 'Credentials', url: 'https://user:pass@example.com/' }
      ]
    });
  }, 'https://search.example');
  assert.equal(new URL(requested).searchParams.get('q').length, 400);
  assert.equal(results.length, 10);
  assert.equal(results[0].title, 'Result 0');
});

test('empty queries do not make a network request', async () => {
  let called = false;
  const results = await searchBolt('   ', async () => { called = true; return response({ engine: 'Bolt', results: [] }); }, 'https://search.example');
  assert.deepEqual(results, []);
  assert.equal(called, false);
});

test('reports server and malformed-payload errors', async () => {
  await assert.rejects(
    () => searchBolt('query', async () => response({}, 503), 'https://search.example'),
    /HTTP 503/
  );
  await assert.rejects(
    () => searchBolt('query', async () => ({ ok: true, json: async () => { throw new Error('bad json'); } }), 'https://search.example'),
    /invalid JSON/
  );
});
