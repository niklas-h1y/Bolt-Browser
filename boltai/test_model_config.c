#include "model_config.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

static const char valid_json[] =
    "{"
    "\"model_type\":\"qwen3\","
    "\"hidden_size\":2560,"
    "\"intermediate_size\":9728,"
    "\"num_hidden_layers\":36,"
    "\"num_attention_heads\":32,"
    "\"num_key_value_heads\":8,"
    "\"head_dim\":128,"
    "\"vocab_size\":151936,"
    "\"max_position_embeddings\":262144,"
    "\"rms_norm_eps\":0.000001,"
    "\"rope_theta\":5000000,"
    "\"tie_word_embeddings\":true"
    "}";

static void test_valid_config(void) {
    bolt_model_config config = {0};
    assert(bolt_model_config_parse_qwen3(valid_json, &config));
    assert(strcmp(config.model_type, "qwen3") == 0);
    assert(config.hidden_size == 2560);
    assert(config.intermediate_size == 9728);
    assert(config.layer_count == 36);
    assert(config.query_head_count == 32);
    assert(config.kv_head_count == 8);
    assert(config.head_dimension == 128);
    assert(config.vocabulary_size == 151936);
    assert(config.max_position_embeddings == 262144);
    assert(config.tie_word_embeddings == 1);
}

static void test_reject_invalid_configs(void) {
    bolt_model_config config = {0};
    assert(!bolt_model_config_parse_qwen3(NULL, &config));
    assert(!bolt_model_config_parse_qwen3(valid_json, NULL));
    assert(!bolt_model_config_parse_qwen3("{\"model_type\":\"llama\"}", &config));
    assert(!bolt_model_config_parse_qwen3("{\"model_type\":\"qwen3\"}", &config));

    char bad_heads[sizeof(valid_json) + 32];
    strcpy(bad_heads, valid_json);
    char *heads = strstr(bad_heads, "\"num_key_value_heads\":8");
    assert(heads);
    memcpy(heads, "\"num_key_value_heads\":0", 24);
    assert(!bolt_model_config_parse_qwen3(bad_heads, &config));
}

int main(void) {
    test_valid_config();
    test_reject_invalid_configs();
    puts("BoltAI model config tests passed.");
    return 0;
}
