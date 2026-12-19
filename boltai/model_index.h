#ifndef BOLTAI_MODEL_INDEX_H
#define BOLTAI_MODEL_INDEX_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct bolt_model_index {
    void *implementation;
} bolt_model_index;

/* Loads the weight_map from a Hugging Face model.safetensors.index.json.
 * Shard values must be safe basename-only .safetensors paths. */
int bolt_model_index_load(bolt_model_index *index, const char *path);
void bolt_model_index_close(bolt_model_index *index);
size_t bolt_model_index_tensor_count(const bolt_model_index *index);
size_t bolt_model_index_shard_count(const bolt_model_index *index);
const char *bolt_model_index_shard_name(const bolt_model_index *index,
                                        size_t shard_index);
const char *bolt_model_index_shard_for_tensor(const bolt_model_index *index,
                                              const char *tensor_name);

#ifdef __cplusplus
}
#endif
#endif
