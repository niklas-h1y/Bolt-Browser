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

**Step 1 — project foundation:** `memory.c` / `memory.h` provide checked allocation, zero-initialized allocation, overflow-checked array reallocation, string duplication, and deallocation helpers. Allocation failures are returned to the caller; helpers do not terminate the process. The Makefile builds these into `libboltai.a`.

**Step 2 — tensor math kernels:** `engine.c` implements row-major float32 matrix multiplication, RMSNorm, numerically stable softmax (including infinite logits), SiLU, RoPE, and Q8 quantize/dequantize. `test_engine.c` and `make test` cover representative outputs for each kernel. The test target is available as `make test`; the tensor-kernel cases were exercised with GCC during implementation.

 of matrix multiplication, RMSNorm, softmax, SiLU, RoPE, and Q8 quantize/dequantize. Build with make in this directory. These are initial native kernels, not a complete transformer, tokenizer, GGUF loader, or standalone text-generation runtime. These kernels are still only the tensor-math layer; attention/KV cache, transformer blocks, tokenizer, model file loading, and generation remain later stages. Browser inference still uses the temporary Ollama integration; removing that dependency is a later step.

## Configuration
- BOLTAI_MODEL: local Ollama model name.
- BOLTAI_PYTHON: Python executable path.
