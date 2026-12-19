'use strict';

function decodeCodePoint(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff ||
      (value >= 0xd800 && value <= 0xdfff)) return '\\uFFFD';
  return String.fromCodePoint(value);
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => decodeCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => decodeCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ');
}

function stripMarkup(value) {
  return decodeHtml(String(value || '').replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ').trim());
}

/* DuckDuckGo supplies live web results; Bolt owns the search page, navigation,
 * presentation, and integration. The provider can be swapped independently. */
async function searchWeb(query, fetchImpl) {
  const q = String(query || '').trim().slice(0, 400);
  if (!q) return [];
  if (typeof fetchImpl !== 'function') throw new Error('Bolt Search is unavailable.');
  const response = await fetchImpl('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BoltBrowser/1.0; +https://github.com/niklas-h1y/Bolt-Browser)', 'Accept': 'text/html' }
  });
  if (!response || !response.ok) throw new Error('The search provider returned HTTP ' + (response?.status || 'unknown') + '.');
  const html = await response.text();
  const results = [];
  const seen = new Set();
  const expression = /<a\b[^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a\b[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/a>)?/gi;
  let match;
  while ((match = expression.exec(html)) && results.length < 10) {
    let href = decodeHtml(match[1]);
    let url;
    try {
      const parsed = new URL(href, 'https://duckduckgo.com');
      url = parsed.searchParams.get('uddg') || parsed.href;
      const safe = new URL(url);
      if (!['http:', 'https:'].includes(safe.protocol) || safe.username || safe.password) continue;
      url = safe.href;
    } catch (_) { continue; }
    if (seen.has(url)) continue;
    const title = stripMarkup(match[2]);
    const snippet = stripMarkup(match[3] || '');
    if (!title) continue;
    seen.add(url);
    results.push({ title, url, snippet });
  }
  return results;
}

module.exports = { searchWeb };
