# BoltAI

BoltAI is the local assistant built into Bolt Browser. The browser sidebar, conversation runtime, and browser tools are implemented separately from model inference.

## Inference runtime

BoltAI uses [Transformers.js](https://huggingface.co/docs/transformers.js) with ONNX Runtime and the quantized `onnx-community/Qwen3-0.6B-ONNX` model.

- `transformers-provider.js` loads the model, reports download/load progress, and streams generated text.
- `agent-runtime.js` manages conversations and the tool-call loop.
- `chat-template.js` formats Qwen3 prompts and parses tool calls.
- `tool-registry.js` validates and executes the browser tools registered by the Electron main process.

The model is downloaded automatically from Hugging Face and cached in the Electron application's user-data directory. No Ollama service, hosted AI API key, or native C compiler is required.

## Model and performance

The default model is Qwen3 0.6B ONNX with 4-bit quantized weights. It is intentionally smaller than the previous 4B model to reduce download size, memory use, and generation latency. Inference currently uses ONNX Runtime in the Electron main process with CPU execution. A WebGPU renderer backend would be a separate optimization.

The first launch requires an internet connection to download model files. Subsequent launches reuse the local cache.

## Development and tests

Run the BoltAI tests with:

```sh
npm run test:boltai
```

Run the desktop app with:

```sh
npm install
npm start
```

The existing browser tools remain available: live web search, user-approved Python execution, and reading the active browser page. Python execution is not an OS-level sandbox; the user must approve each run.
