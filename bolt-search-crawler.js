'use strict';

function decodeEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const point = parseInt(hex, 16);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff &&
        !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\uFFFD';
    })
    .replace(/&#(\d+);/g, (_, decimal) => {
      const point = Number(decimal);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff &&
        !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\uFFFD';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function textContent(html) {
  return decodeEntities(String(html || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/section|\/article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractPage(html, pageUrl) {
  const source = String(html || '');
  let base;
  try { base = new URL(pageUrl); } catch (_) { throw new TypeError('A valid page URL is required.'); }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new TypeError('Only public HTTP and HTTPS pages can be parsed.');
  }

  const titleMatch = source.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title = textContent(titleMatch ? titleMatch[1] : '') || base.hostname;
  const descriptionMatch = source.match(/<meta\b(?=[^>]*\bname\s*=\s*["']description["'])[^>]*\bcontent\s*=\s*["']([^"']*)["'][^>]*>/i);
  const description = descriptionMatch ? decodeEntities(descriptionMatch[1]).trim().slice(0, 1000) : '';
  const robotsMatch = source.match(/<meta\b(?=[^>]*\bname\s*=\s*["']robots["'])[^>]*\bcontent\s*=\s*["']([^"']*)["'][^>]*>/i);
  const robots = robotsMatch ? robotsMatch[1].toLowerCase().split(/[\s,]+/) : [];
  const contentMatch = source.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  const content = textContent(contentMatch ? contentMatch[1] : source).slice(0, 200000);
  const links = [];
  const seen = new Set();
  const expression = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
  let match;
  while ((match = expression.exec(source)) && links.length < 500) {
    const href = decodeEntities(match[1] || match[2] || match[3] || '').trim();
    if (!href || href.startsWith('#')) continue;
    try {
      const target = new URL(href, base);
      target.hash = '';
      if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) continue;
      if (target.href === base.href || seen.has(target.href)) continue;
      seen.add(target.href);
      links.push(target.href);
    } catch (_) {}
  }

  return {
    title,
    url: base.href,
    description,
    content,
    links,
    noindex: robots.includes('noindex') || robots.includes('none')
  };
}

module.exports = { extractPage, textContent };
