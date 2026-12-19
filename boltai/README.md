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

## Native engine progress

**Step 1 — project foundation:** `memory.c` / `memory.h` provide checked allocation, zero-initialized allocation, overflow-checked array reallocation, string duplication, and deallocation helpers.

**Step 2 — tensor math kernels:** `engine.c` implements row-major float32 matrix multiplication, RMSNorm, numerically stable softmax, SiLU, RoPE, and Q8 quantize/dequantize. `test_engine.c` covers representative outputs and numerical edge cases.

**Step 3 — attention and KV cache:** `attention.c` / `attention.h` add a bounded, token-major key/value cache and scaled dot-product attention across multiple heads. The cache accepts one token's projected K/V vectors per decoding step; attention reuses the accumulated context. Cache dimensions and allocation arithmetic are checked, capacity exhaustion is reported, and reset/free operations are provided. `test_attention.c` covers two-head attention, cache append/capacity/reset, invalid inputs, and scratch-buffer sizing.

Build the native static library with `make` and run the C unit tests with `make test` from this directory. The test target has been added but has not been executed in this environment.

**Still not implemented:** transformer block orchestration, tokenizer, model file/GGUF loading, inference/generation loop, and browser integration using this native engine. The browser still uses the temporary Ollama integration; this work has not removed that dependency.
## Configuration
- BOLTAI_MODEL: local Ollama model name.
- BOLTAI_PYTHON: Python executable path.
