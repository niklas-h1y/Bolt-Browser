#ifndef BOLTAI_TOKENIZER_H
#define BOLTAI_TOKENIZER_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct bolt_tokenizer {
    void *implementation;
} bolt_tokenizer;

/* Loads a GPT-2/Qwen-style byte-level BPE vocabulary and merge-rank file.
 * Vocabulary lines: decimal_token_id<TAB>token
 * Merge lines: left_token<TAB>right_token (earlier lines have lower rank).
 * The tokenizer owns all loaded memory. */
int bolt_tokenizer_load_bpe(bolt_tokenizer *tokenizer,
                            const char *vocabulary_path,
                            const char *merges_path);
int bolt_tokenizer_load_bpe_with_added(bolt_tokenizer *tokenizer,
                                       const char *vocabulary_path,
                                       const char *merges_path,
                                       const char *added_tokens_path);
void bolt_tokenizer_destroy(bolt_tokenizer *tokenizer);
size_t bolt_tokenizer_vocab_size(const bolt_tokenizer *tokenizer);
uint32_t bolt_tokenizer_max_token_id(const bolt_tokenizer *tokenizer);

/* Encodes one already-pretokenized UTF-8 piece. The caller must apply the
 * model's exact pre-tokenizer before calling this function. Returns 1 on
 * success; output_count is set to the required count on capacity failure. */
int bolt_tokenizer_encode_piece(const bolt_tokenizer *tokenizer,
                                const char *utf8, size_t utf8_length,
                                uint32_t *output, size_t output_capacity,
                                size_t *output_count);

/* Encodes text while recognizing exact added-token strings before BPE.
 * Ordinary text still must be split with the model's exact pre-tokenizer
 * before claiming full tokenizer compatibility. */
int bolt_tokenizer_encode_text(const bolt_tokenizer *tokenizer,
                               const char *utf8, size_t utf8_length,
                               uint32_t *output, size_t output_capacity,
                               size_t *output_count);

/* Decodes ordinary byte-level BPE token IDs to UTF-8 bytes.
 * Added/special tokens are deliberately handled by the higher-level
 * tokenizer/chat-template layer, not by this primitive. */
int bolt_tokenizer_decode(const bolt_tokenizer *tokenizer,
                          const uint32_t *tokens, size_t token_count,
                          char *output, size_t output_capacity,
                          size_t *output_length);

#ifdef __cplusplus
}
#endif
#endif
