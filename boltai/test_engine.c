#include "engine.h"

#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

static int close_to(float actual, float expected, float tolerance) {
    return fabsf(actual - expected) <= tolerance;
}

static void test_matmul(void) {
    const float a[] = {1, 2, 3, 4, 5, 6};
    const float b[] = {7, 8, 9, 10, 11, 12};
    float out[4] = {0};
    bolt_matmul_f32(a, b, out, 2, 2, 3);
    assert(close_to(out[0], 58, 1e-5f));
    assert(close_to(out[1], 64, 1e-5f));
    assert(close_to(out[2], 139, 1e-5f));
    assert(close_to(out[3], 154, 1e-5f));
    bolt_matmul_f32(NULL, b, out, 2, 2, 3);
}

static void test_rmsnorm(void) {
    const float x[] = {3, 4};
    const float w[] = {1, 1};
    float out[2] = {0};
    bolt_rmsnorm_f32(out, x, w, 2, 1e-5f);
    const float inv = 1.0f / sqrtf(12.5f + 1e-5f);
    assert(close_to(out[0], 3 * inv, 1e-5f));
    assert(close_to(out[1], 4 * inv, 1e-5f));
}

static void test_softmax(void) {
    float x[] = {1000, 1001, 1002};
    bolt_softmax_f32(x, 3);
    const float denominator = 1.0f + expf(-1.0f) + expf(-2.0f);
    assert(close_to(x[0], expf(-2.0f) / denominator, 1e-6f));
    assert(close_to(x[1], expf(-1.0f) / denominator, 1e-6f));
    assert(close_to(x[2], 1.0f / denominator, 1e-6f));

    float infinities[] = {INFINITY, 0.0f, INFINITY};
    bolt_softmax_f32(infinities, 3);
    assert(infinities[0] == 0.5f && infinities[1] == 0.0f &&
           infinities[2] == 0.5f);

    float negative_infinities[] = {-INFINITY, -INFINITY};
    bolt_softmax_f32(negative_infinities, 2);
    assert(negative_infinities[0] == 0.5f && negative_infinities[1] == 0.5f);
}

static void test_silu(void) {
    float x[] = {-2, 0, 2};
    bolt_silu_f32(x, 3);
    assert(close_to(x[0], -2.0f / (1.0f + expf(2.0f)), 1e-6f));
    assert(x[1] == 0.0f);
    assert(close_to(x[2], 2.0f / (1.0f + expf(-2.0f)), 1e-6f));
}

static void test_rope(void) {
    float x[] = {1, 0, 1, 0};
    bolt_rope_f32(x, 4, 1, 10000.0f);
    assert(close_to(x[0], cosf(1.0f), 1e-6f));
    assert(close_to(x[1], sinf(1.0f), 1e-6f));
    assert(close_to(x[2], cosf(0.01f), 1e-6f));
    assert(close_to(x[3], sinf(0.01f), 1e-6f));
}

static void test_split_half_rope(void) {
    float x[] = {1, 1, 0, 0};
    bolt_rope_split_half_f32(x, 4, 1, 10000.0f);
    assert(close_to(x[0], cosf(1.0f), 1e-6f));
    assert(close_to(x[2], sinf(1.0f), 1e-6f));
    assert(close_to(x[1], cosf(0.01f), 1e-6f));
    assert(close_to(x[3], sinf(0.01f), 1e-6f));
}

static void test_q8_roundtrip(void) {
    const float input[] = {-1.0f, -0.5f, 0.0f, 0.5f, 1.0f};
    signed char quantized[5] = {0};
    float restored[5] = {0};
    float scale = 0.0f;
    bolt_quantize_q8_0(input, quantized, &scale, 5);
    bolt_dequantize_q8_0(quantized, scale, restored, 5);
    for (size_t i = 0; i < 5; ++i)
        assert(close_to(restored[i], input[i], scale * 0.51f));
}


static uint16_t to_bf16(float value) {
    uint32_t bits;
    memcpy(&bits, &value, sizeof(bits));
    return (uint16_t)(bits >> 16);
}

static void test_bf16_kernels(void) {
    const float input[] = {1.0f, 2.0f};
    const uint16_t matrix[] = {
        to_bf16(3.0f), to_bf16(4.0f),
        to_bf16(5.0f), to_bf16(6.0f)
    };
    float product[2] = {0};
    assert(bolt_matmul_f32_bf16_transposed(input, matrix, product, 1, 2, 2));
    assert(fabsf(product[0] - 11.0f) < 0.01f);
    assert(fabsf(product[1] - 17.0f) < 0.01f);

    const float norm_input[] = {3.0f, 4.0f};
    const uint16_t norm_weight[] = {to_bf16(1.0f), to_bf16(2.0f)};
    float norm_output[2] = {0};
    assert(bolt_rmsnorm_bf16_f32(norm_output, norm_input, norm_weight, 2, 1e-6f));
    assert(fabsf(norm_output[0] - 0.848528f) < 0.001f);
    assert(fabsf(norm_output[1] - 2.262742f) < 0.001f);

    const uint16_t embeddings[] = {
        to_bf16(1.0f), to_bf16(2.0f),
        to_bf16(3.0f), to_bf16(4.0f)
    };
    float embedding[2] = {0};
    assert(bolt_embedding_lookup_bf16(embeddings, 2, 2, 1, embedding));
    assert(fabsf(embedding[0] - 3.0f) < 0.01f);
    assert(fabsf(embedding[1] - 4.0f) < 0.01f);
    float logits[2] = {0};
    assert(bolt_tied_logits_bf16(input, embeddings, 2, 2, logits));
    assert(fabsf(logits[0] - 5.0f) < 0.01f);
    assert(fabsf(logits[1] - 11.0f) < 0.01f);
}

int main(void) {
    test_bf16_kernels();
    test_matmul();
    test_rmsnorm();
    test_softmax();
    test_silu();
    test_rope();
    test_split_half_rope();
    test_q8_roundtrip();
    puts("BoltAI tensor kernel tests passed.");
    return 0;
}
