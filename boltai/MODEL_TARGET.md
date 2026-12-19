# BoltAI initial model compatibility target

**Provisional implementation target:** [Qwen/Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507)

This is a compatibility target for developing and validating the native inference engine. It is not yet the installer default. Before shipping it, BoltAI must validate the exact weight format, tokenizer, chat template, quantization path, numerical parity, memory footprint, and performance on supported hardware.

## Why this model

- Apache License 2.0, according to the official model repository.
- Instruction-tuned model with documented improvements in instruction following, coding, and tool usage.
- Dense Qwen3 transformer architecture; suitable for implementing and testing a conventional decoder-only transformer before considering more complex hybrid architectures.
- Public configuration declares grouped-query attention (32 query heads and 8 key/value heads), making it a useful target for the engine's GQA implementation.

## Architecture configuration

Values below are taken from the model's official `config.json`:

| Setting | Value |
|---|---:|
| Model type | `qwen3` |
| Architecture | `Qwen3ForCausalLM` |
| Hidden size | 2,560 |
| Transformer layers | 36 |
| Query attention heads | 32 |
| Key/value attention heads | 8 |
| Head dimension | 128 |
| MLP intermediate size | 9,728 |
| Vocabulary size | 151,936 |
| Maximum configured context | 262,144 tokens |
| RMSNorm epsilon | 1e-6 |
| RoPE theta | 5,000,000 |
| Activation | SiLU |
| Embedding weights | Tied |
| Weight dtype | BF16 (`bfloat16`) |
| BOS token ID | 151643 |
| EOS token ID | 151645 |

The maximum configured context is not a promise that BoltAI will allocate or support that context by default. Runtime context must be bounded by available memory and verified performance.

## Weight and tokenizer assets

The official repository currently publishes three sharded `safetensors` weight files, a `model.safetensors.index.json`, `tokenizer.json`, `tokenizer_config.json`, `vocab.json`, and `merges.txt`. The config declares BF16 weights, so the native loader must convert or compute directly from BF16 without requiring an 8+ GB FP32 copy. The tokenizer configuration identifies `Qwen2Tokenizer`; it defines the chat template and added-token IDs, including the message boundary tokens. The existing byte-level BPE C module is only a low-level primitive and is not yet a complete Qwen tokenizer.

## Implementation implications

1. Implement GQA with separate query-head and KV-head counts. Query heads are grouped evenly over KV heads. **Implemented** in `attention.c`.
2. Implement the Qwen3 decoder block: input RMSNorm, Q/K/V projections, per-head Q/K RMSNorm, split-half RoPE, GQA, output projection, post-attention RMSNorm, gated MLP (gate/up projections, SiLU, elementwise product, down projection), and residual connections. **Initial single-token decode block and sequential causal prefill implemented** in `transformer.c`.
3. Support the model's tied token embedding and output projection behavior.
4. Implement a config-driven model loader; do not hard-code the dimensions above into tensor kernels.
5. Match the official Qwen2 tokenizer assets and chat template exactly, including added-token matching, message boundary IDs, and both generation stop IDs (151645 and 151643).
6. Load all safetensors shards using the index file, validate tensor names/shapes/dtypes/offsets, and support BF16 weights without a full FP32 duplicate.
7. Validate intermediate tensors and logits against reference outputs before enabling user-facing generation.

## Official references

- Model card: https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507
- Model configuration: https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/config.json
- License: https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/LICENSE
- Qwen3 project documentation: https://github.com/QwenLM/Qwen3

## Status

- [x] Architecture and license reviewed.
- [x] GQA kernel API and implementation added to BoltAI.
- [x] GQA and transformer-block tests pass on GCC, Clang, and sanitizer CI.
- [x] Initial single-token Qwen3-style transformer block and bounded KV-context workspace.
- [x] Initial Qwen3 configuration field parser (strict full-JSON validation and reference-config comparison pending).
- [ ] Byte-level BPE primitive and added-token recognition implemented; exact Qwen2 pre-tokenizer, Qwen3 chat-template adapter, and official reference-vector parity pending.
- [x] Memory-mapped safetensors shard index and BF16 Qwen3 model loader implemented; validates required tensor names, shapes, dtypes, tied embeddings, and tokenizer vocabulary size. F16/F32 model execution and quantized kernels remain pending.
- [ ] Reference-logit parity for RoPE, normalization, attention, MLP, and full-block outputs.
- [x] Sequential causal prefill for one transformer block and model-level multi-layer forward pass, final RMSNorm, tied/untied logits, and autoregressive sampling runtime. Full real-model reference parity and user-facing browser integration remain pending.
- [x] Generation configuration parser for BOS/PAD, multiple EOS IDs, temperature, top-k, and top-p; sampler kernel added (reference sampling parity pending).
- [ ] Hardware and memory benchmarks.

Do not describe BoltAI as having loaded or run this model until the final validation items are complete.
