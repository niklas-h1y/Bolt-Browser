#ifndef BOLTAI_MODEL_RUNTIME_H
#define BOLTAI_MODEL_RUNTIME_H

#include "model_loader.h"

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* A conversation-local inference state. The loaded bolt_model must outlive
 * this runtime. Runtime state owns per-layer KV caches and workspaces. */
typedef struct bolt_model_runtime {
    const bolt_model *model;
    bolt_transformer_config transformer;
    bolt_kv_cache *caches;
    bolt_transformer_workspace *workspaces;
    float *hidden_a;
    float *hidden_b;
    float *normalized;
    float *logits;
    size_t cache_count;
    size_t position;
    uint64_t rng_state;
    int failed;
} bolt_model_runtime;

int bolt_model_runtime_init(bolt_model_runtime *runtime,
                            const bolt_model *model, uint64_t random_seed);
void bolt_model_runtime_free(bolt_model_runtime *runtime);
void bolt_model_runtime_reset(bolt_model_runtime *runtime);

/* Consumes one token and computes the next-token logits. */
int bolt_model_runtime_forward(bolt_model_runtime *runtime, uint32_t token_id);
const float *bolt_model_runtime_logits(const bolt_model_runtime *runtime);

/* Resets the runtime, prefills prompt token IDs, then samples up to
 * max_new_tokens. Prompt tokenization/chat templating are caller-owned.
 * EOS tokens are not copied to output. */
int bolt_model_runtime_generate(bolt_model_runtime *runtime,
                                const uint32_t *prompt_tokens,
                                size_t prompt_count,
                                size_t max_new_tokens,
                                uint32_t *output_tokens,
                                size_t output_capacity,
                                size_t *output_count);

#ifdef __cplusplus
}
#endif
#endif
