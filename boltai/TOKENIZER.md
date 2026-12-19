# BoltAI byte-level BPE tokenizer core

This module implements the byte-to-Unicode mapping used by GPT-2/Qwen-style
byte-level BPE, ranked pair merging, vocabulary lookup, and byte decoding.

## Export model tokenizer data

Use the repository's Node.js exporter with the official Hugging Face
`tokenizer.json`:

```sh
node scripts/export-qwen-tokenizer.js /path/to/tokenizer.json boltai/tokenizer-data
```

It writes:

- `vocab.tsv`: one `decimal_id<TAB>token` entry per line.
- `merges.tsv`: one `left_token<TAB>right_token` pair per line, in original
  rank order.
- `added_tokens.json`: source added-token records for the special-token
  layer (not yet consumed by the C primitive).

The native loader consumes the first two files. Merge order is preserved as
rank, even though an internal sorted index is used for lookup.

## Current API boundary

`bolt_tokenizer_encode_piece` accepts **one already-pretokenized UTF-8
piece**, not an arbitrary full prompt. It applies the GPT-2 byte-to-Unicode
mapping and BPE merges. The model's exact pre-tokenizer (including Unicode
regular-expression splitting rules), added/special-token recognition, and
chat-template handling must run above this primitive.

The export script converts model assets; it does not prove that the current
C tokenizer is fully Qwen3-compatible. Exact compatibility requires
token-for-token comparison against the official tokenizer across ordinary
text, whitespace, multilingual text, special tokens, and chat templates.

The tiny `testdata` files are synthetic fixtures only. They are not Qwen3
model assets. No model weights or tokenizer assets are bundled in this source
tree.
