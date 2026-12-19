#include "transformer.h"

#include <assert.h>
#include <math.h>
#include <stdio.h>

static int near(float a, float b) {
    return fabsf(a - b) < 1e-5f;
}

static void test_single_token_block(void) {
    const bolt_transformer_config config = {
        .hidden_size = 4,
        .intermediate_size = 4,
        .query_head_count = 2,
        .kv_head_count = 1,
        .head_dimension = 2,
        .context_capacity = 2,
        .rms_norm_epsilon = 1e-6f,
        .rope_theta = 10000.0f
    };

    const float norm[] = {1, 1, 1, 1};
    const float query[16] = {0};
    const float key[8] = {0};
    const float value[] = {
        1, 0,
        0, 1,
        0, 0,
        0, 0
    };
    const float qk_norm[] = {1, 1};
    const float attention_output[] = {
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1
    };
    const float gate[16] = {0};
    const float up[16] = {0};
    const float down[16] = {0};
    const bolt_transformer_weights weights = {
        .input_norm = norm,
        .query = query,
        .key = key,
        .value = value,
        .query_norm = qk_norm,
        .key_norm = qk_norm,
        .attention_output = attention_output,
        .post_attention_norm = norm,
        .mlp_gate = gate,
        .mlp_up = up,
        .mlp_down = down
    };

    bolt_transformer_workspace workspace = {0};
    bolt_kv_cache cache = {0};
    assert(bolt_transformer_workspace_init(&workspace, &config));
    assert(workspace.score_capacity == 4);
    assert(bolt_kv_cache_init(&cache, 2, 1, 2));

    const float input[] = {1, 2, 3, 4};
    float output[4] = {0};
    assert(!bolt_transformer_block_f32(&config, &weights, &cache,
                                       input, output, 1, &workspace));
    assert(cache.length == 0);
    assert(bolt_transformer_block_f32(&config, &weights, &cache,
                                      input, output, 0, &workspace));
    assert(cache.length == 1);

    /* With zero Q/K, attention returns the projected value for this token.
       Both query heads share the single KV head, so the two-value context
       is concatenated twice. The attention projection is identity and MLP is zero. */
    const double rms = sqrt((1.0 + 4.0 + 9.0 + 16.0) / 4.0 + 1e-6);
    const float expected0 = 1.0f + (float)(1.0 / rms);
    const float expected1 = 2.0f + (float)(2.0 / rms);
    assert(near(output[0], expected0));
    assert(near(output[1], expected1));
    assert(near(output[2], expected0 + 2.0f));
    assert(near(output[3], expected1 + 2.0f));

    /* In-place decode is supported and appends exactly one cache position. */
    float in_place[] = {1, 2, 3, 4};
    assert(bolt_transformer_block_f32(&config, &weights, &cache,
                                      in_place, in_place, 1, &workspace));
    assert(cache.length == 2);

    bolt_kv_cache_free(&cache);
    bolt_transformer_workspace_free(&workspace);
}

int main(void) {
    test_single_token_block();
    puts("BoltAI transformer block tests passed.");
    return 0;
}
