'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const FORMAT_VERSION = 1;
const MAX_DOCUMENTS = 100000;
const MAX_CONTENT_LENGTH = 200000;
const MAX_RESULTS = 50;

function tokenize(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
}

function normalizeDocument(input) {
  if (!input || typeof input !== 'object') throw new TypeError('A document is required.');
  const title = String(input.title || '').trim().slice(0, 1000);
  const url = String(input.url || '').trim();
  const content = String(input.content || input.text || '').slice(0, MAX_CONTENT_LENGTH);
  if (!title) throw new TypeError('Document title is required.');
  let parsed;
  try { parsed = new URL(url); } catch (_) { throw new TypeError('Document URL must be valid HTTP or HTTPS.'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new TypeError('Document URL must be valid HTTP or HTTPS.');
  }
  if (!content.trim()) throw new TypeError('Document content is required.');
  const updatedAt = Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now();
  return {
    id: parsed.href,
    title,
    url: parsed.href,
    content,
    updatedAt
  };
}

function makeSnippet(content, terms, maxLength = 220) {
  const text = String(content || '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;
  const lower = text.toLocaleLowerCase();
  let at = -1;
  for (const term of terms) {
    at = lower.indexOf(term);
    if (at >= 0) break;
  }
  const start = Math.max(0, (at < 0 ? 0 : at) - Math.floor(maxLength / 3));
  return (start ? '…' : '') + text.slice(start, start + maxLength).trim() +
    (start + maxLength < text.length ? '…' : '');
}

class BoltSearchIndex {
  constructor(options = {}) {
    this.filePath = options.filePath || null;
    this.documents = new Map();
    this.inverted = new Map();
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return this;
    if (this.filePath) {
      let raw;
      try { raw = await fs.readFile(this.filePath, 'utf8'); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (raw) {
        const data = JSON.parse(raw);
        if (!data || data.version !== FORMAT_VERSION || !Array.isArray(data.documents)) {
          throw new Error('Bolt Search index has an unsupported or invalid format.');
        }
        if (data.documents.length > MAX_DOCUMENTS) throw new Error('Bolt Search index exceeds its document limit.');
        for (const item of data.documents) this._insert(normalizeDocument(item));
      }
    }
    this.loaded = true;
    return this;
  }

  _insert(document) {
    this._averageLength = null;
    const previous = this.documents.get(document.id);
    if (previous) this._removeTerms(previous);
    this.documents.set(document.id, document);
    const counts = new Map();
    for (const term of tokenize(document.title + ' ' + document.content)) {
      counts.set(term, (counts.get(term) || 0) + 1);
    }
    for (const [term, count] of counts) {
      let postings = this.inverted.get(term);
      if (!postings) this.inverted.set(term, postings = new Map());
      postings.set(document.id, {
        count,
        titleCount: tokenize(document.title).filter(token => token === term).length
      });
    }
  }

  _removeTerms(document) {
    const terms = new Set(tokenize(document.title + ' ' + document.content));
    for (const term of terms) {
      const postings = this.inverted.get(term);
      if (!postings) continue;
      postings.delete(document.id);
      if (!postings.size) this.inverted.delete(term);
    }
  }

  async upsert(input) {
    await this.load();
    const document = normalizeDocument(input);
    if (!this.documents.has(document.id) && this.documents.size >= MAX_DOCUMENTS) {
      throw new Error('Bolt Search index has reached its document limit.');
    }
    this._insert(document);
    return { id: document.id, indexed: true, documentCount: this.documents.size };
  }

  async remove(url) {
    await this.load();
    let id;
    try { id = new URL(url).href; } catch (_) { return false; }
    const document = this.documents.get(id);
    if (!document) return false;
    this._removeTerms(document);
    this.documents.delete(id);
    this._averageLength = null;
    return true;
  }

  async search(query, options = {}) {
    await this.load();
    const terms = [...new Set(tokenize(query))];
    if (!terms.length) return [];
    const limit = Math.max(1, Math.min(MAX_RESULTS, Number.isInteger(options.limit) ? options.limit : 10));
    const total = this.documents.size;
    const scores = new Map();
    for (const term of terms) {
      const postings = this.inverted.get(term);
      if (!postings) continue;
      const df = postings.size;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      for (const [id, posting] of postings) {
        const doc = this.documents.get(id);
        const length = tokenize(doc.title + ' ' + doc.content).length || 1;
        const averageLength = this._averageLength || (this._averageLength =
          [...this.documents.values()].reduce((sum, item) =>
            sum + tokenize(item.title + ' ' + item.content).length, 0) / Math.max(1, total));
        const k1 = 1.2;
        const b = 0.75;
        const denominator = posting.count + k1 * (1 - b + b * length / Math.max(1, averageLength));
        const bm25 = idf * (posting.count * (k1 + 1)) / denominator;
        const titleBoost = posting.titleCount * idf * 2.5;
        scores.set(id, (scores.get(id) || 0) + bm25 + titleBoost);
      }
    }
    const phrase = terms.join(' ');
    return [...scores.entries()]
      .map(([id, score]) => {
        const doc = this.documents.get(id);
        const title = doc.title.toLocaleLowerCase();
        const body = doc.content.toLocaleLowerCase();
        const phraseBoost = title.includes(phrase) ? 5 : body.includes(phrase) ? 1.5 : 0;
        return {
          title: doc.title,
          url: doc.url,
          snippet: makeSnippet(doc.content, terms),
          score: score + phraseBoost,
          updatedAt: doc.updatedAt
        };
      })
      .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt || a.url.localeCompare(b.url))
      .slice(0, limit)
      .map(({ score, ...result }) => result);
  }

  async save() {
    await this.load();
    if (!this.filePath) throw new Error('No persistent index path was configured.');
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const data = JSON.stringify({
      version: FORMAT_VERSION,
      documents: [...this.documents.values()]
    });
    const temporary = this.filePath + '.tmp-' + process.pid;
    await fs.writeFile(temporary, data, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporary, this.filePath);
    return { documentCount: this.documents.size };
  }

  get size() {
    return this.documents.size;
  }
}

module.exports = { BoltSearchIndex, tokenize };
