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
    "\"bos_token_id\":151643,"
    "\"eos_token_id\":151645,"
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
    assert(config.bos_token_id == 151643);
    assert(config.eos_token_id == 151645);
    assert(config.max_position_embeddings == 262144);
    assert(config.tie_word_embeddings == 1);
}

static void test_root_key_and_boolean_validation(void) {
    bolt_model_config config = {0};
    char decoy[sizeof(valid_json) + 32];
    strcpy(decoy, valid_json);
    char *field = strstr(decoy, "\"hidden_size\":2560,");
    assert(field);
    const char replacement[] = "\"note\":\"\\\"hidden_size\\\":2560\",";
    size_t old_length = strlen("\"hidden_size\":2560,");
    size_t new_length = sizeof(replacement) - 1;
    memmove(field + new_length, field + old_length, strlen(field + old_length) + 1);
    memcpy(field, replacement, new_length);
    assert(!bolt_model_config_parse_qwen3(decoy, &config));

    char bad_boolean[sizeof(valid_json) + 8];
    strcpy(bad_boolean, valid_json);
    char *boolean = strstr(bad_boolean, "\"tie_word_embeddings\":true");
    assert(boolean);
    const size_t boolean_length = strlen("\"tie_word_embeddings\":true");
    boolean[boolean_length] = 'x';
    memmove(boolean + boolean_length + 1, boolean + boolean_length,
            strlen(boolean + boolean_length) + 1);
    assert(!bolt_model_config_parse_qwen3(bad_boolean, &config));
}


static void test_reject_out_of_range_special_token_ids(void) {
    bolt_model_config config = {0};
    char invalid[sizeof(valid_json)];
    strcpy(invalid, valid_json);
    char *eos = strstr(invalid, "\"eos_token_id\":151645");
    assert(eos);
    eos[strlen("\"eos_token_id\":")] = '9';
    assert(!bolt_model_config_parse_qwen3(invalid, &config));
}

static void test_reject_invalid_configs(void) {
    bolt_model_config config = {0};
    assert(!bolt_model_config_parse_qwen3(NULL, &config));
    assert(!bolt_model_config_parse_qwen3(valid_json, NULL));
    assert(!bolt_model_config_parse_qwen3("{\"model_type\":\"llama\"}", &config));
    assert(!bolt_model_config_parse_qwen3("{\"model_type\":\"qwen3\"}", &config));

    char bad_heads[sizeof(valid_json)];
    strcpy(bad_heads, valid_json);
    char *heads = strstr(bad_heads, "\"num_key_value_heads\":8");
    assert(heads);
    heads[strlen("\"num_key_value_heads\":")] = '0';
    assert(!bolt_model_config_parse_qwen3(bad_heads, &config));
}

int main(void) {
    test_valid_config();
    test_root_key_and_boolean_validation();
    test_reject_out_of_range_special_token_ids();
    test_reject_invalid_configs();
    puts("BoltAI model config tests passed.");
    return 0;
}
