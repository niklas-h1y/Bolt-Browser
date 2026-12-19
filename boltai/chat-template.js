'use strict';

const TOKENS = {
  imStart: '<|im_start|>',
  imEnd: '<|im_end|>',
  toolCallStart: '<tool_call>',
  toolCallEnd: '</tool_call>',
  toolResponseStart: '<tool_response>',
  toolResponseEnd: '</tool_response>'
};

function contentOf(message) {
  return typeof message.content === 'string' ? message.content : '';
}

function normalizeToolCall(call) {
  const fn = call && call.function ? call.function : call;
  if (!fn || typeof fn.name !== 'string') throw new TypeError('Invalid function tool call.');
  let args = fn.arguments;
  if (typeof args === 'string') args = JSON.parse(args);
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new TypeError('Tool arguments must be a JSON object.');
  }
  return { type: 'function', function: { name: fn.name, arguments: args } };
}

function applyQwen3ChatTemplate(messages, options = {}) {
  if (!Array.isArray(messages)) throw new TypeError('messages must be an array.');
  const tools = Array.isArray(options.tools) ? options.tools : [];
  const addGenerationPrompt = options.addGenerationPrompt !== false;
  const normalized = messages.map(message => {
    if (!message || typeof message.role !== 'string') throw new TypeError('Every message needs a role.');
    return { ...message, content: contentOf(message) };
  });
  let prompt = '';
  if (tools.length) {
    prompt += TOKENS.imStart + 'system\n';
    if (normalized[0] && normalized[0].role === 'system') {
      prompt += normalized[0].content + '\n\n';
    }
    prompt += '# Tools\n\nYou may call one or more functions to assist with the user query.\n\n';
    prompt += 'You are provided with function signatures within <tools></tools> XML tags:\n<tools>';
    for (const tool of tools) prompt += '\n' + JSON.stringify(tool);
    prompt += '\n</tools>\n\nFor each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:\n';
    prompt += '<tool_call>\n{"name": <function-name>, "arguments": <args-json-object>}\n</tool_call>';
    prompt += TOKENS.imEnd + '\n';
  } else if (normalized[0] && normalized[0].role === 'system') {
    prompt += TOKENS.imStart + 'system\n' + normalized[0].content + TOKENS.imEnd + '\n';
  }

  for (let i = 0; i < normalized.length; i += 1) {
    const message = normalized[i];
    const role = message.role;
    const content = message.content;
    if (role === 'user' || (role === 'system' && i !== 0)) {
      prompt += TOKENS.imStart + role + '\n' + content + TOKENS.imEnd + '\n';
    } else if (role === 'assistant') {
      prompt += TOKENS.imStart + 'assistant\n' + content;
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      for (let j = 0; j < calls.length; j += 1) {
        if ((j === 0 && content) || j > 0) prompt += '\n';
        const call = normalizeToolCall(calls[j]);
        prompt += TOKENS.toolCallStart + '\n{"name": ' +
          JSON.stringify(call.function.name) + ', "arguments": ' +
          JSON.stringify(call.function.arguments) + '}\n' + TOKENS.toolCallEnd;
      }
      prompt += TOKENS.imEnd + '\n';
    } else if (role === 'tool') {
      if (i === 0 || normalized[i - 1].role !== 'tool') {
        prompt += TOKENS.imStart + 'user';
      }
      prompt += '\n' + TOKENS.toolResponseStart + '\n' + content + '\n' + TOKENS.toolResponseEnd;
      if (i === normalized.length - 1 || normalized[i + 1].role !== 'tool') {
        prompt += TOKENS.imEnd + '\n';
      }
    }
  }
  if (addGenerationPrompt) prompt += TOKENS.imStart + 'assistant\n';
  return prompt.normalize('NFC');
}

function parseQwen3ToolCalls(text) {
  const source = String(text || '');
  const expression = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
  const calls = [];
  let match;
  while ((match = expression.exec(source)) !== null) {
    let value;
    try { value = JSON.parse(match[1]); }
    catch (error) { throw new Error('Model emitted invalid tool-call JSON: ' + error.message); }
    if (!value || typeof value.name !== 'string' || !value.name ||
        !value.arguments || typeof value.arguments !== 'object' ||
        Array.isArray(value.arguments)) {
      throw new Error('Model emitted a tool call with an invalid name or arguments object.');
    }
    calls.push({ type: 'function', function: { name: value.name, arguments: value.arguments } });
  }
  const openingTags = (source.match(/<tool_call>/g) || []).length;
  const closingTags = (source.match(/<\/tool_call>/g) || []).length;
  if (openingTags !== closingTags ||
      (/<tool_call(?:\s|>)/.test(source) && !calls.length)) {
    throw new Error('Model emitted an incomplete or malformed tool call.');
  }
  const content = source.replace(expression, '').trim();
  return { calls, content };
}

module.exports = { TOKENS, applyQwen3ChatTemplate, parseQwen3ToolCalls };
