#define _FILE_OFFSET_BITS 64
#define _POSIX_C_SOURCE 200809L
#include "model_loader.h"

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if defined(_WIN32)
#include <windows.h>
#else
#include <sys/stat.h>
#endif

#define BOLT_MODEL_JSON_LIMIT (64u * 1024u * 1024u)

static char *join_path(const char *directory, const char *name) {
    if (!directory || !*directory || !name || !*name) return NULL;
    size_t a = strlen(directory), b = strlen(name);
    int has_separator = directory[a - 1] == '/' || directory[a - 1] == '\\';
    if (a > SIZE_MAX - b - 2) return NULL;
    char *path = (char *)malloc(a + b + (has_separator ? 1 : 2));
    if (!path) return NULL;
    memcpy(path, directory, a);
    size_t offset = a;
    if (!has_separator) {
#if defined(_WIN32)
        path[offset++] = '\\';
#else
        path[offset++] = '/';
#endif
    }
    memcpy(path + offset, name, b + 1);
    return path;
}

static char *read_text_file(const char *path) {
    FILE *file = fopen(path, "rb");
    if (!file) return NULL;
    if (fseek(file, 0, SEEK_END) != 0) { fclose(file); return NULL; }
    long length = ftell(file);
    if (length <= 0 || (unsigned long)length > BOLT_MODEL_JSON_LIMIT ||
        fseek(file, 0, SEEK_SET) != 0) { fclose(file); return NULL; }
    char *text = (char *)malloc((size_t)length + 1);
    if (!text) { fclose(file); return NULL; }
    if (fread(text, 1, (size_t)length, file) != (size_t)length) {
        free(text); fclose(file); return NULL;
    }
    if (fclose(file) != 0) { free(text); return NULL; }
    text[length] = '\0';
    return text;
}

static int file_exists(const char *path) {
    FILE *file = fopen(path, "rb");
    if (!file) return 0;
    fclose(file);
    return 1;
}

static const bolt_safetensors_tensor *find_tensor(
    const bolt_model *model, const char *name, bolt_safetensors **owner) {
    const char *shard_name = bolt_model_index_shard_for_tensor(&model->index, name);
    if (!shard_name) return NULL;
    for (size_t i = 0; i < model->shard_count; ++i) {
        if (strcmp(model->shard_names[i], shard_name) != 0) continue;
        const bolt_safetensors_tensor *tensor =
            bolt_safetensors_find(&model->shards[i], name);
        if (tensor && owner) *owner = &model->shards[i];
        return tensor;
    }
    return NULL;
}

static const uint16_t *require_bf16(
    const bolt_model *model, const char *name, size_t rank,
    const uint64_t *shape) {
    bolt_safetensors *owner = NULL;
    const bolt_safetensors_tensor *tensor = find_tensor(model, name, &owner);
    if (!tensor || !owner || tensor->dtype != BOLT_SAFE_DTYPE_BF16 ||
        tensor->rank != rank) return NULL;
    for (size_t i = 0; i < rank; ++i)
        if (tensor->shape[i] != shape[i]) return NULL;
    return (const uint16_t *)bolt_safetensors_tensor_data(owner, tensor);
}

static int load_model_weights(bolt_model *model) {
    const uint64_t embedding_shape[] = {
        (uint64_t)model->config.vocabulary_size,
        (uint64_t)model->config.hidden_size
    };
    const uint64_t norm_shape[] = {(uint64_t)model->config.hidden_size};
    model->embedding = require_bf16(model, "model.embed_tokens.weight", 2,
                                    embedding_shape);
    model->final_norm = require_bf16(model, "model.norm.weight", 1, norm_shape);
    if (!model->embedding || !model->final_norm) return 0;

    model->layers = (bolt_transformer_weights *)calloc(
        model->config.layer_count, sizeof(*model->layers));
    if (!model->layers) return 0;
    const size_t hidden = model->config.hidden_size;
    const size_t intermediate = model->config.intermediate_size;
    const size_t query = model->config.query_head_count * model->config.head_dimension;
    const size_t kv = model->config.kv_head_count * model->config.head_dimension;
    const uint64_t vector_shape[] = {(uint64_t)hidden};
    const uint64_t head_shape[] = {(uint64_t)model->config.head_dimension};
    const uint64_t query_shape[] = {(uint64_t)query, (uint64_t)hidden};
    const uint64_t kv_shape[] = {(uint64_t)kv, (uint64_t)hidden};
    const uint64_t output_shape[] = {(uint64_t)hidden, (uint64_t)query};
    const uint64_t gate_shape[] = {(uint64_t)intermediate, (uint64_t)hidden};
    const uint64_t down_shape[] = {(uint64_t)hidden, (uint64_t)intermediate};

    for (size_t layer = 0; layer < model->config.layer_count; ++layer) {
        char name[192];
        bolt_transformer_weights *w = &model->layers[layer];
#define LOAD_VECTOR(field, suffix, shape) do { \
    (void)snprintf(name, sizeof(name), "model.layers.%zu." suffix, layer); \
    w->field = require_bf16(model, name, 1, shape); \
    if (!w->field) return 0; \
} while (0)
#define LOAD_MATRIX(field, suffix, shape) do { \
    (void)snprintf(name, sizeof(name), "model.layers.%zu." suffix, layer); \
    w->field = require_bf16(model, name, 2, shape); \
    if (!w->field) return 0; \
} while (0)
        LOAD_VECTOR(input_norm, "input_layernorm.weight", vector_shape);
        LOAD_MATRIX(query, "self_attn.q_proj.weight", query_shape);
        LOAD_MATRIX(key, "self_attn.k_proj.weight", kv_shape);
        LOAD_MATRIX(value, "self_attn.v_proj.weight", kv_shape);
        LOAD_VECTOR(query_norm, "self_attn.q_norm.weight", head_shape);
        LOAD_VECTOR(key_norm, "self_attn.k_norm.weight", head_shape);
        LOAD_MATRIX(attention_output, "self_attn.o_proj.weight", output_shape);
        LOAD_VECTOR(post_attention_norm, "post_attention_layernorm.weight", vector_shape);
        LOAD_MATRIX(mlp_gate, "mlp.gate_proj.weight", gate_shape);
        LOAD_MATRIX(mlp_up, "mlp.up_proj.weight", gate_shape);
        LOAD_MATRIX(mlp_down, "mlp.down_proj.weight", down_shape);
        w->type = BOLT_TRANSFORMER_WEIGHT_BF16;
#undef LOAD_VECTOR
#undef LOAD_MATRIX
    }

    if (!model->config.tie_word_embeddings) {
        model->lm_head = require_bf16(model, "lm_head.weight", 2,
                                      embedding_shape);
        if (!model->lm_head) return 0;
    }
    return 1;
}

void bolt_model_unload(bolt_model *model) {
    if (!model) return;
    if (model->shards) {
        for (size_t i = 0; i < model->shard_count; ++i)
            bolt_safetensors_close(&model->shards[i]);
    }
    if (model->shard_names) {
        for (size_t i = 0; i < model->shard_count; ++i)
            free(model->shard_names[i]);
    }
    free(model->shards);
    free(model->shard_names);
    free(model->layers);
    bolt_tokenizer_destroy(&model->tokenizer);
    bolt_model_index_close(&model->index);
    memset(model, 0, sizeof(*model));
}

int bolt_model_load_qwen3(bolt_model *model, const char *model_directory,
                          size_t context_capacity) {
    if (!model || model->loaded || model->index.implementation ||
        model->tokenizer.implementation || !model_directory ||
        context_capacity == 0) return 0;

    bolt_model parsed = {0};
    char *config_path = join_path(model_directory, "config.json");
    char *generation_path = join_path(model_directory, "generation_config.json");
    char *index_path = join_path(model_directory, "model.safetensors.index.json");
    char *vocab_path = join_path(model_directory, "vocab.tsv");
    char *merges_path = join_path(model_directory, "merges.tsv");
    char *added_path = join_path(model_directory, "added_tokens.tsv");
    char *config_json = config_path ? read_text_file(config_path) : NULL;
    char *generation_json = generation_path ? read_text_file(generation_path) : NULL;
    int ok = config_json && generation_json &&
        bolt_model_config_parse_qwen3(config_json, &parsed.config) &&
        bolt_generation_config_parse(generation_json,
                                     parsed.config.vocabulary_size,
                                     &parsed.generation) &&
        context_capacity <= parsed.config.max_position_embeddings &&
        vocab_path && merges_path && added_path && index_path &&
        bolt_model_index_load(&parsed.index, index_path);

    free(config_json);
    free(generation_json);
    free(config_path);
    free(generation_path);
    free(index_path);
    if (!ok) {
        free(vocab_path); free(merges_path); free(added_path);
        bolt_model_unload(&parsed);
        return 0;
    }

    parsed.context_capacity = context_capacity;
    parsed.shard_count = bolt_model_index_shard_count(&parsed.index);
    parsed.shards = (bolt_safetensors *)calloc(parsed.shard_count, sizeof(*parsed.shards));
    parsed.shard_names = (char **)calloc(parsed.shard_count, sizeof(*parsed.shard_names));
    if (!parsed.shards || !parsed.shard_names) ok = 0;

    for (size_t i = 0; ok && i < parsed.shard_count; ++i) {
        const char *shard = bolt_model_index_shard_name(&parsed.index, i);
        size_t length = strlen(shard) + 1;
        parsed.shard_names[i] = (char *)malloc(length);
        char *shard_path = join_path(model_directory, shard);
        if (!parsed.shard_names[i] || !shard_path) {
            free(shard_path); ok = 0; break;
        }
        memcpy(parsed.shard_names[i], shard, length);
        ok = bolt_safetensors_open(&parsed.shards[i], shard_path);
        free(shard_path);
    }

    if (ok) {
        if (file_exists(added_path))
            ok = bolt_tokenizer_load_bpe_with_added(&parsed.tokenizer,
                                                     vocab_path, merges_path,
                                                     added_path);
        else
            ok = bolt_tokenizer_load_bpe(&parsed.tokenizer, vocab_path, merges_path);
    }
    if (ok) {
        const size_t vocabulary_count = bolt_tokenizer_vocab_size(&parsed.tokenizer);
        const uint64_t maximum_token_id = bolt_tokenizer_max_token_id(&parsed.tokenizer);
        ok = vocabulary_count == parsed.config.vocabulary_size &&
             maximum_token_id + 1u == parsed.config.vocabulary_size;
    }
    free(vocab_path); free(merges_path); free(added_path);

    if (ok) ok = load_model_weights(&parsed);
    if (!ok) {
        bolt_model_unload(&parsed);
        return 0;
    }
    parsed.loaded = 1;
    *model = parsed;
    return 1;
}

int bolt_model_transformer_config(const bolt_model *model,
                                  bolt_transformer_config *config) {
    if (!model || !model->loaded || !config) return 0;
    bolt_transformer_config parsed = {
        .hidden_size = model->config.hidden_size,
        .intermediate_size = model->config.intermediate_size,
        .query_head_count = model->config.query_head_count,
        .kv_head_count = model->config.kv_head_count,
        .head_dimension = model->config.head_dimension,
        .context_capacity = model->context_capacity,
        .rms_norm_epsilon = model->config.rms_norm_epsilon,
        .rope_theta = model->config.rope_theta
    };
    *config = parsed;
    return 1;
}

const bolt_transformer_weights *bolt_model_layer_weights(
    const bolt_model *model, size_t layer_index) {
    if (!model || !model->loaded || layer_index >= model->config.layer_count)
        return NULL;
    return &model->layers[layer_index];
}

const bolt_tokenizer *bolt_model_get_tokenizer(const bolt_model *model) {
    return model && model->loaded ? &model->tokenizer : NULL;
}
