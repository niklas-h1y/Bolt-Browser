'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { BoltSearchIndex } = require('./bolt-search-index');
const { BoltWebCrawler } = require('./bolt-web-crawler');
const { CommonCrawlImporter } = require('./bolt-common-crawl');

const MAX_BODY_BYTES = 16 * 1024;
const MAX_SEEDS = 20;

function json(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  response.end(body);
}

function safeTokenEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch (_) { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}

function createBoltSearchServer(options = {}) {
  const dataPath = options.dataPath || process.env.BOLT_SEARCH_DATA || path.join(process.cwd(), 'data', 'bolt-search-index.json');
  const adminToken = options.adminToken || process.env.BOLT_SEARCH_ADMIN_TOKEN || '';
  const index = options.index || new BoltSearchIndex({ filePath: dataPath });
  const crawler = options.crawler || new BoltWebCrawler({
    index,
    fetch: options.fetch || globalThis.fetch,
    maxPages: options.maxPages || 100,
    maxDepth: options.maxDepth ?? 2,
    delayMs: options.delayMs ?? 1000
  });

  const importer = options.importer || new CommonCrawlImporter({ index, fetch: options.fetch || globalThis.fetch });
  const searchWindows = new Map();
  let crawlActive = false;

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://bolt-search.local');
      if (request.method === 'GET' && url.pathname === '/health') {
        await index.load();
        return json(response, 200, { service: 'Bolt Search', status: 'ok', indexedPages: index.size });
      }
      if (request.method === 'GET' && url.pathname === '/search') {
        const now = Date.now();
        const key = request.socket.remoteAddress || 'unknown';
        const bucket = searchWindows.get(key);
        if (!bucket || now - bucket.startedAt >= 60000) {
          searchWindows.set(key, { startedAt: now, count: 1 });
        } else if (bucket.count >= 60) {
          return json(response, 429, { error: 'Search rate limit exceeded. Try again shortly.' });
        } else {
          bucket.count++;
        }
        if (searchWindows.size > 5000) {
          for (const [address, entry] of searchWindows) {
            if (now - entry.startedAt >= 60000) searchWindows.delete(address);
          }
        }
        const query = (url.searchParams.get('q') || '').trim();
        if (!query || query.length > 400) {
          return json(response, 400, { error: 'Provide a search query of up to 400 characters.' });
        }
        const results = await index.search(query, { limit: 10 });
        return json(response, 200, {
          engine: 'Bolt',
          query,
          indexedPages: index.size,
          results
        });
      }
      if (request.method === 'POST' && url.pathname === '/import/commoncrawl') {
        const authorization = request.headers.authorization || '';
        const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
        if (!safeTokenEqual(token, adminToken) || adminToken.length < 32) {
          return json(response, 401, { error: 'Unauthorized.' });
        }
        if (crawlActive) return json(response, 409, { error: 'A crawl or import is already running.' });
        const body = await readJson(request);
        const patterns = Array.isArray(body?.patterns) ? body.patterns : [body?.urlPattern];
        if (!patterns.some(value => typeof value === 'string' && value.trim())) {
          return json(response, 400, { error: 'Provide at least one Common Crawl URL pattern.' });
        }
        crawlActive = true;
        try {
          const result = await importer.import({ patterns, limit: body?.limit });
          return json(response, 200, result);
        } finally {
          crawlActive = false;
        }
      }
      if (request.method === 'POST' && url.pathname === '/crawl') {
        const authorization = request.headers.authorization || '';
        const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
        if (!safeTokenEqual(token, adminToken) || adminToken.length < 32) {
          return json(response, 401, { error: 'Unauthorized.' });
        }
        if (crawlActive) return json(response, 409, { error: 'A Bolt crawl is already running.' });
        const body = await readJson(request);
        const seeds = Array.isArray(body?.seeds) ? body.seeds : [body?.url];
        const filtered = seeds.filter(seed => typeof seed === 'string').slice(0, MAX_SEEDS);
        if (!filtered.length) return json(response, 400, { error: 'Provide at least one seed URL.' });
        crawlActive = true;
        try {
          const result = await crawler.crawl(filtered);
          return json(response, 200, { engine: 'Bolt', ...result });
        } finally {
          crawlActive = false;
        }
      }
      return json(response, 404, { error: 'Not found.' });
    } catch (error) {
      return json(response, error.status || 500, {
        error: error.status ? error.message : 'Bolt Search request failed.'
      });
    }
  });

  return { server, index, crawler, importer };
}

if (require.main === module) {
  const port = Number(process.env.BOLT_SEARCH_PORT || 8787);
  const token = process.env.BOLT_SEARCH_ADMIN_TOKEN || '';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    process.stderr.write('BOLT_SEARCH_PORT must be a valid TCP port.\n');
    process.exitCode = 1;
  } else if (token.length < 32) {
    process.stderr.write('Set BOLT_SEARCH_ADMIN_TOKEN to a random secret of at least 32 characters.\n');
    process.exitCode = 1;
  } else {
    const { server } = createBoltSearchServer();
    server.listen(port, '0.0.0.0', () => {
      process.stdout.write('Bolt Search listening on port ' + port + '\n');
    });
  }
}

module.exports = { createBoltSearchServer, safeTokenEqual };
