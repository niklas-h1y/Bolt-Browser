'use strict';

const fs = require('node:fs');
const { applyQwen3ChatTemplate } = require('./boltai/chat-template');

const PRETOKENIZER = /(?:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]|\s+(?!\S)|\s+/giu;

function splitNormalText(text, output) {
  PRETOKENIZER.lastIndex = 0;
  let offset = 0;
  let match;
  while ((match = PRETOKENIZER.exec(text)) !== null) {
    if (match.index !== offset || match[0].length === 0) {
      throw new Error('Qwen2 pre-tokenizer could not cover the input exactly.');
    }
    output.push(match[0]);
    offset += match[0].length;
  }
  if (offset !== text.length) {
    throw new Error('Qwen2 pre-tokenizer left unconsumed input.');
  }
}

function pretokenizeQwen2(text, specialTokens = []) {
  if (typeof text !== 'string') throw new TypeError('Tokenizer input must be a string.');
  const specials = [...new Set(specialTokens.filter(token =>
    typeof token === 'string' && token.length > 0
  ))].sort((a, b) => b.length - a.length);
  if (!specials.length) {
    const pieces = [];
    splitNormalText(text, pieces);
    return pieces;
  }

  const pieces = [];
  let cursor = 0;
  while (cursor < text.length) {
    let nextIndex = -1;
    let nextToken = '';
    for (const token of specials) {
      const index = text.indexOf(token, cursor);
      if (index >= 0 && (nextIndex < 0 || index < nextIndex ||
          (index === nextIndex && token.length > nextToken.length))) {
        nextIndex = index;
        nextToken = token;
      }
    }
    if (nextIndex < 0) {
      splitNormalText(text.slice(cursor), pieces);
      break;
    }
    if (nextIndex > cursor) splitNormalText(text.slice(cursor, nextIndex), pieces);
    pieces.push(nextToken);
    cursor = nextIndex + nextToken.length;
  }
  return pieces;
}

function loadAddedTokens(path) {
  const tokens = [];
  for (const line of fs.readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const tab = line.indexOf('\t');
    if (tab <= 0) throw new Error('Malformed added_tokens.tsv entry.');
    const id = Number(line.slice(0, tab));
    const token = line.slice(tab + 1);
    if (!Number.isSafeInteger(id) || id < 0 || !token) {
      throw new Error('Invalid added token.');
    }
    tokens.push(token);
  }
  return tokens;
}

function buildQwen3ChatPrompt(messages, options = {}) {
  return applyQwen3ChatTemplate(messages, options);
}

module.exports = {
  pretokenizeQwen2,
  loadAddedTokens,
  buildQwen3ChatPrompt
};
