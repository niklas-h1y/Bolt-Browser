#include "transformer.h"

#include "engine.h"
#include "memory.h"

#include <math.h>
#include <stdint.h>
#include <string.h>

static int checked_product(size_t a, size_t b, size_t *out) {
    if (!out || (b && a > SIZE_MAX / b)) return 0;
    *out = a * b;
    return 1;
}

static int finite_array(const float *values, size_t count) {
    if (!values) return 0;
    for (size_t i = 0; i < count; ++i)
        if (!isfinite(values[i])) return 0;
    return 1;
}

static int valid_config(const bolt_transformer_config *c,
                        size_t *query_size, size_t *kv_size,
                        size_t *score_capacity) {
    if (!c || !c->hidden_size || !c->intermediate_size ||
        !c->query_head_count || !c->kv_head_count ||
        !c->head_dimension || !c->context_capacity ||
        c->query_head_count % c->kv_head_count ||
        !(c->rms_norm_epsilon > 0.0f) || !isfinite(c->rms_norm_epsilon) ||
        !(c->rope_theta > 0.0f) || !isfinite(c->rope_theta) ||
        (c->head_dimension & 1u)) return 0;

    size_t q_heads, kv_heads;
    return checked_product(c->query_head_count, c->head_dimension,
                           query_size) &&
           checked_product(c->kv_head_count, c->head_dimension, kv_size) &&
           checked_product(c->query_head_count, 1, &q_heads) &&
           checked_product(c->kv_head_count, 1, &kv_heads) &&
           checked_product(q_heads, c->context_capacity, score_capacity) &&
           kv_heads != 0;
}


static int weight_rmsnorm(float *out, const float *input, const void *weight,
                          size_t size, float epsilon,
                          bolt_transformer_weight_type type) {
    if (type == BOLT_TRANSFORMER_WEIGHT_BF16)
        return bolt_rmsnorm_bf16_f32(out, input, (const uint16_t *)weight,
                                     size, epsilon);
    if (type != BOLT_TRANSFORMER_WEIGHT_F32 ||
        !finite_array((const float *)weight, size) ||
        !finite_array(input, size)) return 0;
    bolt_rmsnorm_f32(out, input, (const float *)weight, size, epsilon);
    return finite_array(out, size);
}

static int weight_matmul(const float *input, const void *weight, float *output,
                         size_t rows, size_t columns, size_t inner,
                         bolt_transformer_weight_type type) {
    size_t input_count, weight_count, output_count;
    if (!checked_product(rows, inner, &input_count) ||
        !checked_product(columns, inner, &weight_count) ||
        !checked_product(rows, columns, &output_count) ||
        !finite_array(input, input_count)) return 0;
    if (type == BOLT_TRANSFORMER_WEIGHT_BF16)
        return bolt_matmul_f32_bf16_transposed(input, (const uint16_t *)weight,
                                               output, rows, columns, inner);
    if (type != BOLT_TRANSFORMER_WEIGHT_F32 ||
        !finite_array((const float *)weight, weight_count)) return 0;
    bolt_matmul_f32(input, (const float *)weight, output, rows, columns, inner);
    return finite_array(output, output_count);
}

void bolt_transformer_workspace_free(bolt_transformer_workspace *w) {
    if (!w) return;
    bolt_free(w->normalized);
    bolt_free(w->query);
    bolt_free(w->key);
    bolt_free(w->value);
    bolt_free(w->attention);
    bolt_free(w->projected);
    bolt_free(w->gate);
    bolt_free(w->up);
    bolt_free(w->mlp);
    bolt_free(w->scores);
    memset(w, 0, sizeof(*w));
}

int bolt_transformer_workspace_init(bolt_transformer_workspace *w,
                                    const bolt_transformer_config *c) {
    if (!w) return 0;
    size_t q_size, kv_size, score_elements;
    if (!valid_config(c, &q_size, &kv_size, &score_elements)) return 0;

    /* The workspace must be fresh or previously freed. */
    memset(w, 0, sizeof(*w));
    w->normalized = (float *)bolt_calloc(c->hidden_size, sizeof(float));
    w->query = (float *)bolt_calloc(q_size, sizeof(float));
    w->key = (float *)bolt_calloc(kv_size, sizeof(float));
    w->value = (float *)bolt_calloc(kv_size, sizeof(float));
    w->attention = (float *)bolt_calloc(q_size, sizeof(float));
    w->projected = (float *)bolt_calloc(c->hidden_size, sizeof(float));
    w->gate = (float *)bolt_calloc(c->intermediate_size, sizeof(float));
    w->up = (float *)bolt_calloc(c->intermediate_size, sizeof(float));
    w->mlp = (float *)bolt_calloc(c->intermediate_size, sizeof(float));
    w->scores = (float *)bolt_calloc(score_elements, sizeof(float));
    if (!w->normalized || !w->query || !w->key || !w->value ||
        !w->attention || !w->projected || !w->gate || !w->up ||
        !w->mlp || !w->scores) {
        bolt_transformer_workspace_free(w);
        return 0;
    }

    w->hidden_size = c->hidden_size;
    w->intermediate_size = c->intermediate_size;
    w->query_size = q_size;
    w->kv_size = kv_size;
    w->score_capacity = score_elements;
    w->context_capacity = c->context_capacity;
    return 1;
}

int bolt_transformer_block_f32(const bolt_transformer_config *c,
                               const bolt_transformer_weights *w,
                               bolt_kv_cache *cache,
                               const float *input, float *output,
                               size_t position,
                               bolt_transformer_workspace *s) {
    size_t q_size, kv_size, score_elements, q_matrix, kv_matrix;
    size_t output_matrix, mlp_matrix;
    if (!valid_config(c, &q_size, &kv_size, &score_elements) ||
        !checked_product(c->hidden_size, q_size, &q_matrix) ||
        !checked_product(c->hidden_size, kv_size, &kv_matrix) ||
        !checked_product(q_size, c->hidden_size, &output_matrix) ||
        !checked_product(c->hidden_size, c->intermediate_size, &mlp_matrix))
        return 0;

    if (!w || !cache || !input || !output || !s ||
        !w->input_norm || !w->query || !w->key || !w->value ||
        !w->query_norm || !w->key_norm || !w->attention_output ||
        !w->post_attention_norm || !w->mlp_gate || !w->mlp_up ||
        !w->mlp_down || (w->type != BOLT_TRANSFORMER_WEIGHT_F32 &&
                         w->type != BOLT_TRANSFORMER_WEIGHT_BF16) ||
        !cache->keys || !cache->values ||
        cache->head_count != c->kv_head_count ||
        cache->head_dimension != c->head_dimension ||
        cache->length >= cache->capacity ||
        position != cache->length ||
        s->hidden_size != c->hidden_size ||
        s->intermediate_size != c->intermediate_size ||
        s->query_size != q_size || s->kv_size != kv_size ||
        cache->capacity > c->context_capacity ||
        cache->length >= c->context_capacity ||
        s->context_capacity != c->context_capacity ||
        s->score_capacity < score_elements ||
        !finite_array(input, c->hidden_size)) return 0;

    const size_t head_dim = c->head_dimension;
    if (!weight_rmsnorm(s->normalized, input, w->input_norm,
                        c->hidden_size, c->rms_norm_epsilon, w->type) ||
        !weight_matmul(s->normalized, w->query, s->query,
                       1, q_size, c->hidden_size, w->type) ||
        !weight_matmul(s->normalized, w->key, s->key,
                       1, kv_size, c->hidden_size, w->type) ||
        !weight_matmul(s->normalized, w->value, s->value,
                       1, kv_size, c->hidden_size, w->type)) return 0;

    for (size_t h = 0; h < c->query_head_count; ++h) {
        float *q = s->query + h * head_dim;
        if (!weight_rmsnorm(q, q, w->query_norm, head_dim,
                            c->rms_norm_epsilon, w->type)) return 0;
        bolt_rope_split_half_f32(q, head_dim, position, c->rope_theta);
    }
    for (size_t h = 0; h < c->kv_head_count; ++h) {
        float *k = s->key + h * head_dim;
        if (!weight_rmsnorm(k, k, w->key_norm, head_dim,
                            c->rms_norm_epsilon, w->type)) return 0;
        bolt_rope_split_half_f32(k, head_dim, position, c->rope_theta);
    }

    if (!finite_array(s->query, q_size) ||
        !finite_array(s->key, kv_size) ||
        !finite_array(s->value, kv_size) ||
        !bolt_kv_cache_append(cache, s->key, s->value) ||
        !bolt_grouped_query_attention_f32(s->query, cache,
            c->query_head_count, s->attention, s->scores,
            s->score_capacity)) return 0;

    if (!weight_matmul(s->attention, w->attention_output, s->projected,
                       1, c->hidden_size, q_size, w->type)) return 0;
    for (size_t i = 0; i < c->hidden_size; ++i)
        output[i] = input[i] + s->projected[i];

    if (!weight_rmsnorm(s->normalized, output, w->post_attention_norm,
                        c->hidden_size, c->rms_norm_epsilon, w->type) ||
        !weight_matmul(s->normalized, w->mlp_gate, s->gate,
                       1, c->intermediate_size, c->hidden_size, w->type) ||
        !weight_matmul(s->normalized, w->mlp_up, s->up,
                       1, c->intermediate_size, c->hidden_size, w->type)) return 0;
    bolt_silu_f32(s->gate, c->intermediate_size);
    for (size_t i = 0; i < c->intermediate_size; ++i)
        s->mlp[i] = s->gate[i] * s->up[i];
    if (!weight_matmul(s->mlp, w->mlp_down, s->projected,
                       1, c->hidden_size, c->intermediate_size, w->type)) return 0;
    for (size_t i = 0; i < c->hidden_size; ++i)
        output[i] += s->projected[i];

    (void)q_matrix;
    (void)kv_matrix;
    (void)output_matrix;
    (void)mlp_matrix;
    return finite_array(output, c->hidden_size);
}


int bolt_transformer_prefill_f32(const bolt_transformer_config *config,
                                 const bolt_transformer_weights *weights,
                                 bolt_kv_cache *cache,
                                 const float *input, float *output,
                                 size_t token_count,
                                 bolt_transformer_workspace *workspace) {
    size_t total_elements;
    if (!config || !cache || !input || !output || !workspace ||
        token_count == 0 || cache->length > cache->capacity ||
        !checked_product(token_count, config->hidden_size, &total_elements) ||
        token_count > cache->capacity - cache->length ||
        !finite_array(input, total_elements)) return 0;
    for (size_t token = 0; token < token_count; ++token) {
        const float *token_input = input + token * config->hidden_size;
        float *token_output = output + token * config->hidden_size;
        if (!bolt_transformer_block_f32(config, weights, cache,
                                        token_input, token_output,
                                        cache->length, workspace)) return 0;
    }
    return 1;
}
