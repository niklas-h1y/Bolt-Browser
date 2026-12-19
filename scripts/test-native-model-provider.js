'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { NativeModelProvider, encodeRunnerRequest } = require('../boltai/native-model-provider');

test('encodes a binary request with piece lengths and generation limit', () => {
  const frame = encodeRunnerRequest(['Hello', ' ', 'world'], 32);
  assert.equal(frame.readUInt32LE(0), 3);
  let offset = 4;
  for (const expected of ['Hello', ' ', 'world']) {
    const length = frame.readUInt32LE(offset); offset += 4;
    assert.equal(frame.toString('utf8', offset, offset + length), expected);
    offset += length;
  }
  assert.equal(frame.readUInt32LE(offset), 32);
});

test('native provider waits for handshake and streams decoded chunks', async () => {
  const fakeRunner = path.join(__dirname, 'fake-native-runner.cjs');
  const provider = new NativeModelProvider({
    runnerPath: process.execPath,
    runnerArgs: [fakeRunner],
    modelDirectory: 'unused',
    addedTokensPath: path.join(__dirname, '..', 'boltai', 'testdata', 'added_tokens.tsv'),
    maxNewTokens: 16
  });
  try {
    let output = '';
    for await (const chunk of provider.generate('<|im_start|>assistant\nHello')) {
      output += chunk;
    }
    assert.equal(output, 'Hello world');
  } finally {
    provider.dispose();
  }
});

test('rejects malformed runner request arguments', () => {
  assert.throws(() => encodeRunnerRequest([], 16), /Invalid native generation request/);
  assert.throws(() => encodeRunnerRequest([''], 16), /non-empty strings/);
  assert.throws(() => encodeRunnerRequest(['ok'], 0), /Invalid native generation request/);
});
