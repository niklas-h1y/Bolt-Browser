'use strict';

const fs = require('node:fs');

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
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new TypeError('At least one chat message is required.');
  }
  const tools = Array.isArray(options.tools) ? options.tools : [];
  const addGenerationPrompt = options.addGenerationPrompt !== false;
  const output = [];

  if (tools.length) {
    output.push('<|im_start|>system\n');
    if (messages[0]?.role === 'system') {
      output.push(String(messages[0].content || ''), '\n\n');
    }
    output.push(
      '# Tools\n\nYou may call one or more functions to assist with the user query.\n\n' +
      'You are provided with function signatures within <tools></tools> XML tags:\n<tools>'
    );
    for (const tool of tools) output.push('\n', JSON.stringify(tool));
    output.push(
      '\n</tools>\n\nFor each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:\n' +
      '<tool_call>\n{"name": <function-name>, "arguments": <args-json-object>}\n</tool_call><|im_end|>\n'
    );
  } else if (messages[0]?.role === 'system') {
    output.push('<|im_start|>system\n', String(messages[0].content || ''), '<|im_end|>\n');
  }

  let previousTool = false;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || typeof message !== 'object' ||
        !['system', 'user', 'assistant', 'tool'].includes(message.role)) {
      throw new TypeError('Unsupported chat message role.');
    }
    const content = typeof message.content === 'string' ? message.content : '';
    if (message.role === 'system' && index === 0) continue;
    if (message.role === 'user' || message.role === 'system') {
      output.push('<|im_start|>', message.role, '\n', content, '<|im_end|>\n');
      previousTool = false;
    } else if (message.role === 'assistant') {
      output.push('<|im_start|>assistant\n', content);
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      for (let callIndex = 0; callIndex < calls.length; callIndex += 1) {
        const call = calls[callIndex]?.function || calls[callIndex];
        if (!call || typeof call.name !== 'string') throw new TypeError('Invalid assistant tool call.');
        if ((callIndex === 0 && content) || callIndex > 0) output.push('\n');
        const args = typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments || {});
        output.push('<tool_call>\n{"name": "', call.name, '", "arguments": ', args, '}\n</tool_call>');
      }
      output.push('<|im_end|>\n');
      previousTool = false;
    } else if (message.role === 'tool') {
      if (!previousTool) output.push('<|im_start|>user');
      output.push('\n<tool_response>\n', content, '\n</tool_response>');
      if (index === messages.length - 1 || messages[index + 1]?.role !== 'tool') {
        output.push('<|im_end|>\n');
        previousTool = false;
      } else {
        previousTool = true;
      }
    }
  }

  if (addGenerationPrompt) output.push('<|im_start|>assistant\n');
  return output.join('');
}

module.exports = {
  pretokenizeQwen2,
  loadAddedTokens,
  buildQwen3ChatPrompt
};
