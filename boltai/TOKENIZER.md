# BoltAI Qwen2/Qwen3 tokenizer core

The current native tokenizer implements the GPT-2 byte-to-Unicode mapping,
ranked BPE merging, vocabulary lookup, byte decoding, and exact matching of
the model's added-token literals. The Qwen3 chat-template adapter emits the
model's ChatML/tool-call structure and normalizes rendered prompts to NFC.

## Export model tokenizer data

Use the repository's Node.js exporter with the official Hugging Face
tokenizer.json:

```sh
node scripts/export-qwen-tokenizer.js /path/to/tokenizer.json boltai/tokenizer-data
```

It writes:

- vocab.tsv: decimal token ID and token text.
- merges.tsv: left/right BPE symbols, in original merge-rank order.
- added_tokens.tsv: added-token ID and exact literal content.
- added_tokens.json: original added-token records and flags.

The extended C loader consumes all three TSV files. Added-token literals are
recognized before ordinary BPE spans, including tokens whose metadata marks
them non-special but which the tokenizer still treats as added tokens.

## Exact Qwen2Tokenizer behavior still required

The selected Qwen3 model declares tokenizer_class Qwen2Tokenizer. Its
reference implementation applies NFC normalization and this Unicode
pre-tokenization expression before byte-level BPE:

```text
(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+
```

It uses add_prefix_space=false and ByteLevel use_regex=false after the
Unicode split. The current C encode_text API recognizes added-token literals
but still sends each ordinary span as one BPE piece; it does not yet execute
the Unicode pre-tokenizer. It is therefore a tokenizer foundation, not yet
full Qwen3 compatibility.

The added-token matcher currently uses exact literal matching. The official
Qwen3 added-token records use false for lstrip, rstrip, and single_word; their
normalization flag is false. Those flags still need to be parsed and checked
against the downloaded tokenizer assets.

## Validation boundary

The Node test suite also exercises added-token export and rejects vocabulary ID collisions. The tiny testdata files are synthetic fixtures only. They are not official
Qwen3 model assets. Full compatibility requires token-for-token comparison
against the official tokenizer for contractions, punctuation, whitespace,
trailing spaces, Unicode letters and numbers, combining characters, emoji,
multilingual text, added tokens, and complete chat-template prompts.
