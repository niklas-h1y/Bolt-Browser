#ifndef BOLTAI_ATTENTION_H
#define BOLTAI_ATTENTION_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Token-major cache layout:
 * [token][head][head_dimension]
 *
 * A cache owns its allocations. Initialize it once, append one token's
 * projected K/V vectors per decoding step, then release it with free().
 */
typedef struct bolt_kv_cache {
    float *keys;
    float *values;
    size_t capacity;
    size_t length;
    size_t head_count;
    size_t head_dimension;
} bolt_kv_cache;

/* Returns 1 on success, 0 for invalid dimensions or allocation failure. */
int bolt_kv_cache_init(bolt_kv_cache *cache, size_t capacity,
                       size_t head_count, size_t head_dimension);
void bolt_kv_cache_reset(bolt_kv_cache *cache);
void bolt_kv_cache_free(bolt_kv_cache *cache);

/*
 * Append one sequence position. keys and values each contain
 * head_count * head_dimension float32 elements in head-major order.
 * Returns 1 on success, 0 if arguments are invalid or capacity is exhausted.
 */
int bolt_kv_cache_append(bolt_kv_cache *cache, const float *keys,
                         const float *values);

/*
 * Compute scaled dot-product attention for every head.
 * query/output: [head_count][head_dimension]
 * scores: scratch space for at least [head_count][cache->length] floats.
 * The cache must contain at least one token. Output is head-major.
 * Returns 1 on success, 0 on invalid input or insufficient scratch space.
 */
int bolt_multihead_attention_f32(const float *query,
                                 const bolt_kv_cache *cache,
                                 float *output, float *scores,
                                 size_t score_capacity);

/*
 * Grouped-query attention (GQA). query/output are
 * [query_head_count][head_dimension], while the cache stores
 * [token][kv_head_count][head_dimension]. Query heads are assigned
 * evenly to KV heads. query_head_count must be a multiple of KV heads.
 * scores must hold query_head_count * cache->length floats.
 */
int bolt_grouped_query_attention_f32(const float *query,
                                     const bolt_kv_cache *cache,
                                     size_t query_head_count,
                                     float *output, float *scores,
                                     size_t score_capacity);

#ifdef __cplusplus
}
#endif

#endif
