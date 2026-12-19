'use strict';

const MAX_ARGUMENT_BYTES = 64 * 1024;
const MAX_RESULT_BYTES = 128 * 1024;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function validateSchema(schema, value, path) {
  if (!schema || typeof schema !== 'object') throw new Error('Tool schema is invalid.');
  const where = path || 'arguments';
  const type = schema.type;
  if (type === 'object') {
    if (!isPlainObject(value)) throw new Error(where + ' must be an object.');
    const properties = schema.properties || {};
    const required = schema.required || [];
    for (const key of required) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        throw new Error(where + '.' + key + ' is required.');
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key)) {
          throw new Error(where + '.' + key + ' is not allowed.');
        }
      }
    }
    for (const key of Object.keys(properties)) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        validateSchema(properties[key], value[key], where + '.' + key);
      }
    }
  } else if (type === 'array') {
    if (!Array.isArray(value)) throw new Error(where + ' must be an array.');
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      throw new Error(where + ' contains too many items.');
    }
    if (schema.items) value.forEach((item, index) => validateSchema(schema.items, item, where + '[' + index + ']'));
  } else if (type === 'string') {
    if (typeof value !== 'string') throw new Error(where + ' must be a string.');
    if (schema.maxLength !== undefined && value.length > schema.maxLength) throw new Error(where + ' is too long.');
  } else if (type === 'integer') {
    if (!Number.isSafeInteger(value)) throw new Error(where + ' must be a safe integer.');
  } else if (type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(where + ' must be a finite number.');
  } else if (type === 'boolean') {
    if (typeof value !== 'boolean') throw new Error(where + ' must be a boolean.');
  } else if (type && type !== 'null') {
    throw new Error('Unsupported tool schema type: ' + type);
  } else if (type === 'null' && value !== null) {
    throw new Error(where + ' must be null.');
  }
  if (schema.enum && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) {
    throw new Error(where + ' is not an allowed value.');
  }
}

class ToolRegistry {
  constructor() {
    this.tools = new Map();
  }

  register(definition, handler) {
    const fn = definition && definition.function;
    if (!fn || typeof fn.name !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/.test(fn.name)) {
      throw new TypeError('Tool definition needs a valid function name.');
    }
    if (typeof handler !== 'function') throw new TypeError('Tool handler must be a function.');
    if (this.tools.has(fn.name)) throw new Error('Tool already registered: ' + fn.name);
    const parameters = fn.parameters || { type: 'object', properties: {}, additionalProperties: false };
    if (parameters.type !== 'object') throw new TypeError('Tool parameters must use an object schema.');
    this.tools.set(fn.name, {
      definition: {
        type: 'function',
        function: {
          name: fn.name,
          description: String(fn.description || ''),
          parameters
        }
      },
      handler
    });
    return this;
  }

  describe() {
    return Array.from(this.tools.values(), entry => entry.definition);
  }

  async execute(name, args, context = {}) {
    const entry = this.tools.get(name);
    if (!entry) throw new Error('Unknown tool: ' + name);
    if (!isPlainObject(args)) throw new Error('Tool arguments must be a plain JSON object.');
    const serialized = JSON.stringify(args);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_ARGUMENT_BYTES) {
      throw new Error('Tool arguments exceed the size limit.');
    }
    validateSchema(entry.definition.function.parameters, args, 'arguments');
    const result = await entry.handler(args, context);
    const output = typeof result === 'string' ? result : JSON.stringify(result);
    if (Buffer.byteLength(output || '', 'utf8') > MAX_RESULT_BYTES) {
      throw new Error('Tool result exceeds the size limit.');
    }
    return output === undefined ? 'null' : output;
  }
}

module.exports = { ToolRegistry, validateSchema };
