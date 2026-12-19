#include "generation_config.h"
#include "sampling.h"

#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

static const char valid_json[] =
    "{"
    "\"bos_token_id\":151643,"
    "\"do_sample\":true,"
    "\"eos_token_id\":[151645,151643],"
    "\"pad_token_id\":151643,"
    "\"temperature\":0.7,"
    "\"top_k\":20,"
    "\"top_p\":0.8"
    "}";

static void test_generation_config(void) {
    bolt_generation_config config = {0};
    assert(bolt_generation_config_parse(valid_json, 151936, &config));
    assert(config.bos_token_id == 151643);
    assert(config.pad_token_id == 151643);
    assert(config.eos_token_count == 2);
    assert(config.eos_token_ids[0] == 151645);
    assert(config.eos_token_ids[1] == 151643);
    assert(bolt_generation_config_is_eos(&config, 151645));
    assert(bolt_generation_config_is_eos(&config, 151643));
    assert(!bolt_generation_config_is_eos(&config, 42));

    assert(!bolt_generation_config_parse(valid_json, 100, &config));
    char invalid[sizeof(valid_json)];
    strcpy(invalid, valid_json);
    char *top_p = strstr(invalid, "\"top_p\":0.8");
    assert(top_p);
    top_p[strlen("\"top_p\":")] = '2';
    assert(!bolt_generation_config_parse(invalid, 151936, &config));
}

static void test_sampling(void) {
    bolt_generation_config config = {
        .top_k = 1, .temperature = 0.7f, .top_p = 0.8f, .do_sample = 1
    };
    const float logits[] = {0.0f, 1.0f, 2.0f, -1.0f};
    uint64_t rng = 1234567;
    uint32_t token = UINT32_MAX;
    assert(bolt_sample_logits_f32(logits, 4, &config, &rng, &token));
    assert(token == 2);

    config.do_sample = 0;
    assert(bolt_sample_logits_f32(logits, 4, &config, NULL, &token));
    assert(token == 2);

    const float invalid[] = {0.0f, NAN};
    assert(!bolt_sample_logits_f32(invalid, 2, &config, NULL, &token));
}

int main(void) {
    test_generation_config();
    test_sampling();
    puts("BoltAI generation config and sampling tests passed.");
    return 0;
}
