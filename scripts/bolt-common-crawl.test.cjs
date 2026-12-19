'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');
const { BoltSearchIndex } = require('../bolt-search-index');
const { CommonCrawlImporter, decodeChunkedBody, parseWarcResponse } = require('../bolt-common-crawl');

function makeWarc(url, html) {
  const http = 'HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n' + html;
  return 'WARC/1.1\r\nWARC-Type: response\r\nWARC-Target-URI: ' + url +
    '\r\nContent-Length: ' + Buffer.byteLength(http) + '\r\n\r\n' + http;
}

test('parses an archived Common Crawl HTTP response', () => {
  const url = 'https://example.com/';
  const html = '<html><head><title>Common Crawl Test</title></head><body>Imported search content</body></html>';
  const parsed = parseWarcResponse(Buffer.from(makeWarc(url, html)), url);
  assert.match(parsed, /Imported search content/);
  assert.throws(() => parseWarcResponse(Buffer.from(makeWarc(url, html)), 'https://other.example/'), /did not match/);
});


test('decodes chunked HTTP bodies from archived responses', () => {
  const encoded = Buffer.from('4\\r\\nWiki\\r\\n5\\r\\npedia\\r\\n0\\r\\n\\r\\n');
  assert.equal(decodeChunkedBody(encoded).toString('utf8'), 'Wikipedia');
});

test('imports bounded Common Crawl WARC captures into the Bolt index', async () => {
  const url = 'https://example.com/';
  const html = '<html><head><title>Common Crawl Example</title><meta name="description" content="Imported page"></head><body>Common Crawl imported search content for Bolt.</body></html>';
  const compressed = gzipSync(Buffer.from(makeWarc(url, html)));
  const record = {
    url,
    status: '200',
    mime: 'text/html',
    filename: 'crawl-data/CC-MAIN-2026-45/segments/1760000000000.12/warc/CC-MAIN-20261101000000-20261101030000-00000.warc.gz',
    offset: '0',
    length: String(compressed.length)
  };
  const requests = [];
  const fetchImpl = async (input, options = {}) => {
    const target = String(input);
    requests.push({ target, headers: options.headers || {} });
    if (target === 'https://index.commoncrawl.org/collinfo.json') {
      return new Response(JSON.stringify([{
        id: 'CC-MAIN-2026-45',
        'cdx-api': 'https://index.commoncrawl.org/CC-MAIN-2026-45-index'
      }]), { status: 200 });
    }
    if (target.startsWith('https://index.commoncrawl.org/CC-MAIN-2026-45-index?')) {
      return new Response(JSON.stringify(record) + '\n', { status: 200 });
    }
    if (target === 'https://data.commoncrawl.org/' + record.filename) {
      assert.equal(options.headers.Range, 'bytes=0-' + (compressed.length - 1));
      return new Response(compressed, { status: 206 });
    }
    throw new Error('Unexpected request: ' + target);
  };

  const index = new BoltSearchIndex();
  const importer = new CommonCrawlImporter({ index, fetch: fetchImpl, delayMs: 250 });
  const result = await importer.import({ urlPattern: '*.example.com/*', limit: 1 });
  assert.equal(result.collection, 'CC-MAIN-2026-45');
  assert.equal(result.discovered, 1);
  assert.equal(result.fetched, 1);
  assert.equal(result.indexed, 1);
  assert.equal(index.size, 1);
  const found = await index.search('imported search content');
  assert.equal(found[0].url, url);
  assert.equal(requests.length, 3);
});
