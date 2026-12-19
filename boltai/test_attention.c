#include "attention.h"

#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdint.h>

static int close_to(float actual, float expected, float tolerance) {
    return fabsf(actual - expected) <= tolerance;
}

static void test_cache_and_multihead_attention(void) {
    bolt_kv_cache cache = {0};
    assert(bolt_kv_cache_init(&cache, 2, 2, 2));
    assert(cache.length == 0 && cache.capacity == 2);

    /* Each append is [head 0 (2 floats), head 1 (2 floats)]. */
    const float keys_a[] = {1, 0, 0, 1};
    const float values_a[] = {10, 0, 0, 10};
    const float keys_b[] = {0, 1, 1, 0};
    const float values_b[] = {0, 20, 20, 0};
    assert(bolt_kv_cache_append(&cache, keys_a, values_a));
    const float invalid_keys[] = {NAN, 0, 0, 1};
    assert(!bolt_kv_cache_append(&cache, invalid_keys, values_a));
    assert(cache.length == 1);
    assert(bolt_kv_cache_append(&cache, keys_b, values_b));
    assert(cache.length == 2);
    assert(!bolt_kv_cache_append(&cache, keys_a, values_a));

    const float query[] = {1, 0, 1, 0};
    float output[4] = {0};
    float scores[4] = {0};
    assert(!bolt_multihead_attention_f32(query, &cache, output, scores, 3));
    assert(bolt_multihead_attention_f32(query, &cache, output, scores, 4));
    const float invalid_query[] = {1, INFINITY, 1, 0};
    assert(!bolt_multihead_attention_f32(invalid_query, &cache, output,
                                         scores, 4));

    const float p_high = 1.0f / (1.0f + expf(-1.0f / sqrtf(2.0f)));
    const float p_low = 1.0f - p_high;
    assert(close_to(output[0], 10.0f * p_high, 1e-5f));
    assert(close_to(output[1], 20.0f * p_low, 1e-5f));
    assert(close_to(output[2], 20.0f * p_high, 1e-5f));
    assert(close_to(output[3], 10.0f * p_low, 1e-5f));

    bolt_kv_cache_reset(&cache);
    assert(cache.length == 0);
    assert(!bolt_multihead_attention_f32(query, &cache, output, scores, 4));
    assert(bolt_kv_cache_append(&cache, keys_a, values_a));
    bolt_kv_cache_free(&cache);
    assert(cache.keys == NULL && cache.values == NULL &&
           cache.capacity == 0 && cache.length == 0);
}

static void test_invalid_cache_arguments(void) {
    bolt_kv_cache cache = {0};
    assert(!bolt_kv_cache_init(&cache, 0, 1, 1));
    assert(!bolt_kv_cache_init(&cache, 1, 0, 1));
    assert(!bolt_kv_cache_init(&cache, 1, 1, 0));
    assert(!bolt_kv_cache_init(&cache, SIZE_MAX, 2, 2));
    assert(!bolt_kv_cache_append(&cache, NULL, NULL));
    bolt_kv_cache_free(&cache);
}

int main(void) {
    test_cache_and_multihead_attention();
    test_invalid_cache_arguments();
    puts("BoltAI attention and KV cache tests passed.");
    return 0;
}
