#ifndef BOLTAI_GENERATION_CONFIG_H
#define BOLTAI_GENERATION_CONFIG_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define BOLT_MAX_EOS_TOKEN_IDS 8

typedef struct bolt_generation_config {
    size_t bos_token_id;
    size_t pad_token_id;
    size_t eos_token_ids[BOLT_MAX_EOS_TOKEN_IDS];
    size_t eos_token_count;
    size_t top_k;
    float temperature;
    float top_p;
    int do_sample;
} bolt_generation_config;

/* Parses the model's generation_config.json and validates token IDs against
 * the configured vocabulary size. Supports scalar or array eos_token_id. */
int bolt_generation_config_parse(const char *json, size_t vocabulary_size,
                                 bolt_generation_config *config);
int bolt_generation_config_is_eos(const bolt_generation_config *config,
                                  size_t token_id);

#ifdef __cplusplus
}
#endif
#endif
