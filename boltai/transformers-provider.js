'use strict';

const MODEL_ID = 'onnx-community/Qwen3-0.6B-ONNX';

class AsyncTextQueue {
  constructor() {
    this.items = [];
    this.waiters = [];
    this.done = false;
    this.error = null;
  }

  push(value) {
    if (this.done || !value) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value, done: false });
    else this.items.push(value);
  }

  end(error) {
    if (this.done) return;
    this.done = true;
    this.error = error || null;
    while (this.waiters.length) {
      const waiter = this.waiters.shift();
      if (this.error) waiter(Promise.reject(this.error));
      else waiter({ value: undefined, done: true });
    }
  }

  next() {
    if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
    if (this.done) return this.error
      ? Promise.reject(this.error)
      : Promise.resolve({ value: undefined, done: true });
    return new Promise(resolve => this.waiters.push(resolve));
  }

  [Symbol.asyncIterator]() {
    return this;
  }
}

class TransformersModelProvider {
  constructor(options = {}) {
    this.modelId = options.modelId || MODEL_ID;
    this.cacheDir = options.cacheDir;
    this.maxNewTokens = options.maxNewTokens || 256;
    this.onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    this.pipelineFactory = options.pipelineFactory || null;
    this.streamerFactory = options.streamerFactory || null;
    this.generator = null;
    this.startPromise = null;
    this.generating = false;
  }

  async start() {
    if (this.generator) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      this.onProgress({
        status: 'preparing',
        message: 'Initializing Transformers.js…',
        percent: 0,
        model: this.modelId
      });

      let pipeline;
      let TextStreamer;
      if (this.pipelineFactory && this.streamerFactory) {
        pipeline = this.pipelineFactory;
        TextStreamer = this.streamerFactory;
      } else {
        const transformers = await import('@huggingface/transformers');
        pipeline = transformers.pipeline;
        TextStreamer = transformers.TextStreamer;
        if (transformers.env && this.cacheDir) {
          transformers.env.cacheDir = this.cacheDir;
          transformers.env.useBrowserCache = false;
        }
      }

      this.onProgress({
        status: 'downloading',
        message: 'Loading the quantized Qwen3 model…',
        percent: 1,
        model: this.modelId
      });

      this.generator = await pipeline('text-generation', this.modelId, {
        dtype: 'q4',
        progress_callback: progress => {
          const percent = Number.isFinite(progress && progress.progress)
            ? Math.max(1, Math.min(99, Math.round(progress.progress)))
            : 1;
          const file = progress && (progress.file || progress.name);
          this.onProgress({
            status: 'downloading',
            message: file ? 'Downloading ' + file + '…' : 'Preparing the Qwen3 model…',
            percent,
            model: this.modelId
          });
        }
      });

      this.onProgress({
        status: 'ready',
        message: 'BoltAI ready · Transformers.js',
        percent: 100,
        runtime: 'Transformers.js · ONNX Runtime',
        model: this.modelId
      });
    })().catch(error => {
      this.generator = null;
      throw error;
    }).finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  async *generate(prompt, options = {}) {
    await this.start();
    if (this.generating) throw new Error('BoltAI is already generating a response.');
    if (typeof prompt !== 'string' || !prompt.trim()) {
      throw new TypeError('Transformers.js requires a non-empty prompt.');
    }
    if (options.signal && options.signal.aborted) throw new Error('Generation cancelled.');

    this.generating = true;
    const queue = new AsyncTextQueue();
    const streamer = new (this.streamerFactory || (await import('@huggingface/transformers')).TextStreamer)(
      this.generator.tokenizer,
      {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: text => queue.push(String(text || ''))
      }
    );

    const generation = this.generator(prompt, {
      max_new_tokens: options.maxNewTokens || this.maxNewTokens,
      do_sample: false,
      return_full_text: false,
      streamer
    }).then(() => queue.end()).catch(error => queue.end(error));

    try {
      for await (const chunk of queue) {
        if (options.signal && options.signal.aborted) throw new Error('Generation cancelled.');
        yield chunk;
      }
      await generation;
    } finally {
      this.generating = false;
    }
  }

  dispose() {
    this.generator = null;
    this.startPromise = null;
    this.generating = false;
  }
}

module.exports = { MODEL_ID, TransformersModelProvider, AsyncTextQueue };
