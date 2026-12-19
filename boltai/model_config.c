#include "model_config.h"

#include <ctype.h>
#include <errno.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static const char *find_key(const char *json, const char *key) {
    if (!json || !key) return NULL;
    const size_t key_length = strlen(key);
    const char *p = json;
    size_t depth = 0;
    while (*p) {
        if (*p == '{' || *p == '[') {
            ++depth;
            ++p;
            continue;
        }
        if (*p == '}' || *p == ']') {
            if (depth == 0) return NULL;
            --depth;
            ++p;
            continue;
        }
        if (*p != '"') {
            ++p;
            continue;
        }
        const char *begin = ++p;
        while (*p) {
            if (*p == '\\') {
                if (!p[1]) return NULL;
                p += 2;
            } else if (*p == '"') {
                break;
            } else {
                ++p;
            }
        }
        if (*p != '"') return NULL;
        const char *end = p++;
        const char *after = p;
        while (*after == ' ' || *after == '\t' || *after == '\r' || *after == '\n')
            ++after;
        if (depth == 1 && *after == ':' &&
            (size_t)(end - begin) == key_length &&
            memcmp(begin, key, key_length) == 0) {
            ++after;
            while (*after == ' ' || *after == '\t' || *after == '\r' || *after == '\n')
                ++after;
            return after;
        }
        p = after;
    }
    return NULL;
}

static int read_size(const char *json, const char *key, size_t *out) {
    const char *p = find_key(json, key);
    if (!p || !isdigit((unsigned char)*p)) return 0;
    errno = 0;
    char *end = NULL;
    unsigned long long value = strtoull(p, &end, 10);
    if (errno || end == p || value == 0 || value > (unsigned long long)SIZE_MAX)
        return 0;
    if (*end && !isspace((unsigned char)*end) && *end != ',' && *end != '}')
        return 0;
    *out = (size_t)value;
    return 1;
}

static int read_float(const char *json, const char *key, float *out) {
    const char *p = find_key(json, key);
    if (!p) return 0;
    errno = 0;
    char *end = NULL;
    float value = strtof(p, &end);
    if (errno || end == p || !isfinite(value) || value <= 0.0f) return 0;
    if (*end && !isspace((unsigned char)*end) && *end != ',' && *end != '}')
        return 0;
    *out = value;
    return 1;
}

static int read_string(const char *json, const char *key, char *out, size_t cap) {
    const char *p = find_key(json, key);
    if (!p || *p++ != '"') return 0;
    size_t n = 0;
    while (*p && *p != '"') {
        if ((unsigned char)*p < 0x20 || *p == '\\' || n + 1 >= cap) return 0;
        out[n++] = *p++;
    }
    if (*p != '"' || n == 0) return 0;
    out[n] = '\0';
    return 1;
}

static int read_bool(const char *json, const char *key, int *out) {
    const char *p = find_key(json, key);
    if (!p) return 0;
    size_t length;
    int value;
    if (strncmp(p, "true", 4) == 0) { length = 4; value = 1; }
    else if (strncmp(p, "false", 5) == 0) { length = 5; value = 0; }
    else return 0;
    p += length;
    if (*p && !isspace((unsigned char)*p) && *p != ',' && *p != '}') return 0;
    *out = value;
    return 1;
}

int bolt_model_config_parse_qwen3(const char *json, bolt_model_config *config) {
    if (!json || !config) return 0;
    bolt_model_config parsed = {0};
    if (!read_string(json, "model_type", parsed.model_type, sizeof(parsed.model_type)) ||
        strcmp(parsed.model_type, "qwen3") != 0 ||
        !read_size(json, "hidden_size", &parsed.hidden_size) ||
        !read_size(json, "intermediate_size", &parsed.intermediate_size) ||
        !read_size(json, "num_hidden_layers", &parsed.layer_count) ||
        !read_size(json, "num_attention_heads", &parsed.query_head_count) ||
        !read_size(json, "num_key_value_heads", &parsed.kv_head_count) ||
        !read_size(json, "head_dim", &parsed.head_dimension) ||
        !read_size(json, "vocab_size", &parsed.vocabulary_size) ||
        !read_size(json, "bos_token_id", &parsed.bos_token_id) ||
        !read_size(json, "eos_token_id", &parsed.eos_token_id) ||
        !read_size(json, "max_position_embeddings", &parsed.max_position_embeddings) ||
        !read_float(json, "rms_norm_eps", &parsed.rms_norm_epsilon) ||
        !read_float(json, "rope_theta", &parsed.rope_theta) ||
        !read_bool(json, "tie_word_embeddings", &parsed.tie_word_embeddings))
        return 0;
    if (parsed.bos_token_id >= parsed.vocabulary_size ||
        parsed.eos_token_id >= parsed.vocabulary_size ||
        parsed.query_head_count % parsed.kv_head_count != 0 ||
        parsed.query_head_count > SIZE_MAX / parsed.head_dimension ||
        parsed.kv_head_count > SIZE_MAX / parsed.head_dimension ||
        parsed.hidden_size == 0 || parsed.intermediate_size == 0)
        return 0;
    *config = parsed;
    return 1;
}
