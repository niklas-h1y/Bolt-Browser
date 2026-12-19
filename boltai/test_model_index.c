#include "model_index.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

static void write_index(const char *path, const char *json) {
    FILE *file = fopen(path, "wb");
    assert(file);
    size_t length = strlen(json);
    assert(fwrite(json, 1, length, file) == length);
    assert(fclose(file) == 0);
}

int main(void) {
    write_index("build/test-index.json",
        "{\"metadata\":{\"total_size\":8},\"weight_map\":{"
        "\"model.embed_tokens.weight\":\"model-00001-of-00002.safetensors\","
        "\"model.layers.0.input_layernorm.weight\":\"model-00001-of-00002.safetensors\","
        "\"model.layers.0.self_attn.q_proj.weight\":\"model-00002-of-00002.safetensors\"}}");
    bolt_model_index index = {0};
    assert(bolt_model_index_load(&index, "build/test-index.json"));
    assert(bolt_model_index_tensor_count(&index) == 3);
    assert(bolt_model_index_shard_count(&index) == 2);
    assert(strcmp(bolt_model_index_shard_name(&index, 0),
                  "model-00001-of-00002.safetensors") == 0);
    assert(strcmp(bolt_model_index_shard_for_tensor(&index,
                  "model.layers.0.self_attn.q_proj.weight"),
                  "model-00002-of-00002.safetensors") == 0);
    assert(!bolt_model_index_shard_for_tensor(&index, "missing.weight"));
    bolt_model_index_close(&index);
    assert(bolt_model_index_tensor_count(&index) == 0);

    write_index("build/test-index-invalid.json",
        "{\"weight_map\":{\"x\":\"../escape.safetensors\"}}");
    assert(!bolt_model_index_load(&index, "build/test-index-invalid.json"));
    puts("BoltAI model index tests passed.");
    return 0;
}
