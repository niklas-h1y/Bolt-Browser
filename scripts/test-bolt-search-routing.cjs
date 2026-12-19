'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const newTab = fs.readFileSync(path.join(root, 'newtab.html'), 'utf8');
const searchPage = fs.readFileSync(path.join(root, 'search.html'), 'utf8');

test('address-bar text queries route into the first-party Bolt Search page', () => {
  assert.match(main, /return 'bolt:\/\/search\?q=' \+ encodeURIComponent\(value\)/);
  assert.doesNotMatch(main, /google\.com\/search\?q=/);
});

test('new-tab search submits to Bolt Search and promotes it in quick access', () => {
  assert.match(newTab, /location\.href=\(isUrl\?[\s\S]*?'bolt:\/\/search\?q='/);
  assert.match(newTab, /href="bolt:\/\/search"[^>]*>[\s\S]*?Bolt Search/);
  assert.doesNotMatch(newTab, /google\.com\/search\?q=/);
});

test('Bolt Search owns its result page and invokes the browser search bridge', () => {
  assert.match(searchPage, /<title>Bolt Search<\/title>/);
  assert.match(searchPage, /window\.boltSearch\.search\(q\)/);
  assert.match(searchPage, /bolt:\/\/search\?q=/);
});
