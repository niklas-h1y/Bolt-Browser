# BoltAI byte-level BPE tokenizer core

This module implements the byte-to-Unicode mapping used by GPT-2/Qwen-style
byte-level BPE, ranked pair merging, vocabulary lookup, and byte decoding.

## Input data format

The native loader currently consumes two UTF-8 text files exported from the
model's tokenizer assets:

- Vocabulary: one `decimal_id<TAB>token` entry per line.
- Merges: one `left_token<TAB>right_token` pair per line, in original rank
  order. A leading `#` comment line is ignored.

The repository's tiny `testdata` files are synthetic fixtures only. They are
not Qwen3 model assets.

## Important compatibility boundary

`bolt_tokenizer_encode_piece` accepts **one pre-tokenized piece**, not an
arbitrary full prompt. The model's exact pre-tokenizer (including its Unicode
regular-expression splitting rules), added/special-token recognition, and
chat-template handling must run above this primitive. Those pieces are
required before claiming exact Qwen3 tokenizer compatibility.

The loader deliberately does not parse Hugging Face's full `tokenizer.json`
yet. A deterministic conversion/export step is required to produce the two
text files. No model weights or tokenizer assets are bundled in this source
tree.
