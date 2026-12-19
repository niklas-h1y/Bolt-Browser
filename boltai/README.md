# BoltAI

BoltAI is the built-in assistant for Bolt Browser. The intended user experience is a native browser sidebar that can understand the active tab and invoke browser tools. The long-term runtime is a local native inference engine; it must not require Ollama or a hosted AI API.

## Current browser integration status

The existing browser sidebar is still connected to a **temporary legacy Ollama backend**. This is not the final architecture. Do not treat the Ollama setup as the completed BoltAI runtime, and do not remove it until the native engine has passed model-load, generation, and browser-integration tests.

## Native engine progress

The `boltai/` C engine is being built independently first, then will replace the legacy backend behind the existing browser sidebar.

- **Memory utilities:** `memory.c` / `memory.h` provide checked allocation helpers.
- **Tensor kernels:** `engine.c` implements row-major float32 matrix multiplication, RMSNorm, stable softmax, SiLU, interleaved RoPE, Qwen/Llama-style split-half RoPE, and Q8 quantize/dequantize primitives.
- **Attention:** `attention.c` / `attention.h` implement a bounded token-major KV cache, multi-head attention, and grouped-query attention (GQA).
- **Transformer block:** `transformer.c` / `transformer.h` implement an initial Qwen3-style single-token decoder block: input RMSNorm, Q/K/V projections, per-head Q/K RMSNorm, split-half RoPE, GQA, attention output projection and residual, post-attention RMSNorm, gated SiLU MLP, and final residual.
- **Context handling:** the transformer workspace preallocates attention scores for a configured context bound, and incremental decode requires positions to match the current KV-cache length.

## Build and tests

From this directory:

```sh
make clean
make all test
```

GitHub Actions runs GCC and Clang builds with strict warnings and an AddressSanitizer/UndefinedBehaviorSanitizer test job. Check the latest workflow run before treating new code as verified.

## Not yet implemented

- Qwen3 model configuration parser and model-level orchestration across all transformer layers.
- Tokenizer, exact chat template, special-token handling, and stop conditions.
- Safetensors/GGUF weight loading and validated quantized tensor formats.
- Final RMSNorm, tied embeddings/output head, logits, sampling, and streaming generation.
- Multi-token prefill, optimized kernels, hardware-aware memory/context sizing, and numerical parity against a trusted reference.
- Agent tool-call loop and secure Python execution.
- Replacing the temporary Ollama backend with the native engine inside the BoltAI browser sidebar.

The current transformer function is a low-level building block, not yet a complete model runtime and not yet connected to the browser.
