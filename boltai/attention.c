#include "attention.h"

#include "engine.h"
#include "memory.h"

#include <math.h>
#include <stdint.h>
#include <string.h>

static int checked_product(size_t a, size_t b, size_t *result) {
    if (!result || (b != 0 && a > SIZE_MAX / b)) return 0;
    *result = a * b;
    return 1;
}

static int all_finite(const float *values, size_t count) {
    if (!values) return 0;
    for (size_t i = 0; i < count; ++i)
        if (!isfinite(values[i])) return 0;
    return 1;
}

int bolt_kv_cache_init(bolt_kv_cache *cache, size_t capacity,
                       size_t head_count, size_t head_dimension) {
    if (!cache || capacity == 0 || head_count == 0 ||
        head_dimension == 0) return 0;

    size_t elements, bytes;
    if (!checked_product(capacity, head_count, &elements) ||
        !checked_product(elements, head_dimension, &elements) ||
        !checked_product(elements, sizeof(float), &bytes)) return 0;
    (void)bytes;

    /* Initialize only after dimensions are validated. Caller must pass a
       fresh or previously freed cache object. */
    cache->keys = NULL;
    cache->values = NULL;
    cache->capacity = 0;
    cache->length = 0;
    cache->head_count = 0;
    cache->head_dimension = 0;

    float *keys = (float *)bolt_calloc(elements, sizeof(float));
    if (!keys) return 0;
    float *values = (float *)bolt_calloc(elements, sizeof(float));
    if (!values) {
        bolt_free(keys);
        return 0;
    }

    cache->keys = keys;
    cache->values = values;
    cache->capacity = capacity;
    cache->head_count = head_count;
    cache->head_dimension = head_dimension;
    return 1;
}

void bolt_kv_cache_reset(bolt_kv_cache *cache) {
    if (!cache || !cache->keys || !cache->values) return;
    cache->length = 0;
}

void bolt_kv_cache_free(bolt_kv_cache *cache) {
    if (!cache) return;
    bolt_free(cache->keys);
    bolt_free(cache->values);
    cache->keys = NULL;
    cache->values = NULL;
    cache->capacity = 0;
    cache->length = 0;
    cache->head_count = 0;
    cache->head_dimension = 0;
}

int bolt_kv_cache_append(bolt_kv_cache *cache, const float *keys,
                         const float *values) {
    if (!cache || !cache->keys || !cache->values || !keys || !values ||
        cache->length >= cache->capacity || cache->head_count == 0 ||
        cache->head_dimension == 0) return 0;

    size_t elements, offset;
    if (!checked_product(cache->head_count, cache->head_dimension,
                         &elements) ||
        !checked_product(cache->length, elements, &offset) ||
        !all_finite(keys, elements) || !all_finite(values, elements)) return 0;

    memcpy(cache->keys + offset, keys, elements * sizeof(float));
    memcpy(cache->values + offset, values, elements * sizeof(float));
    ++cache->length;
    return 1;
}

int bolt_multihead_attention_f32(const float *query,
                                 const bolt_kv_cache *cache,
                                 float *output, float *scores,
                                 size_t score_capacity) {
    if (!query || !cache || !cache->keys || !cache->values ||
        !output || !scores || cache->length == 0 ||
        cache->head_count == 0 || cache->head_dimension == 0 ||
        cache->length > cache->capacity) return 0;

    size_t required_scores, head_elements, cache_elements;
    if (!checked_product(cache->head_count, cache->length,
                         &required_scores) ||
        !checked_product(cache->head_count, cache->head_dimension,
                         &head_elements) ||
        !checked_product(cache->length, head_elements, &cache_elements) ||
        score_capacity < required_scores ||
        !all_finite(query, head_elements) ||
        !all_finite(cache->keys, cache_elements) ||
        !all_finite(cache->values, cache_elements)) return 0;

    const float scale = 1.0f / sqrtf((float)cache->head_dimension);
    for (size_t head = 0; head < cache->head_count; ++head) {
        const float *head_query = query + head * cache->head_dimension;
        float *head_scores = scores + head * cache->length;
        float *head_output = output + head * cache->head_dimension;

        for (size_t token = 0; token < cache->length; ++token) {
            const size_t token_offset =
                token * head_elements + head * cache->head_dimension;
            const float *key = cache->keys + token_offset;
            double dot = 0.0;
            for (size_t d = 0; d < cache->head_dimension; ++d)
                dot += (double)head_query[d] * (double)key[d];
            head_scores[token] = (float)dot * scale;
        }

        bolt_softmax_f32(head_scores, cache->length);
        for (size_t d = 0; d < cache->head_dimension; ++d)
            head_output[d] = 0.0f;

        for (size_t token = 0; token < cache->length; ++token) {
            const size_t token_offset =
                token * head_elements + head * cache->head_dimension;
            const float probability = head_scores[token];
            const float *value = cache->values + token_offset;
            for (size_t d = 0; d < cache->head_dimension; ++d)
                head_output[d] += probability * value[d];
        }
    }
    return 1;
}

int bolt_grouped_query_attention_f32(const float *query,
                                     const bolt_kv_cache *cache,
                                     size_t query_head_count,
                                     float *output, float *scores,
                                     size_t score_capacity) {
    if (!query || !cache || !cache->keys || !cache->values ||
        !output || !scores || cache->length == 0 ||
        cache->head_count == 0 || cache->head_dimension == 0 ||
        query_head_count == 0 || cache->length > cache->capacity ||
        query_head_count % cache->head_count != 0) return 0;

    size_t required_scores, query_elements, kv_head_elements, cache_elements;
    if (!checked_product(query_head_count, cache->length,
                         &required_scores) ||
        !checked_product(query_head_count, cache->head_dimension,
                         &query_elements) ||
        !checked_product(cache->head_count, cache->head_dimension,
                         &kv_head_elements) ||
        !checked_product(cache->length, kv_head_elements,
                         &cache_elements) ||
        score_capacity < required_scores ||
        !all_finite(query, query_elements) ||
        !all_finite(cache->keys, cache_elements) ||
        !all_finite(cache->values, cache_elements)) return 0;

    const size_t queries_per_kv_head = query_head_count / cache->head_count;
    const float scale = 1.0f / sqrtf((float)cache->head_dimension);
    for (size_t query_head = 0; query_head < query_head_count; ++query_head) {
        const size_t kv_head = query_head / queries_per_kv_head;
        const float *head_query = query + query_head * cache->head_dimension;
        float *head_scores = scores + query_head * cache->length;
        float *head_output = output + query_head * cache->head_dimension;

        for (size_t token = 0; token < cache->length; ++token) {
            const size_t token_offset =
                token * kv_head_elements + kv_head * cache->head_dimension;
            const float *key = cache->keys + token_offset;
            double dot = 0.0;
            for (size_t d = 0; d < cache->head_dimension; ++d)
                dot += (double)head_query[d] * (double)key[d];
            head_scores[token] = (float)dot * scale;
        }

        bolt_softmax_f32(head_scores, cache->length);
        for (size_t d = 0; d < cache->head_dimension; ++d)
            head_output[d] = 0.0f;

        for (size_t token = 0; token < cache->length; ++token) {
            const size_t token_offset =
                token * kv_head_elements + kv_head * cache->head_dimension;
            const float probability = head_scores[token];
            const float *value = cache->values + token_offset;
            for (size_t d = 0; d < cache->head_dimension; ++d)
                head_output[d] += probability * value[d];
        }
    }
    return 1;
}
