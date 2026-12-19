# BoltAI local assistant

Desktop integration lives in bolt-main.js and boltai-preload.js.

- Inference uses local Ollama; no hosted AI API or API key is required.
- Default model: qwen2.5:1.5b. Override with BOLTAI_MODEL.
- Install Ollama, then run: ollama pull qwen2.5:1.5b.
- The BoltAI toolbar button opens the assistant. Summarize active page reads text from the focused browser tab.
- The model may request <search>query</search>; BoltAI fetches DuckDuckGo HTML results and extracts snippets.
- The model may request <python>...</python>; each run requires a native approval dialog, a separate Python process, a five-second timeout, and a temporary working directory.

## Python security boundary
Python runs as the current OS user. Isolated interpreter flags, a temporary directory, a restricted environment, output caps, explicit approval, and a hard timeout reduce accidental exposure, but this is NOT an OS-level sandbox. Do not approve untrusted code. A production sandbox needs platform-specific isolation.

## Native tensor-kernel foundation
engine.c provides CPU implementations of matrix multiplication, RMSNorm, softmax, SiLU, RoPE, and Q8 quantize/dequantize. Build with make in this directory. These are initial native kernels, not a complete transformer, tokenizer, GGUF loader, or standalone text-generation runtime. Browser inference currently uses local Ollama.

## Configuration
- BOLTAI_MODEL: local Ollama model name.
- BOLTAI_PYTHON: Python executable path.
