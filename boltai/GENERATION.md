# BoltAI generation configuration and sampling

The generation-config parser consumes the selected model's generation_config.json, including scalar BOS/PAD IDs, scalar or array EOS IDs, do_sample, temperature, top_k, and top_p. Token IDs are checked against the configured vocabulary size.

The sampler validates all logits, supports greedy decoding, and implements temperature scaling, top-k filtering, stable softmax, nucleus top-p filtering, and reproducible xorshift64* sampling from a caller-owned RNG state.

The selected Qwen3 configuration currently specifies temperature 0.7, top_k 20, top_p 0.8, and EOS IDs 151645 and 151643. This module is not yet connected to a complete model forward pass; output parity and quality comparisons against the official Transformers generation path remain required.
