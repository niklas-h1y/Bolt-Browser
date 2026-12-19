'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BoltSearchIndex } = require('../bolt-search-index');
const { createBoltSearchServer } = require('../bolt-search-server');

test('serves Bolt-owned search results and index health', async t => {
  const index = new BoltSearchIndex();
  await index.upsert({
    title: 'Bolt Search API',
    url: 'https://example.com/bolt-search',
    content: 'Independent web indexing and relevance ranking.'
  });
  const crawler = { crawl: async seeds => ({ visited: seeds.length, indexed: 1, skipped: 0, errors: [] }) };
  const { server } = createBoltSearchServer({ index, crawler, adminToken: 'x'.repeat(40) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;

  const health = await fetch(base + '/health').then(response => response.json());
  assert.equal(health.service, 'Bolt Search');
  assert.equal(health.indexedPages, 1);

  const search = await fetch(base + '/search?q=independent%20web').then(response => response.json());
  assert.equal(search.engine, 'Bolt');
  assert.equal(search.results[0].title, 'Bolt Search API');
});

test('requires an admin bearer token to start a crawl', async t => {
  const crawler = { crawl: async seeds => ({ visited: seeds.length, indexed: 0, skipped: 0, errors: [] }) };
  const token = 'secret-token-that-is-at-least-32-characters';
  const { server } = createBoltSearchServer({ index: new BoltSearchIndex(), crawler, adminToken: token });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/crawl';

  const denied = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/' })
  });
  assert.equal(denied.status, 401);

  const accepted = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ url: 'https://example.com/' })
  });
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).engine, 'Bolt');
});

test('validates search queries and request paths', async t => {
  const { server } = createBoltSearchServer({
    index: new BoltSearchIndex(),
    crawler: { crawl: async () => ({}) },
    adminToken: 'x'.repeat(40)
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;

  assert.equal((await fetch(base + '/search')).status, 400);
  assert.equal((await fetch(base + '/unknown')).status, 404);
});

test('applies a per-client search rate limit', async t => {
  const { server } = createBoltSearchServer({
    index: new BoltSearchIndex(),
    crawler: { crawl: async () => ({}) },
    adminToken: 'x'.repeat(40)
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const responses = await Promise.all(Array.from({ length: 61 }, () => fetch(base + '/search?q=bolt')));
  assert.equal(responses.filter(response => response.status === 429).length, 1);
});


test('imports Common Crawl captures through an authenticated endpoint', async t => {
  const token = 'common-crawl-admin-token-that-is-long-enough';
  let received;
  const importer = {
    import: async options => {
      received = options;
      return { engine: 'Bolt', collection: 'CC-MAIN-test', discovered: 2, fetched: 2, indexed: 1, skipped: 1, errors: [] };
    }
  };
  const { server } = createBoltSearchServer({
    index: new BoltSearchIndex(),
    crawler: { crawl: async () => ({}) },
    importer,
    adminToken: token
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/import/commoncrawl';
  const body = { patterns: ['*.wikipedia.org/*', 'developer.mozilla.org/*'], limit: 12 };

  const denied = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  assert.equal(denied.status, 401);

  const accepted = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(received, body);
  assert.equal((await accepted.json()).indexed, 1);
});
