#include "engine.h"

#include <float.h>
#include <math.h>

void bolt_matmul_f32(const float *a, const float *b, float *out,
                     size_t m, size_t n, size_t k) {
    if (!a || !b || !out || m == 0 || n == 0 || k == 0) return;
    for (size_t i = 0; i < m; ++i) {
        for (size_t j = 0; j < n; ++j) {
            double sum = 0.0;
            for (size_t p = 0; p < k; ++p)
                sum += (double)a[i * k + p] * (double)b[p * n + j];
            out[i * n + j] = (float)sum;
        }
    }
}

void bolt_rmsnorm_f32(float *out, const float *x, const float *weight,
                      size_t n, float eps) {
    if (!out || !x || !weight || n == 0 || !(eps > 0.0f)) return;
    double sum_sq = 0.0;
    for (size_t i = 0; i < n; ++i)
        sum_sq += (double)x[i] * (double)x[i];
    const double mean_sq = sum_sq / (double)n;
    const float inv_rms = (float)(1.0 / sqrt(mean_sq + (double)eps));
    for (size_t i = 0; i < n; ++i)
        out[i] = x[i] * inv_rms * weight[i];
}

void bolt_softmax_f32(float *x, size_t n) {
    if (!x || n == 0) return;

    size_t positive_infinities = 0;
    float maximum = -INFINITY;
    for (size_t i = 0; i < n; ++i) {
        if (isnan(x[i])) return;
        if (x[i] == INFINITY) ++positive_infinities;
        if (x[i] > maximum) maximum = x[i];
    }

    if (positive_infinities) {
        const float mass = 1.0f / (float)positive_infinities;
        for (size_t i = 0; i < n; ++i)
            x[i] = x[i] == INFINITY ? mass : 0.0f;
        return;
    }
    if (maximum == -INFINITY) {
        const float mass = 1.0f / (float)n;
        for (size_t i = 0; i < n; ++i) x[i] = mass;
        return;
    }

    double sum = 0.0;
    for (size_t i = 0; i < n; ++i) {
        x[i] = expf(x[i] - maximum);
        sum += (double)x[i];
    }
    if (!(sum > 0.0) || !isfinite(sum)) return;
    const float inverse_sum = (float)(1.0 / sum);
    for (size_t i = 0; i < n; ++i) x[i] *= inverse_sum;
}

void bolt_silu_f32(float *x, size_t n) {
    if (!x) return;
    for (size_t i = 0; i < n; ++i) {
        const float value = x[i];
        if (value >= 0.0f) {
            x[i] = value / (1.0f + expf(-value));
        } else {
            const float e = expf(value);
            x[i] = value * e / (1.0f + e);
        }
    }
}

void bolt_rope_f32(float *x, size_t dimensions, size_t position,
                   float theta) {
    if (!x || dimensions < 2 || (dimensions & 1u) || !(theta > 0.0f))
        return;
    for (size_t i = 0; i < dimensions / 2; ++i) {
        const float frequency =
            1.0f / powf(theta, 2.0f * (float)i / (float)dimensions);
        const float angle = (float)position * frequency;
        const float cosine = cosf(angle);
        const float sine = sinf(angle);
        const float even = x[2 * i];
        const float odd = x[2 * i + 1];
        x[2 * i] = even * cosine - odd * sine;
        x[2 * i + 1] = even * sine + odd * cosine;
    }
}

/* Qwen/Llama-style RoPE: rotate the first and second halves as pairs. */
void bolt_rope_split_half_f32(float *x, size_t dimensions, size_t position,
                              float theta) {
    if (!x || dimensions < 2 || (dimensions & 1u) || !(theta > 0.0f) ||
        !isfinite(theta)) return;
    const size_t half = dimensions / 2;
    for (size_t i = 0; i < half; ++i) {
        const float frequency =
            1.0f / powf(theta, 2.0f * (float)i / (float)dimensions);
        const float angle = (float)position * frequency;
        const float cosine = cosf(angle);
        const float sine = sinf(angle);
        const float first = x[i];
        const float second = x[i + half];
        x[i] = first * cosine - second * sine;
        x[i + half] = first * sine + second * cosine;
    }
}

void bolt_quantize_q8_0(const float *input, signed char *output,
                        float *scale, size_t n) {
    if (!input || !output || !scale || n == 0) return;
    float maximum = 0.0f;
    for (size_t i = 0; i < n; ++i) {
        const float magnitude = fabsf(input[i]);
        if (magnitude > maximum) maximum = magnitude;
    }
    *scale = maximum > 0.0f ? maximum / 127.0f : 1.0f;
    for (size_t i = 0; i < n; ++i) {
        float quantized = nearbyintf(input[i] / *scale);
        if (quantized > 127.0f) quantized = 127.0f;
        if (quantized < -127.0f) quantized = -127.0f;
        output[i] = (signed char)quantized;
    }
}

void bolt_dequantize_q8_0(const signed char *input, float scale,
                          float *output, size_t n) {
    if (!input || !output || n == 0) return;
    for (size_t i = 0; i < n; ++i)
        output[i] = (float)input[i] * scale;
}
