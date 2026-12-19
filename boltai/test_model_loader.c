#include "model_loader.h"
#include "model_runtime.h"

#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if defined(_WIN32)
#include <direct.h>
#else
#include <sys/stat.h>
#endif

typedef struct fixture_tensor {
    const char *name;
    size_t rank;
    uint64_t shape[2];
} fixture_tensor;

static const fixture_tensor tensors[] = {
    {"model.embed_tokens.weight", 2, {8, 4}},
    {"model.norm.weight", 1, {4, 0}},
    {"model.layers.0.input_layernorm.weight", 1, {4, 0}},
    {"model.layers.0.self_attn.q_proj.weight", 2, {4, 4}},
    {"model.layers.0.self_attn.k_proj.weight", 2, {2, 4}},
    {"model.layers.0.self_attn.v_proj.weight", 2, {2, 4}},
    {"model.layers.0.self_attn.q_norm.weight", 1, {2, 0}},
    {"model.layers.0.self_attn.k_norm.weight", 1, {2, 0}},
    {"model.layers.0.self_attn.o_proj.weight", 2, {4, 4}},
    {"model.layers.0.post_attention_layernorm.weight", 1, {4, 0}},
    {"model.layers.0.mlp.gate_proj.weight", 2, {4, 4}},
    {"model.layers.0.mlp.up_proj.weight", 2, {4, 4}},
    {"model.layers.0.mlp.down_proj.weight", 2, {4, 4}}
};

static void write_file(const char *path, const void *data, size_t length) {
    FILE *file = fopen(path, "wb");
    assert(file);
    assert(fwrite(data, 1, length, file) == length);
    assert(fclose(file) == 0);
}

static void write_safetensors(void) {
    char header[8192];
    size_t used = 0;
    uint64_t offset = 0;
    header[used++] = '{';
    for (size_t i = 0; i < sizeof(tensors) / sizeof(tensors[0]); ++i) {
        uint64_t elements = 1;
        for (size_t d = 0; d < tensors[i].rank; ++d)
            elements *= tensors[i].shape[d];
        uint64_t bytes = elements * 2;
        int n;
        if (tensors[i].rank == 1) {
            n = snprintf(header + used, sizeof(header) - used,
                "%s\"%s\":{\"dtype\":\"BF16\",\"shape\":[%llu],"
                "\"data_offsets\":[%llu,%llu]}",
                i ? "," : "", tensors[i].name,
                (unsigned long long)tensors[i].shape[0],
                (unsigned long long)offset,
                (unsigned long long)(offset + bytes));
        } else {
            n = snprintf(header + used, sizeof(header) - used,
                "%s\"%s\":{\"dtype\":\"BF16\",\"shape\":[%llu,%llu],"
                "\"data_offsets\":[%llu,%llu]}",
                i ? "," : "", tensors[i].name,
                (unsigned long long)tensors[i].shape[0],
                (unsigned long long)tensors[i].shape[1],
                (unsigned long long)offset,
                (unsigned long long)(offset + bytes));
        }
        assert(n > 0 && (size_t)n < sizeof(header) - used);
        used += (size_t)n;
        offset += bytes;
    }
    assert(used + 1 < sizeof(header));
    header[used++] = '}';
    FILE *file = fopen("build/model-fixture/model.safetensors", "wb");
    assert(file);
    unsigned char prefix[8];
    uint64_t header_size = used;
    for (size_t i = 0; i < 8; ++i) prefix[i] = (unsigned char)(header_size >> (i * 8));
    assert(fwrite(prefix, 1, sizeof(prefix), file) == sizeof(prefix));
    assert(fwrite(header, 1, used, file) == used);
    unsigned char zeros[1024] = {0};
    assert(offset <= sizeof(zeros));
    assert(fwrite(zeros, 1, (size_t)offset, file) == (size_t)offset);
    assert(fclose(file) == 0);
}

static void write_fixture(void) {
#if defined(_WIN32)
    (void)_mkdir("build/model-fixture");
#else
    (void)mkdir("build/model-fixture", 0777);
#endif
    const char config[] =
        "{\"model_type\":\"qwen3\",\"hidden_size\":4,\"intermediate_size\":4,"
        "\"num_hidden_layers\":1,\"num_attention_heads\":2,"
        "\"num_key_value_heads\":1,\"head_dim\":2,\"vocab_size\":8,"
        "\"bos_token_id\":1,\"eos_token_id\":2,\"max_position_embeddings\":16,"
        "\"rms_norm_eps\":0.000001,\"rope_theta\":10000,"
        "\"tie_word_embeddings\":true}";
    const char generation[] =
        "{\"bos_token_id\":1,\"do_sample\":false,\"eos_token_id\":[2],"
        "\"pad_token_id\":0,\"temperature\":0.7,\"top_k\":5,\"top_p\":0.8}";
    const char vocab[] =
        "0\ta\n1\tb\n2\tc\n3\tĠ\n4\tab\n5\tĊ\n6\td\n7\te\n";
    const char merges[] = "#version: 0.2\na\tb\n";
    char index[8192];
    size_t used = (size_t)snprintf(index, sizeof(index), "{\"weight_map\":{");
    for (size_t i = 0; i < sizeof(tensors) / sizeof(tensors[0]); ++i) {
        int n = snprintf(index + used, sizeof(index) - used,
            "%s\"%s\":\"model.safetensors\"",
            i ? "," : "", tensors[i].name);
        assert(n > 0 && (size_t)n < sizeof(index) - used);
        used += (size_t)n;
    }
    assert(used + 3 < sizeof(index));
    memcpy(index + used, "}}", 3);
    write_file("build/model-fixture/config.json", config, sizeof(config) - 1);
    write_file("build/model-fixture/generation_config.json", generation, sizeof(generation) - 1);
    write_file("build/model-fixture/vocab.tsv", vocab, sizeof(vocab) - 1);
    write_file("build/model-fixture/merges.tsv", merges, sizeof(merges) - 1);
    write_file("build/model-fixture/model.safetensors.index.json", index, used + 2);
    write_safetensors();
}

int main(void) {
    write_fixture();
    bolt_model model = {0};
    assert(bolt_model_load_qwen3(&model, "build/model-fixture", 8));
    assert(model.loaded);
    assert(model.config.hidden_size == 4);
    assert(model.config.layer_count == 1);
    assert(model.context_capacity == 8);
    assert(model.embedding != NULL);
    assert(model.final_norm != NULL);
    assert(model.layers[0].type == BOLT_TRANSFORMER_WEIGHT_BF16);
    assert(model.layers[0].query != NULL);
    assert(model.layers[0].mlp_down != NULL);
    assert(bolt_model_layer_weights(&model, 0) == &model.layers[0]);
    assert(bolt_model_layer_weights(&model, 1) == NULL);
    assert(bolt_model_get_tokenizer(&model) != NULL);

    bolt_model_runtime runtime = {0};
    assert(bolt_model_runtime_init(&runtime, &model, 1234));
    const uint32_t prompt[] = {1, 3};
    uint32_t generated[3] = {UINT32_MAX, UINT32_MAX, UINT32_MAX};
    size_t generated_count = 0;
    assert(bolt_model_runtime_generate(&runtime, prompt, 2, 3,
                                       generated, 3, &generated_count));
    assert(generated_count == 3);
    assert(generated[0] == 0 && generated[1] == 0 && generated[2] == 0);
    assert(bolt_model_runtime_logits(&runtime) != NULL);
    bolt_model_runtime_reset(&runtime);
    assert(runtime.position == 0);
    bolt_model_runtime_free(&runtime);

    bolt_transformer_config config = {0};
    assert(bolt_model_transformer_config(&model, &config));
    assert(config.hidden_size == 4);
    assert(config.query_head_count == 2);
    assert(config.kv_head_count == 1);
    assert(config.context_capacity == 8);
    bolt_model_unload(&model);
    assert(!model.loaded);
    assert(model.shards == NULL);
    assert(model.index.implementation == NULL);

    assert(!bolt_model_load_qwen3(&model, "build/model-fixture", 17));
    assert(!model.loaded);
    puts("BoltAI Qwen3 model loader tests passed.");
    return 0;
}
