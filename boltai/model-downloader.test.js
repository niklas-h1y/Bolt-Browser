'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {
  safeModelPath,
  requiredModelFiles
} = require('./model-downloader');

test('model file paths cannot escape the model directory', () => {
  const root = path.join(os.tmpdir(), 'boltai-model-test');
  assert.equal(safeModelPath(root, 'model-00001-of-00003.safetensors'),
    path.join(root, 'model-00001-of-00003.safetensors'));
  for (const unsafe of ['../secret', '/absolute/file', '..\\secret', 'a/../secret', '']) {
    assert.throws(() => safeModelPath(root, unsafe), /unsafe file path/);
  }
});

test('weight index produces the complete unique shard list', () => {
  const index = { weight_map: {
    'model.embed_tokens.weight': 'model-00001-of-00003.safetensors',
    'model.layers.0.q_proj.weight': 'model-00001-of-00003.safetensors',
    'model.layers.1.q_proj.weight': 'model-00002-of-00003.safetensors',
    'model.norm.weight': 'model-00003-of-00003.safetensors'
  } };
  const files = requiredModelFiles(index);
  assert.deepEqual(files.slice(0, 4), [
    'config.json', 'generation_config.json',
    'model.safetensors.index.json', 'tokenizer.json'
  ]);
  assert.deepEqual(files.slice(4), [
    'model-00001-of-00003.safetensors',
    'model-00002-of-00003.safetensors',
    'model-00003-of-00003.safetensors'
  ]);
});

test('rejects malformed or unsafe shard indexes', () => {
  assert.throws(() => requiredModelFiles(null), /malformed/);
  assert.throws(() => requiredModelFiles({ weight_map: {} }), /unsupported shard/);
  assert.throws(() => requiredModelFiles({ weight_map: {
    x: '../weights.safetensors'
  } }), /unsupported shard/);
});
