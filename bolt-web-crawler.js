'use strict';

const dns = require('node:dns/promises');
const net = require('node:net');
const { extractPage } = require('./bolt-search-crawler');

const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 2 * 1024 * 1024;

function isAllowedUrl(value) {
  let url;
  try { url = new URL(value); } catch (_) { return false; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) {
    const octets = host.split('.').map(Number);
    if (octets.some(part => part > 255) || octets[0] === 0 || octets[0] === 10 ||
        octets[0] === 127 || octets[0] >= 224 ||
        (octets[0] === 169 && octets[1] === 254) ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168) ||
        (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127)) return false;
  }
  if (host.includes(':')) return false;
  return true;
}

function isPublicAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const parts = address.split('.').map(Number);
    const [a, b, c] = parts;
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113));
  }
  if (version === 6) {
    const first = parseInt(address.split(':')[0] || '0', 16);
    return first >= 0x2000 && first <= 0x3fff && !/^2001:db8:/i.test(address);
  }
  return false;
}

function parseRobots(text, agent = 'BoltBot') {
  const groups = [];
  const sitemaps = [];
  let group = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === 'sitemap') { if (value) sitemaps.push(value); continue; }
    if (key === 'user-agent') {
      if (!group || group.hasRules) {
        group = { agents: [], rules: [], hasRules: false };
        groups.push(group);
      }
      group.agents.push(value.toLowerCase());
    } else if (group && (key === 'allow' || key === 'disallow')) {
      group.hasRules = true;
      if (value) group.rules.push({ allow: key === 'allow', path: value });
    }
  }
  const exact = groups.filter(item => item.agents.includes(agent.toLowerCase()));
  const selected = exact.length ? exact : groups.filter(item => item.agents.includes('*'));
  const rules = selected.flatMap(item => item.rules);
  return {
    rules,
    sitemaps,
    allowed(pathname) {
      let winner = null;
      for (const rule of rules) {
        if (pathname.startsWith(rule.path) &&
            (!winner || rule.path.length > winner.path.length ||
             (rule.path.length === winner.path.length && rule.allow))) winner = rule;
      }
      return !winner || winner.allow;
    }
  };
}

function parseSitemap(xml, baseUrl) {
  const base = new URL(baseUrl);
  const locations = [];
  const seen = new Set();
  const expression = /<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi;
  let match;
  while ((match = expression.exec(String(xml || ''))) && locations.length < 1000) {
    const value = match[1].replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>').trim();
    try {
      const target = new URL(value, base);
      target.hash = '';
      if (target.origin !== base.origin || !isAllowedUrl(target.href) || seen.has(target.href)) continue;
      seen.add(target.href);
      locations.push(target.href);
    } catch (_) {}
  }
  return locations;
}

class BoltWebCrawler {
  constructor(options = {}) {
    if (!options.index) throw new TypeError('A Bolt Search index is required.');
    if (typeof options.fetch !== 'function') throw new TypeError('A fetch implementation is required.');
    this.index = options.index;
    this.fetch = options.fetch;
    this.resolveHost = options.resolveHost || (hostname => dns.lookup(hostname, { all: true, verbatim: true }));
    this.maxPages = Math.max(1, Math.min(500, options.maxPages || 50));
    this.maxDepth = Math.max(0, Math.min(5, options.maxDepth ?? 2));
    this.delayMs = Math.max(0, Math.min(30000, options.delayMs ?? 1000));
    this.robotsCache = new Map();
    this.lastRequest = new Map();
  }

  async _request(url) {
    let current = new URL(url);
    const initialOrigin = current.origin;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      if (!isAllowedUrl(current.href)) throw new Error('Crawler blocked a non-public or unsupported URL.');
      if (current.origin !== initialOrigin) throw new Error('Crawler blocked a cross-origin redirect.');
      const addresses = net.isIP(current.hostname)
        ? [{ address: current.hostname }]
        : await this.resolveHost(current.hostname);
      if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) {
        throw new Error('Crawler blocked a host that resolves to a non-public IP address.');
      }
      const response = await this.fetch(current.href, {
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': 'BoltBot/1.0 (+https://github.com/niklas-h1y/Bolt-Browser)',
          'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.8'
        }
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers?.get?.('location');
        if (!location || redirects === MAX_REDIRECTS) throw new Error('Crawler redirect limit exceeded.');
        current = new URL(location, current);
        continue;
      }
      return { response, url: current.href };
    }
    throw new Error('Crawler redirect limit exceeded.');
  }

  async _robots(origin) {
    if (this.robotsCache.has(origin)) return this.robotsCache.get(origin);
    let policy = parseRobots('');
    try {
      const { response } = await this._request(origin + '/robots.txt');
      if (response.ok) policy = parseRobots((await response.text()).slice(0, 100000));
    } catch (_) {}
    this.robotsCache.set(origin, policy);
    return policy;
  }

  async _politeRequest(url) {
    const origin = new URL(url).origin;
    const previous = this.lastRequest.get(origin) || 0;
    const wait = this.delayMs - (Date.now() - previous);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    this.lastRequest.set(origin, Date.now());
    return this._request(url);
  }

  async crawl(seeds) {
    const initial = Array.isArray(seeds) ? seeds : [seeds];
    const queue = [];
    const seen = new Set();
    for (const seed of initial) {
      if (typeof seed !== 'string' || !isAllowedUrl(seed)) continue;
      const url = new URL(seed);
      url.hash = '';
      if (!seen.has(url.href)) {
        seen.add(url.href);
        queue.push({ url: url.href, depth: 0, origin: url.origin });
      }
    }
    const result = { visited: 0, indexed: 0, skipped: 0, errors: [] };
    const sitemapOrigins = new Set();
    while (queue.length && result.visited < this.maxPages) {
      const item = queue.shift();
      result.visited++;
      try {
        const policy = await this._robots(item.origin);
        if (!sitemapOrigins.has(item.origin)) {
          sitemapOrigins.add(item.origin);
          for (const sitemapUrl of policy.sitemaps) {
            try {
              const sitemap = new URL(sitemapUrl, item.origin);
              if (sitemap.origin === item.origin && isAllowedUrl(sitemap.href) && !seen.has(sitemap.href)) {
                seen.add(sitemap.href);
                queue.push({ url: sitemap.href, depth: 0, origin: item.origin, sitemap: true });
              }
            } catch (_) {}
          }
        }
        const pathname = new URL(item.url).pathname;
        if (!policy.allowed(pathname)) {
          result.skipped++;
          continue;
        }
        const { response, url } = await this._politeRequest(item.url);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const contentType = response.headers?.get?.('content-type') || '';
        if (item.sitemap) {
          if (!/xml|text\/plain/i.test(contentType)) { result.skipped++; continue; }
          const xml = await response.text();
          if (Buffer.byteLength(xml, 'utf8') > MAX_HTML_BYTES) { result.skipped++; continue; }
          for (const location of parseSitemap(xml, item.origin)) {
            if (seen.has(location)) continue;
            seen.add(location);
            queue.push({ url: location, depth: 0, origin: item.origin });
          }
          continue;
        }
        if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
          result.skipped++;
          continue;
        }
        const declaredLength = Number(response.headers?.get?.('content-length') || 0);
        if (declaredLength > MAX_HTML_BYTES) {
          result.skipped++;
          continue;
        }
        const html = await response.text();
        if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
          result.skipped++;
          continue;
        }
        const page = extractPage(html, url);
        if (!page.noindex && page.content) {
          await this.index.upsert({
            title: page.title,
            url: page.url,
            content: page.description + '\n' + page.content
          });
          result.indexed++;
        } else {
          result.skipped++;
        }
        if (item.depth < this.maxDepth) {
          for (const link of page.links) {
            const target = new URL(link);
            if (target.origin !== item.origin || seen.has(target.href) || !isAllowedUrl(target.href)) continue;
            seen.add(target.href);
            queue.push({ url: target.href, depth: item.depth + 1, origin: item.origin });
          }
        }
      } catch (error) {
        result.errors.push({ url: item.url, message: error.message });
      }
    }
    if (this.index.filePath) await this.index.save();
    return result;
  }
}

module.exports = { BoltWebCrawler, isAllowedUrl, isPublicAddress, parseRobots, parseSitemap };
