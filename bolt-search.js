'use strict';

function safeResult(item) {
  if (!item || typeof item !== 'object') return null;
  const title = String(item.title || '').trim().slice(0, 1000);
  const snippet = String(item.snippet || '').trim().slice(0, 2000);
  let url;
  try { url = new URL(String(item.url || '')); } catch (_) { return null; }
  if (!title || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return { title, url: url.href, snippet };
}

function resolveEndpoint(endpoint) {
  const value = String(endpoint || process.env.BOLT_SEARCH_API_URL || '').trim();
  if (!value) throw new Error('Bolt Search is not connected to a Bolt Search server yet.');
  let url;
  try { url = new URL(value); } catch (_) { throw new Error('BOLT_SEARCH_API_URL must be a valid HTTP or HTTPS URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash) {
    throw new Error('BOLT_SEARCH_API_URL must be a clean HTTP or HTTPS base URL.');
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Bolt Search requires HTTPS except for a local development server.');
  }
  return new URL('/search', url).href;
}

async function searchBolt(query, fetchImpl, endpoint) {
  const q = String(query || '').trim().slice(0, 400);
  if (!q) return [];
  if (typeof fetchImpl !== 'function') throw new Error('Bolt Search is unavailable.');
  const url = resolveEndpoint(endpoint);
  const response = await fetchImpl(url + '?q=' + encodeURIComponent(q), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000)
  });
  if (!response || !response.ok) {
    throw new Error('Bolt Search server returned HTTP ' + (response?.status || 'unknown') + '.');
  }
  let payload;
  try { payload = await response.json(); }
  catch (_) { throw new Error('Bolt Search server returned invalid JSON.'); }
  if (!payload || payload.engine !== 'Bolt' || !Array.isArray(payload.results)) {
    throw new Error('The configured endpoint is not a Bolt Search server.');
  }
  return payload.results.slice(0, 10).map(safeResult).filter(Boolean);
}

module.exports = { searchBolt, resolveEndpoint, safeResult };
