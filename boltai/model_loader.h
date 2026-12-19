#ifndef BOLTAI_MODEL_LOADER_H
#define BOLTAI_MODEL_LOADER_H

#include "generation_config.h"
#include "model_config.h"
#include "model_index.h"
#include "safetensors.h"
#include "tokenizer.h"
#include "transformer.h"

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct bolt_model {
    bolt_model_config config;
    bolt_generation_config generation;
    bolt_model_index index;
    bolt_safetensors *shards;
    char **shard_names;
    size_t shard_count;
    bolt_tokenizer tokenizer;
    bolt_transformer_weights *layers;
    const uint16_t *embedding;
    const uint16_t *final_norm;
    const uint16_t *lm_head;
    size_t context_capacity;
    int loaded;
} bolt_model;

/* Load an exported Hugging Face Qwen3 BF16 model directory. Required files:
 * config.json, generation_config.json, model.safetensors.index.json,
 * model shards, vocab.tsv, merges.tsv. added_tokens.tsv is optional.
 *
 * context_capacity is the runtime KV-cache limit, never inferred from the
 * model's very large advertised maximum. Initialize model as {0}. Loading is
 * atomic: on failure model remains unchanged. Mapped weights stay valid until
 * bolt_model_unload(). */
int bolt_model_load_qwen3(bolt_model *model, const char *model_directory,
                          size_t context_capacity);
void bolt_model_unload(bolt_model *model);
int bolt_model_transformer_config(const bolt_model *model,
                                  bolt_transformer_config *config);
const bolt_transformer_weights *bolt_model_layer_weights(
    const bolt_model *model, size_t layer_index);
const bolt_tokenizer *bolt_model_get_tokenizer(const bolt_model *model);

#ifdef __cplusplus
}
#endif
#endif
