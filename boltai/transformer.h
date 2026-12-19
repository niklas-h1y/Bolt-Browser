#ifndef BOLTAI_TRANSFORMER_H
#define BOLTAI_TRANSFORMER_H

#include "attention.h"

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct bolt_transformer_config {
    size_t hidden_size;
    size_t intermediate_size;
    size_t query_head_count;
    size_t kv_head_count;
    size_t head_dimension;
    size_t context_capacity;
    float rms_norm_epsilon;
    float rope_theta;
} bolt_transformer_config;

/* All projection matrices are row-major [input_dimension][output_dimension]. */
typedef struct bolt_transformer_weights {
    const float *input_norm;
    const float *query;
    const float *key;
    const float *value;
    const float *query_norm;
    const float *key_norm;
    const float *attention_output;
    const float *post_attention_norm;
    const float *mlp_gate;
    const float *mlp_up;
    const float *mlp_down;
} bolt_transformer_weights;

typedef struct bolt_transformer_workspace {
    float *normalized;
    float *query;
    float *key;
    float *value;
    float *attention;
    float *projected;
    float *gate;
    float *up;
    float *mlp;
    float *scores;
    size_t hidden_size;
    size_t intermediate_size;
    size_t query_size;
    size_t kv_size;
    size_t score_capacity;
    size_t context_capacity;
} bolt_transformer_workspace;

/* Allocates reusable scratch buffers for one-token decode, including score
 * storage for query_head_count * context_capacity attention values. */
int bolt_transformer_workspace_init(bolt_transformer_workspace *workspace,
                                    const bolt_transformer_config *config);
void bolt_transformer_workspace_free(bolt_transformer_workspace *workspace);

/*
 * Executes one Qwen3-style decoder block for a single token.
 * input/output are hidden_size float32 elements. cache must be initialized
 * for kv_head_count/head_dimension and have room for the current token.
 * Weights must match the dimensions in config. This function performs
 * pre-attention RMSNorm, Q/K/V projections and per-head Q/K RMSNorm, RoPE,
 * GQA, attention projection + residual, post-attention RMSNorm, gated SiLU
 * MLP, and the final residual. It does not perform embeddings, final norm,
 * logits, or model-level sampling.
 */
int bolt_transformer_block_f32(const bolt_transformer_config *config,
                               const bolt_transformer_weights *weights,
                               bolt_kv_cache *cache,
                               const float *input, float *output,
                               size_t position,
                               bolt_transformer_workspace *workspace);

/* Causal multi-token prefill using the same numerically defined one-token
 * block in sequence. Input/output are [token_count][hidden_size]. The cache
 * is extended by token_count positions. In-place input/output is supported. */
int bolt_transformer_prefill_f32(const bolt_transformer_config *config,
                                 const bolt_transformer_weights *weights,
                                 bolt_kv_cache *cache,
                                 const float *input, float *output,
                                 size_t token_count,
                                 bolt_transformer_workspace *workspace);

#ifdef __cplusplus
}
#endif

#endif
