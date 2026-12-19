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

The maximum configured context is not a promise that BoltAI will allocate or support that context by default. Runtime context must be bounded by available memory and verified performance.

## Implementation implications

1. Implement GQA with separate query-head and KV-head counts. Query heads are grouped evenly over KV heads. **Implemented** in `attention.c`.
2. Implement the Qwen3 decoder block: input RMSNorm, Q/K/V projections, per-head Q/K RMSNorm, split-half RoPE, GQA, output projection, post-attention RMSNorm, gated MLP (gate/up projections, SiLU, elementwise product, down projection), and residual connections. **Initial single-token decode block implemented** in `transformer.c`.
3. Support the model's tied token embedding and output projection behavior.
4. Implement a config-driven model loader; do not hard-code the dimensions above into tensor kernels.
5. Match the official tokenizer and chat template exactly, including special-token IDs and stop-token behavior.
6. Validate intermediate tensors and logits against reference outputs before enabling user-facing generation.

## Official references

- Model card: https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507
- Model configuration: https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/config.json
- License: https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/LICENSE
- Qwen3 project documentation: https://github.com/QwenLM/Qwen3

## Status

- [x] Architecture and license reviewed.
- [x] GQA kernel API and implementation added to BoltAI.
- [ ] GQA and transformer-block tests pass on GCC, Clang, and sanitizer CI.
- [x] Initial single-token Qwen3-style transformer block and bounded KV-context workspace.
- [ ] Model-level Qwen3 configuration parser.
- [ ] Tokenizer and chat-template compatibility.
- [ ] Weight format and quantization support.
- [ ] Reference-logit parity for RoPE, normalization, attention, MLP, and full-block outputs.
- [ ] Multi-token prefill and end-to-end local inference.
- [ ] Hardware and memory benchmarks.

Do not describe BoltAI as having loaded or run this model until the final validation items are complete.
