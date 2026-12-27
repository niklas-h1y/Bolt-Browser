'use strict';

const { applyQwen3ChatTemplate, parseQwen3ToolCalls } = require('./chat-template');

const OPEN_TAG = '<tool_call>';
const CLOSE_TAG = '</tool_call>';

function createVisibleStreamer(onDelta) {
  let pending = '';
  let insideTool = false;
  function emit(value) {
    if (value && typeof onDelta === 'function') onDelta(value);
  }
  function consume(chunk) {
    pending += String(chunk);
    for (;;) {
      if (insideTool) {
        const close = pending.indexOf(CLOSE_TAG);
        if (close < 0) {
          const keep = Math.min(pending.length, CLOSE_TAG.length - 1);
          pending = pending.slice(-keep);
          return;
        }
        pending = pending.slice(close + CLOSE_TAG.length);
        insideTool = false;
        continue;
      }
      const open = pending.indexOf(OPEN_TAG);
      if (open >= 0) {
        emit(pending.slice(0, open));
        pending = pending.slice(open + OPEN_TAG.length);
        insideTool = true;
        continue;
      }
      let keep = 0;
      const max = Math.min(pending.length, OPEN_TAG.length - 1);
      for (let n = 1; n <= max; n += 1) {
        if (pending.endsWith(OPEN_TAG.slice(0, n))) keep = n;
      }
      if (pending.length > keep) {
        emit(pending.slice(0, pending.length - keep));
        pending = keep ? pending.slice(-keep) : '';
      }
      return;
    }
  }
  function finish() {
    if (insideTool) throw new Error('Model ended in the middle of a tool call.');
    emit(pending);
    pending = '';
  }
  return { consume, finish };
}

async function collectGeneration(model, prompt, options, onDelta, onReasoning) {
  const generated = await model.generate(prompt, options);
  if (typeof generated !== 'string' && (!generated || typeof generated[Symbol.asyncIterator] !== 'function')) {
    throw new TypeError('Model provider must return text or an async iterable of text chunks.');
  }
  let pending = '';
  let insideThink = false;
  let raw = '';
  let reasoning = '';
  const visibleStreamer = createVisibleStreamer(onDelta);
  const THINK_OPEN = '<think>';
  const THINK_CLOSE = '</think>';
  function emit(value) {
    if (!value) return;
    if (insideThink) {
      reasoning += value;
      if (typeof onReasoning === 'function') onReasoning(value);
    } else {
      raw += value;
      visibleStreamer.consume(value);
    }
  }
  function consume(chunk, final = false) {
    pending += String(chunk || '');
    while (pending) {
      const tag = insideThink ? THINK_CLOSE : THINK_OPEN;
      const at = pending.indexOf(tag);
      if (at >= 0) {
        emit(pending.slice(0, at));
        pending = pending.slice(at + tag.length);
        insideThink = !insideThink;
        continue;
      }
      if (final) {
        emit(pending);
        pending = '';
        break;
      }
      const keep = Math.min(pending.length, tag.length - 1);
      const safe = pending.length - keep;
      if (safe > 0) {
        emit(pending.slice(0, safe));
        pending = pending.slice(safe);
      }
      break;
    }
  }
  if (typeof generated === 'string') {
    consume(generated, true);
  } else {
    for await (const chunk of generated) {
      if (options.signal && options.signal.aborted) throw new Error('Generation cancelled.');
      consume(typeof chunk === 'string' ? chunk : chunk && typeof chunk.text === 'string' ? chunk.text : '');
    }
    consume('', true);
  }
  visibleStreamer.finish();
  return { text: raw, reasoning };
}

class AgentRuntime {
  constructor(options = {}) {
    if (!options.model || typeof options.model.generate !== 'function') {
      throw new TypeError('AgentRuntime requires a model provider with generate().');
    }
    if (!options.registry || typeof options.registry.execute !== 'function' ||
        typeof options.registry.describe !== 'function') {
      throw new TypeError('AgentRuntime requires a ToolRegistry.');
    }
    this.model = options.model;
    this.registry = options.registry;
    this.maxToolRounds = Number.isInteger(options.maxToolRounds) ?
      Math.max(0, Math.min(options.maxToolRounds, 12)) : 6;
  }

  async run(options = {}) {
    const messages = (options.messages || []).map(message => ({ ...message }));
    if (!messages.length) throw new TypeError('At least one conversation message is required.');
    const signal = options.signal;
    let rounds = 0;
    let reasoning = '';
    for (;;) {
      if (signal && signal.aborted) throw new Error('Generation cancelled.');
      const prompt = applyQwen3ChatTemplate(messages, {
        tools: this.registry.describe(),
        addGenerationPrompt: true
      });
      const generated = await collectGeneration(this.model, prompt, { signal }, options.onDelta, options.onReasoning);
      reasoning += generated.reasoning;
      const parsed = parseQwen3ToolCalls(generated.text);
      if (!parsed.calls.length) {
        return { text: parsed.content, reasoning, messages, toolRounds: rounds };
      }
      if (rounds >= this.maxToolRounds) {
        throw new Error('The model exceeded the maximum tool-call rounds.');
      }
      messages.push({
        role: 'assistant',
        content: parsed.content,
        tool_calls: parsed.calls
      });
      for (const call of parsed.calls) {
        if (signal && signal.aborted) throw new Error('Generation cancelled.');
        const fn = call.function;
        let result;
        try {
          result = await this.registry.execute(fn.name, fn.arguments, options.context || {});
        } catch (error) {
          result = JSON.stringify({ error: error.message || String(error) });
        }
        messages.push({
          role: 'tool',
          name: fn.name,
          content: result
        });
        if (typeof options.onToolResult === 'function') {
          options.onToolResult({ name: fn.name, result });
        }
      }
      rounds += 1;
    }
  }
}

module.exports = { AgentRuntime, createVisibleStreamer };
