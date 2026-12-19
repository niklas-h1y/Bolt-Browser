#ifndef BOLTAI_MODEL_CONFIG_H
#define BOLTAI_MODEL_CONFIG_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct bolt_model_config {
    char model_type[32];
    size_t hidden_size;
    size_t intermediate_size;
    size_t layer_count;
    size_t query_head_count;
    size_t kv_head_count;
    size_t head_dimension;
    size_t vocabulary_size;
    size_t bos_token_id;
    size_t eos_token_id;
    size_t max_position_embeddings;
    float rms_norm_epsilon;
    float rope_theta;
    int tie_word_embeddings;
} bolt_model_config;

/* Parses the required top-level Qwen3 config.json fields. Returns 1 only
 * when every required field is present, finite, in range, and consistent. */
int bolt_model_config_parse_qwen3(const char *json, bolt_model_config *config);

#ifdef __cplusplus
}
#endif
#endif
