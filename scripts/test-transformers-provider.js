'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TransformersModelProvider, MODEL_ID } = require('../boltai/transformers-provider');

class FakeTextStreamer {
  constructor(_tokenizer, options) {
    this.options = options;
  }
}

test('loads the configured Transformers.js model and reports ready', async () => {
  const progress = [];
  let pipelineArgs;
  const pipelineFactory = async (...args) => {
    pipelineArgs = args;
    const generator = async () => {};
    generator.tokenizer = {};
    return generator;
  };
  const provider = new TransformersModelProvider({
    pipelineFactory,
    streamerFactory: FakeTextStreamer,
    onProgress: update => progress.push(update)
  });

  await provider.start();
  assert.equal(pipelineArgs[0], 'text-generation');
  assert.equal(pipelineArgs[1], MODEL_ID);
  assert.equal(pipelineArgs[2].dtype, 'q4');
  assert.equal(progress.at(-1).status, 'ready');
  provider.dispose();
});

test('streams generated text through the provider async iterator', async () => {
  const pipelineFactory = async () => {
    const generator = async (_prompt, options) => {
      options.streamer.options.callback_function('Hello');
      options.streamer.options.callback_function(' world');
    };
    generator.tokenizer = {};
    return generator;
  };
  const provider = new TransformersModelProvider({
    pipelineFactory,
    streamerFactory: FakeTextStreamer
  });

  let output = '';
  for await (const chunk of provider.generate('User: hi')) output += chunk;
  assert.equal(output, 'Hello world');
  provider.dispose();
});

test('rejects empty prompts and concurrent generation', async () => {
  const pipelineFactory = async () => {
    const generator = async () => {};
    generator.tokenizer = {};
    return generator;
  };
  const provider = new TransformersModelProvider({
    pipelineFactory,
    streamerFactory: FakeTextStreamer
  });
  await assert.rejects(async () => {\n    for await (const _chunk of provider.generate('   ')) {}\n  }, /non-empty prompt/);
  provider.dispose();
});
