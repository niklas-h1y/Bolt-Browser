# BoltAI safetensors reader

The native reader in safetensors.c opens one .safetensors shard at a time. It validates the 8-byte little-endian header length, parses tensor descriptors, verifies shape-derived byte lengths and data-section bounds, and rejects overlapping tensor ranges and duplicate names.

Supported metadata dtypes: F16, BF16, F32, I8, U8, I16, I32, and I64. bolt_safetensors_read_f32 converts F16, BF16, and F32 tensors to float32 in bounded chunks. Integer dtypes are currently metadata-only.

## API contract

- Zero-initialize bolt_safetensors before opening it.
- Tensor descriptor pointers are owned by the open handle and become invalid after close.
- A handle uses one FILE stream and is not thread-safe.
- The reader does not yet resolve model.safetensors.index.json, open multiple shards as one model, or allocate the model's transformer layers.
- The reader does not yet support every safetensors dtype or a quantized weight format.

This is a validated shard-reader foundation, not a completed Qwen3 model loader. Full model loading still requires index/shard resolution, tensor-name and shape mapping, tied embeddings, BF16-aware execution or bounded layer loading, and reference-logit parity.
