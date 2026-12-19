# BoltAI initial model compatibility target

**Selected initial model:** [Qwen/Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507)

The native BoltAI setup now targets this public BF16 model and downloads its assets from a single pinned Hugging Face revision. It is not yet validated for production use: real-model load/generation, tokenizer reference parity, numerical parity, memory footprint, and supported-hardware performance remain release gates.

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

The official repository currently publishes three sharded BF16 `safetensors` files (about 8.06 GB total), a shard index, `tokenizer.json`, `tokenizer_config.json`, `vocab.json`, and `merges.txt`. The native loader memory-maps BF16 weights rather than making an FP32 copy. The installer-side downloader pins one repository revision, checks file sizes and available LFS SHA-256 metadata, exports the vocabulary/merge/added-token tables, and resumes completed downloads. The JavaScript layer now includes the Qwen2 byte-level pre-tokenizer and a Qwen3 chat-template adapter; exact parity against official reference vectors is still a release gate.

## Implementation implications

1. Implement GQA with separate query-head and KV-head counts. Query heads are grouped evenly over KV heads. **Implemented** in `attention.c`.
2. Implement the Qwen3 decoder block: input RMSNorm, Q/K/V projections, per-head Q/K RMSNorm, split-half RoPE, GQA, output projection, post-attention RMSNorm, gated MLP (gate/up projections, SiLU, elementwise product, down projection), and residual connections. **Single-token incremental decode block implemented** in `transformer.c`.
3. Support the model's tied token embedding and output projection behavior.
4. Implement a config-driven model loader; do not hard-code the dimensions above into tensor kernels.
5. Match the official Qwen2 tokenizer assets and chat template exactly, including added-token matching, message boundary IDs, and both generation stop IDs (151645 and 151643). Current tokenizer and chat-template code is an implementation candidate, not yet reference-vector certified.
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
- [x] Byte-level BPE primitive, added-token recognition, Qwen2 pre-tokenizer, and Qwen3 chat-template adapter implemented; official reference-vector parity pending.
- [x] Memory-mapped safetensors shard index and BF16 Qwen3 model loader implemented; validates required tensor names, shapes, dtypes, tied embeddings, and tokenizer vocabulary size. F16/F32 model execution and quantized kernels remain pending.
- [ ] Reference-logit parity for RoPE, normalization, attention, MLP, and full-block outputs.
- [x] Model-level multi-layer token forward pass, final RMSNorm, tied/untied logits, autoregressive sampling, native streaming runner, and Electron provider integration. Synthetic-fixture load/generation tests pass; real Qwen3 weight load/generation and numerical parity remain pending.
- [x] Generation configuration parser for BOS/PAD, multiple EOS IDs, temperature, top-k, and top-p; sampler kernel added (reference sampling parity pending).
- [x] Revision-pinned Hugging Face model downloader with resumable shard downloads and tokenizer export.
- [x] Native runner build integrated into Windows, macOS, and Linux packaging workflows; platform compiler/build validation pending.
- [x] BoltAI agent runtime connected to native inference, with web search, Python approval, and active-page reading tools.
- [ ] Real Qwen3 model load/generation and official tokenizer/logit reference-vector parity.
- [ ] Hardware and memory benchmarks; initial runtime is CPU-only BF16 with a 2,048-token configured context and no quantization.

Do not describe BoltAI as having loaded or run this model until the final validation items are complete.
