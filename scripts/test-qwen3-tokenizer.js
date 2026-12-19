'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  pretokenizeQwen2,
  buildQwen3ChatPrompt
} = require('../boltai-tokenizer');

test('splits Qwen2 byte-level pre-tokenizer pieces without losing text', () => {
  const samples = [
    'Hello world!',
    "Don't stop; we're testing.",
    '1234567890',
    '你好，世界！',
    'line one\nline two\n',
    '   trailing spaces   ',
    'emoji 😀 and symbols +-=',
    'Mixed café Ελληνικά русский العربية हिन्दी 日本語 한국어'
  ];
  for (const sample of samples) {
    assert.equal(pretokenizeQwen2(sample).join(''), sample);
  }
});

test('applies Qwen2 contractions, number grouping and punctuation boundaries', () => {
  assert.deepEqual(pretokenizeQwen2("don't"), ['don', "'t"]);
  assert.deepEqual(pretokenizeQwen2('1234567'), ['123', '456', '7']);
  assert.deepEqual(pretokenizeQwen2('Hello!'), ['Hello', '!']);
});

test('keeps added special tokens atomic', () => {
  const text = 'Hi<|im_start|>assistant\nhello<|im_end|>';
  const pieces = pretokenizeQwen2(text, ['<|im_start|>', '<|im_end|>']);
  assert.deepEqual(pieces, ['Hi', '<|im_start|>', 'assistant', '\n', 'hello', '<|im_end|>']);
  assert.equal(pieces.join(''), text);
});

test('renders a basic Qwen3 conversation with generation prompt', () => {
  const prompt = buildQwen3ChatPrompt([
    { role: 'system', content: 'You are BoltAI.' },
    { role: 'user', content: 'Hello.' }
  ]);
  assert.equal(prompt,
    '<|im_start|>system\nYou are BoltAI.<|im_end|>\n' +
    '<|im_start|>user\nHello.<|im_end|>\n' +
    '<|im_start|>assistant\n');
});

test('renders tool schemas and tool responses in Qwen3 message format', () => {
  const prompt = buildQwen3ChatPrompt([
    { role: 'user', content: 'Calculate 2+2.' },
    { role: 'assistant', content: '', tool_calls: [
      { function: { name: 'python', arguments: { code: 'print(2+2)' } } }
    ] },
    { role: 'tool', content: '4', name: 'python' },
    { role: 'assistant', content: 'The result is 4.' }
  ], { tools: [{ name: 'python', parameters: { type: 'object' } }] });
  assert.match(prompt, /# Tools/);
  assert.match(prompt, /<tool_call>\n\{"name": "python"/);
  assert.match(prompt, /<tool_response>\n4\n<\/tool_response>/);
  assert.ok(prompt.endsWith('<|im_start|>assistant\n'));
});
