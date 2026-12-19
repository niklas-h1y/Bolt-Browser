'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { BoltSearchIndex, tokenize } = require('../bolt-search-index');

test('tokenizes Unicode words case-insensitively with compatibility normalization', () => {
  assert.deepEqual(tokenize('BÖLT Search １２３'), ['bölt', 'search', '123']);
});

test('ranks title matches above weaker body-only matches', async () => {
  const index = new BoltSearchIndex();
  await index.upsert({
    title: 'Bolt Search documentation',
    url: 'https://example.com/bolt',
    content: 'A guide to finding pages with our browser.'
  });
  await index.upsert({
    title: 'Browser guide',
    url: 'https://example.org/guide',
    content: 'Bolt Search is mentioned in this longer article.'
  });
  const results = await index.search('Bolt Search');
  assert.equal(results.length, 2);
  assert.equal(results[0].url, 'https://example.com/bolt');
  assert.match(results[0].snippet, /guide/i);
});

test('upserts replace old terms and removal deletes postings', async () => {
  const index = new BoltSearchIndex();
  await index.upsert({ title: 'Old title', url: 'https://example.com/page', content: 'obsolete phrase' });
  await index.upsert({ title: 'New title', url: 'https://example.com/page', content: 'current phrase' });
  assert.equal((await index.search('obsolete')).length, 0);
  assert.equal((await index.search('current'))[0].title, 'New title');
  assert.equal(await index.remove('https://example.com/page'), true);
  assert.equal((await index.search('current')).length, 0);
});

test('persists and reloads the independent Bolt index', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bolt-search-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'index.json');
  const first = new BoltSearchIndex({ filePath });
  await first.upsert({
    title: 'Independent search',
    url: 'https://example.com/search',
    content: 'Bolt indexes this page locally.'
  });
  await first.save();
  const second = new BoltSearchIndex({ filePath });
  const results = await second.search('indexes locally');
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Independent search');
});

test('rejects unsafe URLs and empty documents', async () => {
  const index = new BoltSearchIndex();
  await assert.rejects(() => index.upsert({
    title: 'Unsafe', url: 'javascript:alert(1)', content: 'not web content'
  }), /HTTP or HTTPS/);
  await assert.rejects(() => index.upsert({
    title: 'Missing content', url: 'https://example.com/'
  }), /content is required/);
});

test('limits result count and handles empty queries', async () => {
  const index = new BoltSearchIndex();
  for (let i = 0; i < 15; i++) {
    await index.upsert({
      title: 'Search result ' + i,
      url: 'https://example.com/' + i,
      content: 'Bolt Search result content.'
    });
  }
  assert.equal((await index.search('   ')).length, 0);
  assert.equal((await index.search('Bolt Search', { limit: 100 })).length, 15);
});
