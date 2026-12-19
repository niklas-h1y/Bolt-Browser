'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const exporter = path.join(__dirname, 'export-qwen-tokenizer.js');

test('exporter merges added token IDs into vocab and writes added-token table', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bolt-tokenizer-export-'));
  try {
    const input = path.join(root, 'tokenizer.json');
    const output = path.join(root, 'out');
    fs.writeFileSync(input, JSON.stringify({
      model: { type: 'BPE', vocab: { a: 0, b: 1 }, merges: [['a', 'b']] },
      added_tokens: [{ id: 2, content: '<|im_start|>', special: true }]
    }));
    const result = spawnSync(process.execPath, [exporter, input, output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const vocab = fs.readFileSync(path.join(output, 'vocab.tsv'), 'utf8');
    const added = fs.readFileSync(path.join(output, 'added_tokens.tsv'), 'utf8');
    const merges = fs.readFileSync(path.join(output, 'merges.tsv'), 'utf8');
    assert.match(vocab, /2\t<\|im_start\|>/);
    assert.match(added, /2\t<\|im_start\|>/);
    assert.match(merges, /a\tb/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('exporter rejects added-token ID collisions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bolt-tokenizer-collision-'));
  try {
    const input = path.join(root, 'tokenizer.json');
    fs.writeFileSync(input, JSON.stringify({
      model: { type: 'BPE', vocab: { a: 0 }, merges: [] },
      added_tokens: [{ id: 0, content: '<|wrong|>', special: true }]
    }));
    const result = spawnSync(process.execPath, [exporter, input, path.join(root, 'out')], {
      encoding: 'utf8'
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /conflicts with an existing vocabulary entry/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
