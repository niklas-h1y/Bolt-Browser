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
- `added_tokens.tsv`: added-token ID and exact literal content, consumed by the native special-token matcher.
- `added_tokens.json`: original source added-token records, retained for metadata and future flag support.

The native loader consumes vocab.tsv and merges.tsv; the extended loader also consumes added_tokens.tsv. Merge order is preserved as rank, even though an internal sorted index is used for lookup. Added-token literals are recognized before ordinary BPE pieces.

## Current API boundary

`bolt_tokenizer_encode_piece` accepts **one already-pretokenized UTF-8
piece**. `bolt_tokenizer_encode_text` additionally recognizes exact added-token
strings before applying BPE to ordinary spans. The model's exact Unicode
pre-tokenizer is still required for arbitrary text. The model's exact pre-tokenizer (including Unicode
regular-expression splitting rules), added/special-token recognition, and
chat-template handling must run above this primitive.

The export script converts model assets; it does not prove that the current
C tokenizer is fully Qwen3-compatible. Exact compatibility requires
token-for-token comparison against the official tokenizer across ordinary
text, whitespace, multilingual text, special tokens, and chat templates.

The tiny `testdata` files are synthetic fixtures only. They are not Qwen3
model assets. Added-token matching does not yet implement all Hugging Face
AddedToken flags such as `lstrip`, `rstrip`, `single_word`, and normalization. No model weights or tokenizer assets are bundled in this source
tree.
