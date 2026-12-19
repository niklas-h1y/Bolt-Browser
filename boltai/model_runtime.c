#include "model_runtime.h"

#include "engine.h"
#include "sampling.h"

#include <stdlib.h>
#include <string.h>

static void release_runtime_buffers(bolt_model_runtime *runtime) {
    if (!runtime) return;
    if (runtime->caches) {
        for (size_t i = 0; i < runtime->cache_count; ++i)
            bolt_kv_cache_free(&runtime->caches[i]);
    }
    if (runtime->workspaces) {
        for (size_t i = 0; i < runtime->cache_count; ++i)
            bolt_transformer_workspace_free(&runtime->workspaces[i]);
    }
    free(runtime->caches);
    free(runtime->workspaces);
    free(runtime->hidden_a);
    free(runtime->hidden_b);
    free(runtime->normalized);
    free(runtime->logits);
    runtime->caches = NULL;
    runtime->workspaces = NULL;
    runtime->hidden_a = NULL;
    runtime->hidden_b = NULL;
    runtime->normalized = NULL;
    runtime->logits = NULL;
    runtime->cache_count = 0;
}

int bolt_model_runtime_init(bolt_model_runtime *runtime,
                            const bolt_model *model, uint64_t random_seed) {
    if (!runtime || runtime->model || !model || !model->loaded ||
        model->config.layer_count == 0) return 0;
    bolt_model_runtime parsed = {0};
    parsed.model = model;
    parsed.rng_state = random_seed ? random_seed : UINT64_C(0x9e3779b97f4a7c15);
    if (!bolt_model_transformer_config(model, &parsed.transformer)) return 0;
    parsed.cache_count = model->config.layer_count;
    parsed.caches = (bolt_kv_cache *)calloc(parsed.cache_count, sizeof(*parsed.caches));
    parsed.workspaces = (bolt_transformer_workspace *)calloc(
        parsed.cache_count, sizeof(*parsed.workspaces));
    parsed.hidden_a = (float *)calloc(model->config.hidden_size, sizeof(float));
    parsed.hidden_b = (float *)calloc(model->config.hidden_size, sizeof(float));
    parsed.normalized = (float *)calloc(model->config.hidden_size, sizeof(float));
    parsed.logits = (float *)calloc(model->config.vocabulary_size, sizeof(float));
    int ok = parsed.caches && parsed.workspaces && parsed.hidden_a &&
             parsed.hidden_b && parsed.normalized && parsed.logits;
    for (size_t i = 0; ok && i < parsed.cache_count; ++i) {
        ok = bolt_kv_cache_init(&parsed.caches[i], parsed.transformer.context_capacity,
                                parsed.transformer.kv_head_count,
                                parsed.transformer.head_dimension) &&
             bolt_transformer_workspace_init(&parsed.workspaces[i],
                                              &parsed.transformer);
    }
    if (!ok) {
        release_runtime_buffers(&parsed);
        return 0;
    }
    *runtime = parsed;
    return 1;
}

void bolt_model_runtime_free(bolt_model_runtime *runtime) {
    if (!runtime) return;
    release_runtime_buffers(runtime);
    memset(runtime, 0, sizeof(*runtime));
}

void bolt_model_runtime_reset(bolt_model_runtime *runtime) {
    if (!runtime || !runtime->model || runtime->failed) return;
    for (size_t i = 0; i < runtime->cache_count; ++i)
        bolt_kv_cache_reset(&runtime->caches[i]);
    runtime->position = 0;
}

int bolt_model_runtime_forward(bolt_model_runtime *runtime, uint32_t token_id) {
    if (!runtime || !runtime->model || runtime->failed ||
        runtime->position >= runtime->transformer.context_capacity ||
        token_id >= runtime->model->config.vocabulary_size) return 0;
    const bolt_model *model = runtime->model;
    if (!bolt_embedding_lookup_bf16(model->embedding,
                                    model->config.vocabulary_size,
                                    model->config.hidden_size,
                                    token_id, runtime->hidden_a)) {
        runtime->failed = 1;
        return 0;
    }

    float *input = runtime->hidden_a;
    float *output = runtime->hidden_b;
    for (size_t layer = 0; layer < runtime->cache_count; ++layer) {
        if (!bolt_transformer_block_f32(&runtime->transformer,
                &model->layers[layer], &runtime->caches[layer],
                input, output, runtime->position,
                &runtime->workspaces[layer])) {
            runtime->failed = 1;
            return 0;
        }
        float *swap = input;
        input = output;
        output = swap;
    }

    if (!bolt_rmsnorm_bf16_f32(runtime->normalized, input,
            model->final_norm, model->config.hidden_size,
            model->config.rms_norm_epsilon)) {
        runtime->failed = 1;
        return 0;
    }
    int ok = model->config.tie_word_embeddings
        ? bolt_tied_logits_bf16(runtime->normalized, model->embedding,
              model->config.vocabulary_size, model->config.hidden_size,
              runtime->logits)
        : bolt_matmul_f32_bf16_transposed(runtime->normalized, model->lm_head,
              runtime->logits, 1, model->config.vocabulary_size,
              model->config.hidden_size);
    if (!ok) {
        runtime->failed = 1;
        return 0;
    }
    ++runtime->position;
    return 1;
}

const float *bolt_model_runtime_logits(const bolt_model_runtime *runtime) {
    return runtime && runtime->model && !runtime->failed ? runtime->logits : NULL;
}

int bolt_model_runtime_generate(bolt_model_runtime *runtime,
                                const uint32_t *prompt_tokens,
                                size_t prompt_count,
                                size_t max_new_tokens,
                                uint32_t *output_tokens,
                                size_t output_capacity,
                                size_t *output_count) {
    if (!runtime || !runtime->model || runtime->failed || !prompt_tokens ||
        prompt_count == 0 || max_new_tokens == 0 || !output_tokens ||
        !output_count || max_new_tokens > output_capacity ||
        prompt_count > runtime->transformer.context_capacity ||
        max_new_tokens > runtime->transformer.context_capacity - prompt_count)
        return 0;
    *output_count = 0;
    bolt_model_runtime_reset(runtime);
    for (size_t i = 0; i < prompt_count; ++i)
        if (!bolt_model_runtime_forward(runtime, prompt_tokens[i])) return 0;

    for (size_t step = 0; step < max_new_tokens; ++step) {
        uint32_t next_token = 0;
        if (!bolt_sample_logits_f32(runtime->logits,
                runtime->model->config.vocabulary_size,
                &runtime->model->generation, &runtime->rng_state,
                &next_token)) {
            runtime->failed = 1;
            return 0;
        }
        if (bolt_generation_config_is_eos(&runtime->model->generation, next_token))
            break;
        output_tokens[(*output_count)++] = next_token;
        if (step + 1 < max_new_tokens &&
            !bolt_model_runtime_forward(runtime, next_token)) return 0;
    }
    return 1;
}
