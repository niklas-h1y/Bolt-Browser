'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const browserUi = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const newTab = fs.readFileSync(path.join(root, 'newtab.html'), 'utf8');
const searchPage = fs.readFileSync(path.join(root, 'search.html'), 'utf8');
const searchProvider = fs.readFileSync(path.join(root, 'bolt-search.js'), 'utf8');
const boltMain = fs.readFileSync(path.join(root, 'bolt-main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');

test('address-bar text queries route into the first-party Bolt Search page', () => {
  assert.match(main, /return 'bolt:\/\/search\?q=' \+ encodeURIComponent\(value\)/);
  assert.doesNotMatch(main, /google\.com\/search\?q=/);
  const resolver = browserUi.match(/function resolveInput\(value\)\{[^\n]+/);
  assert.ok(resolver, 'address bar resolver exists');
  assert.match(resolver[0], /return 'bolt:\/\/search\?q='/);
  assert.doesNotMatch(resolver[0], /google\.com\/search\?q=|duckduckgo\.com\/\?q=|bing\.com\/search\?q=/);
});

test('Chrome internal extensions and new-tab aliases stay inside Bolt', () => {
  const resolver = browserUi.match(/function resolveInput\(value\)\{[^\n]+/);
  assert.ok(resolver, 'address bar resolver exists');
  assert.match(resolver[0], /chromeInternal.*extensions.*bolt:\/\/extensions/);
  assert.match(resolver[0], /chromeInternal.*newtab.*bolt:\/\/newtab/);
});

test('new-tab search submits to Bolt Search and promotes it in quick access', () => {
  assert.match(newTab, /location\.href=isUrl\?[\s\S]*?'bolt:\/\/search\?q='/);
  assert.match(newTab, /href="bolt:\/\/search"[^>]*>[\s\S]*?Bolt Search/);
  assert.doesNotMatch(newTab, /google\.com\/search\?q=/);
});

test('Bolt Search owns its result page and invokes the browser search bridge', () => {
  assert.match(searchPage, /<title>Bolt Search<\/title>/);
  assert.match(searchPage, /window\.boltSearch\.search\(q\)/);
  assert.match(searchPage, /bolt:\/\/search\?q=/);
});

test('browser and BoltAI use the independent Bolt Search API, not an external search engine', () => {
  assert.match(main, /searchBolt\(query,[\s\S]*?process\.env\.BOLT_SEARCH_API_URL\)/);
  assert.match(boltMain, /searchBolt\(query,[\s\S]*?process\.env\.BOLT_SEARCH_API_URL\)/);
  assert.match(searchProvider, /payload\.engine !== 'Bolt'/);
  assert.doesNotMatch(searchProvider, /google\.com\/search|duckduckgo\.com|bing\.com\/search/i);
});

test('search page can configure and persist its Bolt Search server', () => {
  assert.match(preload, /getEndpoint: \(\) => invoke\('search:get-endpoint'\)/);
  assert.match(preload, /configure: endpoint => invoke\('search:configure', endpoint\)/);
  assert.match(main, /ipcMain\.handle\('search:configure'/);
  assert.match(main, /uiSettings\.searchServiceUrl = normalized/);
  assert.match(searchPage, /Connect to your Bolt Search server/);
  assert.match(searchPage, /window\.boltSearch\.configure\(input\.value\)/);
});

test('Bolt Search page script parses without syntax errors', () => {
  const script = searchPage.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(script, 'search page script exists');
  assert.doesNotThrow(() => new vm.Script(script[1]));
});

test('Bolt internal search page is served as an HTML response, not fetched as a file URL', () => {
  const handler = main.slice(main.indexOf('async function handleBoltProtocol'), main.indexOf('function registerBoltProtocol'));
  assert.match(handler, /fs\.promises\.readFile\(path\.join\(__dirname, file\), 'utf8'\)/);
  assert.match(handler, /Content-Type': 'text\/html; charset=utf-8/);
  assert.doesNotMatch(handler, /net\.fetch\(target\)/);
});

test('unknown Bolt internal URLs show the Bolt not-found page with the requested address', () => {
  const notFound = fs.readFileSync(path.join(root, 'bolt-error.html'), 'utf8');
  assert.match(main, /bolt-error\.html/);
  assert.match(main, /loadInternalPage\(wc, 'unsupported', url\)/);
  assert.match(main, /loadInternalPage\(item\.view\.webContents, 'unsupported', input\)/);
  assert.match(main, /webContents\.loadFile\(path\.join\(__dirname, 'bolt-error\.html'\), \{ query: \{ address:/);
  assert.match(notFound, /That Bolt page doesn’t exist/);
  assert.match(notFound, /new URLSearchParams\(location\.search\)\.get\('address'\)/);
  assert.doesNotMatch(main, /This Chrome internal page is not implemented in Bolt Browser/);
});

test('branded Bolt Search display URLs navigate back to the internal search page', () => {
  assert.match(main, /branded\.hostname\.toLowerCase\(\) === 'bolt\.browser\.com'/);
  assert.match(main, /branded\.searchParams\.get\('q'\)/);
  assert.match(main, /return 'bolt:\/\/search\?q=' \+ encodeURIComponent\(query\)/);
  assert.match(main, /parsed\.protocol === 'bolt:' && parsed\.hostname === 'search'/);
  assert.match(main, /return 'https:\/\/bolt\.browser\.com\/\?q=' \+ encodeURIComponent\(query\)/);
});
