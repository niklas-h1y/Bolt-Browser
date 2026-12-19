'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const { pretokenizeQwen2, loadAddedTokens } = require('../boltai-tokenizer');

const MAX_FRAME_BYTES = 64 * 1024 * 1024;

class FrameQueue {
  constructor() {
    this.items = [];
    this.waiters = [];
    this.done = false;
    this.error = null;
  }
  push(value) {
    if (this.done) return;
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
    if (this.done) return this.error ? Promise.reject(this.error) : Promise.resolve({ value: undefined, done: true });
    return new Promise(resolve => this.waiters.push(resolve));
  }
  [Symbol.asyncIterator]() { return this; }
}

function u32(value) {
  const buffer = Buffer.allocUnsafe(4);
  buffer.writeUInt32LE(value >>> 0);
  return buffer;
}

function encodeRunnerRequest(pieces, maxNewTokens) {
  if (!Array.isArray(pieces) || pieces.length === 0 || pieces.length > 100000 ||
      !Number.isInteger(maxNewTokens) || maxNewTokens <= 0 || maxNewTokens > 8192) {
    throw new TypeError('Invalid native generation request.');
  }
  const frames = [u32(pieces.length)];
  let total = 4;
  for (const piece of pieces) {
    if (typeof piece !== 'string' || !piece.length) throw new TypeError('Tokenizer pieces must be non-empty strings.');
    const bytes = Buffer.from(piece, 'utf8');
    if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new RangeError('Tokenizer piece exceeds the native limit.');
    total += 4 + bytes.length;
    if (total > MAX_FRAME_BYTES) throw new RangeError('Prompt exceeds the native request limit.');
    frames.push(u32(bytes.length), bytes);
  }
  frames.push(u32(maxNewTokens));
  return Buffer.concat(frames, total + 4);
}

class NativeModelProvider {
  constructor(options = {}) {
    if (typeof options.runnerPath !== 'string' || !options.runnerPath) {
      throw new TypeError('NativeModelProvider requires runnerPath.');
    }
    if (typeof options.modelDirectory !== 'string' || !options.modelDirectory) {
      throw new TypeError('NativeModelProvider requires modelDirectory.');
    }
    this.runnerPath = options.runnerPath;
    this.runnerArgs = Array.isArray(options.runnerArgs) ? options.runnerArgs.slice() : [
      options.modelDirectory,
      String(options.contextCapacity || 1024),
      String(options.seed || 1)
    ];
    this.specialTokens = options.specialTokens || loadAddedTokens(
      options.addedTokensPath || path.join(options.modelDirectory, 'added_tokens.tsv')
    );
    this.maxNewTokens = options.maxNewTokens || 256;
    this.child = null;
    this.buffer = Buffer.alloc(0);
    this.startPromise = null;
    this.started = false;
    this.current = null;
    this.stderr = '';
  }

  start() {
    if (this.started && this.child && !this.child.killed) return Promise.resolve();
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise((resolve, reject) => {
      this.buffer = Buffer.alloc(0);
      this.stderr = '';
      this.started = false;
      const child = spawn(this.runnerPath, this.runnerArgs, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      this.child = child;
      let settled = false;
      const startupTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new Error('Native BoltAI runner did not become ready in time.'));
      }, 120000);
      child.stdout.on('data', chunk => {
        this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : Buffer.from(chunk);
        if (!this.started) {
          if (this.buffer.length < 8) return;
          if (this.buffer.toString('ascii', 0, 4) !== 'BOLT') {
            settled = true;
            clearTimeout(startupTimer);
            reject(new Error('Native BoltAI runner returned an invalid startup handshake.'));
            child.kill();
            return;
          }
          const status = this.buffer.readUInt32LE(4);
          if (status !== 0) {
            if (this.buffer.length < 12) return;
            const length = this.buffer.readUInt32LE(8);
            if (length > MAX_FRAME_BYTES || this.buffer.length < 12 + length) return;
            const message = this.buffer.toString('utf8', 12, 12 + length);
            this.buffer = this.buffer.subarray(12 + length);
            settled = true;
            clearTimeout(startupTimer);
            reject(new Error(message || 'Native BoltAI runner failed to load the model.'));
            child.kill();
            return;
          }
          this.buffer = this.buffer.subarray(8);
          this.started = true;
          settled = true;
          clearTimeout(startupTimer);
          resolve();
        }
        this._consumeResponseFrames();
      });
      child.stderr.on('data', chunk => {
        this.stderr = (this.stderr + chunk.toString('utf8')).slice(-8192);
      });
      child.once('error', error => {
        if (!settled) {
          settled = true;
          clearTimeout(startupTimer);
          reject(error);
        }
        if (this.current) this.current.queue.end(error);
      });
      child.once('exit', (code, signal) => {
        const error = new Error('Native BoltAI runner exited (' + (signal || code) + ').' +
          (this.stderr ? ' ' + this.stderr : ''));
        this.started = false;
        this.child = null;
        this.startPromise = null;
        if (!settled) {
          settled = true;
          clearTimeout(startupTimer);
          reject(error);
        }
        if (this.current) this.current.queue.end(error);
      });
    }).finally(() => {
      if (!this.started) this.startPromise = null;
    });
    return this.startPromise;
  }

  _consumeResponseFrames() {
    const current = this.current;
    if (!current) return;
    if (current.status === null) {
      if (this.buffer.length < 4) return;
      current.status = this.buffer.readUInt32LE(0);
      this.buffer = this.buffer.subarray(4);
      if (current.status > 1) {
        current.queue.end(new Error('Native BoltAI runner sent an invalid response status.'));
        this.current = null;
        return;
      }
    }
    for (;;) {
      if (this.buffer.length < 4) return;
      const length = this.buffer.readUInt32LE(0);
      if (length > MAX_FRAME_BYTES) {
        current.queue.end(new Error('Native BoltAI response frame exceeded the size limit.'));
        this.current = null;
        return;
      }
      if (this.buffer.length < 4 + length) return;
      const frame = this.buffer.subarray(4, 4 + length);
      this.buffer = this.buffer.subarray(4 + length);
      if (length === 0) {
        const error = current.status === 1
          ? new Error(current.errorText || 'Native BoltAI generation failed.')
          : null;
        current.queue.end(error);
        this.current = null;
        return;
      }
      if (current.status === 1) current.errorText += frame.toString('utf8');
      else current.queue.push(Buffer.from(frame));
    }
  }

  async *generate(prompt, options = {}) {
    await this.start();
    if (this.current) throw new Error('The native model already has an active generation.');
    const pieces = pretokenizeQwen2(prompt, this.specialTokens);
    const maxNewTokens = options.maxNewTokens || this.maxNewTokens;
    const request = encodeRunnerRequest(pieces, maxNewTokens);
    const queue = new FrameQueue();
    this.current = { queue, status: null, errorText: '' };
    const abort = () => {
      const error = new Error('Generation cancelled.');
      queue.end(error);
      if (this.child) this.child.kill();
    };
    if (options.signal) {
      if (options.signal.aborted) abort();
      else options.signal.addEventListener('abort', abort, { once: true });
    }
    try {
      if (!this.child || !this.child.stdin.writable) throw new Error('Native BoltAI runner is not writable.');
      this.child.stdin.write(request);
      const decoder = new TextDecoder('utf-8');
      for await (const frame of queue) {
        const text = decoder.decode(frame, { stream: true });
        if (text) yield text;
      }
      const tail = decoder.decode();
      if (tail) yield tail;
    } finally {
      if (options.signal) options.signal.removeEventListener('abort', abort);
      if (this.current && this.current.queue === queue) this.current = null;
    }
  }

  dispose() {
    if (this.current) this.current.queue.end(new Error('Native model provider disposed.'));
    this.current = null;
    if (this.child) this.child.kill();
    this.child = null;
    this.started = false;
    this.startPromise = null;
  }
}

module.exports = { NativeModelProvider, encodeRunnerRequest };
