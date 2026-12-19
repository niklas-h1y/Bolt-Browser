'use strict';

const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { extractPage } = require('./bolt-search-crawler');

const gunzip = promisify(zlib.gunzip);
const INDEX_LIST_URL = 'https://index.commoncrawl.org/collinfo.json';
const WARC_BASE = 'https://data.commoncrawl.org/';
const MAX_RECORD_BYTES = 5 * 1024 * 1024;
const MAX_DECOMPRESSED_BYTES = 12 * 1024 * 1024;

async function fetchWithTimeout(fetchImpl, url, options = {}) {
  const response = await fetchImpl(url, {
    ...options,
    signal: AbortSignal.timeout(options.timeoutMs || 20000),
    headers: {
      'User-Agent': 'BoltSearch/1.0 (+https://github.com/niklas-h1y/Bolt-Browser)',
      ...(options.headers || {})
    }
  });
  return response;
}

function decodeChunkedBody(input) {
  const chunks = [];
  let cursor = 0;
  while (cursor < input.length) {
    const lineEnd = input.indexOf(Buffer.from('\\r\\n'), cursor);
    if (lineEnd < 0) throw new Error('Invalid chunked archive payload.');
    const sizeText = input.subarray(cursor, lineEnd).toString('ascii').split(';', 1)[0].trim();
    if (!/^[0-9a-f]+$/i.test(sizeText)) throw new Error('Invalid chunk size in archive payload.');
    const size = Number.parseInt(sizeText, 16);
    cursor = lineEnd + 2;
    if (size === 0) return Buffer.concat(chunks);
    if (!Number.isSafeInteger(size) || size < 0 || cursor + size + 2 > input.length) {
      throw new Error('Truncated chunk in archive payload.');
    }
    chunks.push(input.subarray(cursor, cursor + size));
    cursor += size;
    if (input[cursor] !== 13 || input[cursor + 1] !== 10) {
      throw new Error('Invalid chunk terminator in archive payload.');
    }
    cursor += 2;
  }
  throw new Error('Chunked archive payload has no terminating chunk.');
}

function parseWarcResponse(buffer, expectedUrl) {
  const text = buffer.toString('latin1');
  const warcEnd = text.indexOf('\r\n\r\n');
  if (warcEnd < 0 || !/^WARC\/1\.[01]\r\n/i.test(text.slice(0, warcEnd + 2))) {
    throw new Error('Invalid Common Crawl WARC record.');
  }
  const warcHeaders = text.slice(0, warcEnd);
  if (!/^WARC-Type:\s*response\s*$/im.test(warcHeaders)) {
    throw new Error('Common Crawl record is not an HTTP response.');
  }
  const target = warcHeaders.match(/^WARC-Target-URI:\s*(.+)$/im)?.[1]?.trim();
  if (!target || new URL(target).href !== new URL(expectedUrl).href) {
    throw new Error('Common Crawl record URL did not match the requested page.');
  }

  const httpStart = warcEnd + 4;
  const httpEnd = text.indexOf('\r\n\r\n', httpStart);
  if (httpEnd < 0) throw new Error('Common Crawl record has no HTTP headers.');
  const httpHeaders = text.slice(httpStart, httpEnd);
  const status = httpHeaders.match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/i)?.[1];
  if (status !== '200') throw new Error('Archived page returned HTTP ' + (status || 'unknown') + '.');
  const headers = new Map();
  for (const line of httpHeaders.split('\r\n').slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  const contentType = headers.get('content-type') || '';
  if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    throw new Error('Archived record is not HTML.');
  }
  let body = buffer.subarray(httpEnd + 4);
  while (body.length && (body[body.length - 1] === 10 || body[body.length - 1] === 13)) {
    body = body.subarray(0, body.length - 1);
  }
  if ((headers.get('transfer-encoding') || '').toLowerCase().includes('chunked')) {
    body = decodeChunkedBody(body);
  }
  const encoding = (headers.get('content-encoding') || '').toLowerCase();
  if (encoding === 'gzip') body = zlib.gunzipSync(body, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  else if (encoding && encoding !== 'identity') throw new Error('Unsupported archived content encoding.');
  if (body.length > MAX_DECOMPRESSED_BYTES) throw new Error('Archived HTML exceeds the import limit.');
  return body.toString('utf8');
}

class CommonCrawlImporter {
  constructor(options = {}) {
    if (!options.index || typeof options.index.upsert !== 'function') {
      throw new TypeError('A Bolt Search index is required.');
    }
    this.index = options.index;
    this.fetch = options.fetch || globalThis.fetch;
    if (typeof this.fetch !== 'function') throw new TypeError('A fetch implementation is required.');
    this.delayMs = Math.max(250, Math.min(10000, options.delayMs ?? 1000));
    this.lastRequestAt = 0;
  }

  async _fetch(url, options) {
    const wait = this.delayMs - (Date.now() - this.lastRequestAt);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    this.lastRequestAt = Date.now();
    const response = await fetchWithTimeout(this.fetch, url, options);
    if (!response.ok) throw new Error('Common Crawl returned HTTP ' + response.status + '.');
    return response;
  }

  async latestCollection() {
    const response = await this._fetch(INDEX_LIST_URL, { timeoutMs: 20000 });
    const collections = await response.json();
    if (!Array.isArray(collections) || !collections.length) throw new Error('Common Crawl returned no available collections.');
    const latest = collections.find(item => item && typeof item.id === 'string' && typeof item['cdx-api'] === 'string');
    if (!latest) throw new Error('Common Crawl collection list is invalid.');
    return latest;
  }

  async _capture(collection, record) {
    const offset = Number(record.offset);
    const length = Number(record.length);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) ||
        length < 1 || length > MAX_RECORD_BYTES ||
        typeof record.filename !== 'string' ||
        !/^crawl-data\/CC-MAIN-[\w-]+\/segments\/[\w.-]+\/warc\/[\w.-]+\.warc\.gz$/.test(record.filename)) {
      throw new Error('Common Crawl returned invalid WARC coordinates.');
    }
    const start = offset;
    const end = offset + length - 1;
    const url = new URL(record.filename, WARC_BASE).href;
    const response = await this._fetch(url, {
      timeoutMs: 30000,
      headers: { Range: 'bytes=' + start + '-' + end }
    });
    if (response.status !== 206) throw new Error('Common Crawl did not honor the WARC byte-range request.');
    const compressed = Buffer.from(await response.arrayBuffer());
    if (compressed.length > MAX_RECORD_BYTES) throw new Error('Common Crawl WARC record exceeded the download limit.');
    const warc = await gunzip(compressed, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
    return parseWarcResponse(warc, record.url);
  }

  async import(options = {}) {
    const patterns = Array.isArray(options.patterns) ? options.patterns : [options.urlPattern];
    const validPatterns = patterns.filter(value => typeof value === 'string' && value.trim())
      .map(value => value.trim()).slice(0, 10);
    if (!validPatterns.length || validPatterns.some(value => value.length > 300)) {
      throw new TypeError('Provide 1–10 URL patterns, each up to 300 characters.');
    }
    const limit = Math.max(1, Math.min(100, Number.isInteger(options.limit) ? options.limit : 25));
    const collection = await this.latestCollection();
    const result = {
      engine: 'Bolt',
      collection: collection.id,
      discovered: 0,
      fetched: 0,
      indexed: 0,
      skipped: 0,
      errors: []
    };
    const seen = new Set();

    for (const pattern of validPatterns) {
      const endpoint = new URL(collection['cdx-api']);
      endpoint.searchParams.set('url', pattern);
      endpoint.searchParams.set('output', 'json');
      endpoint.searchParams.set('filter', 'status:200');
      endpoint.searchParams.append('filter', 'mime:text/html');
      endpoint.searchParams.set('collapse', 'urlkey');
      endpoint.searchParams.set('limit', String(limit));
      const response = await this._fetch(endpoint.href, { timeoutMs: 30000 });
      const lines = (await response.text()).split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        if (result.discovered >= limit * validPatterns.length) break;
        let record;
        try { record = JSON.parse(line); }
        catch (_) { result.errors.push({ url: pattern, message: 'Invalid CDX index record.' }); continue; }
        if (record.status !== '200' || !/^text\/html/i.test(record.mime || '') ||
            typeof record.url !== 'string' || seen.has(record.url)) {
          result.skipped++;
          continue;
        }
        seen.add(record.url);
        result.discovered++;
        try {
          const html = await this._capture(collection, record);
          result.fetched++;
          const page = extractPage(html, record.url);
          if (page.noindex || !page.content) {
            result.skipped++;
            continue;
          }
          await this.index.upsert({
            title: page.title,
            url: page.url,
            content: page.description + '\n' + page.content
          });
          result.indexed++;
        } catch (error) {
          result.errors.push({ url: record.url, message: error.message });
        }
      }
    }
    if (this.index.filePath) await this.index.save();
    return result;
  }
}

module.exports = { CommonCrawlImporter, decodeChunkedBody, parseWarcResponse };
