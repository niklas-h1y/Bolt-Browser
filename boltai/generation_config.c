#include "generation_config.h"

#include <ctype.h>
#include <errno.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static const char *find_key(const char *json, const char *key) {
    if (!json || !key) return NULL;
    size_t key_length = strlen(key), depth = 0;
    const char *p = json;
    while (*p) {
        if (*p == '{' || *p == '[') { ++depth; ++p; continue; }
        if (*p == '}' || *p == ']') { if (!depth) return NULL; --depth; ++p; continue; }
        if (*p != '"') { ++p; continue; }
        const char *begin = ++p;
        while (*p) {
            if (*p == '\\') { if (!p[1]) return NULL; p += 2; }
            else if (*p == '"') break;
            else ++p;
        }
        if (*p != '"') return NULL;
        const char *end = p++;
        const char *after = p;
        while (*after == ' ' || *after == '\t' || *after == '\r' || *after == '\n') ++after;
        if (depth == 1 && *after == ':' && (size_t)(end - begin) == key_length &&
            memcmp(begin, key, key_length) == 0) {
            ++after;
            while (*after == ' ' || *after == '\t' || *after == '\r' || *after == '\n') ++after;
            return after;
        }
        p = after;
    }
    return NULL;
}

static int read_uint(const char *json, const char *key, size_t *out) {
    const char *p = find_key(json, key);
    if (!p || !isdigit((unsigned char)*p)) return 0;
    errno = 0;
    char *end = NULL;
    unsigned long long value = strtoull(p, &end, 10);
    if (errno || end == p || value > (unsigned long long)SIZE_MAX) return 0;
    if (*end && !isspace((unsigned char)*end) && *end != ',' && *end != '}' && *end != ']')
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
    if (errno || end == p || !isfinite(value)) return 0;
    if (*end && !isspace((unsigned char)*end) && *end != ',' && *end != '}') return 0;
    *out = value;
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

static int read_eos_ids(const char *json, size_t vocabulary_size,
                        bolt_generation_config *config) {
    const char *p = find_key(json, "eos_token_id");
    if (!p) return 0;
    if (*p != '[') {
        size_t id;
        if (!read_uint(json, "eos_token_id", &id) || id >= vocabulary_size) return 0;
        config->eos_token_ids[0] = id;
        config->eos_token_count = 1;
        return 1;
    }
    ++p;
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') ++p;
    if (*p == ']') return 0;
    for (;;) {
        if (config->eos_token_count >= BOLT_MAX_EOS_TOKEN_IDS ||
            !isdigit((unsigned char)*p)) return 0;
        errno = 0;
        char *end = NULL;
        unsigned long long value = strtoull(p, &end, 10);
        if (errno || end == p || value >= vocabulary_size || value > SIZE_MAX) return 0;
        for (size_t i = 0; i < config->eos_token_count; ++i)
            if (config->eos_token_ids[i] == (size_t)value) return 0;
        config->eos_token_ids[config->eos_token_count++] = (size_t)value;
        p = end;
        while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') ++p;
        if (*p == ']') return config->eos_token_count > 0;
        if (*p++ != ',') return 0;
        while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') ++p;
    }
}

int bolt_generation_config_parse(const char *json, size_t vocabulary_size,
                                 bolt_generation_config *config) {
    if (!json || !config || vocabulary_size == 0) return 0;
    bolt_generation_config parsed = {0};
    if (!read_uint(json, "bos_token_id", &parsed.bos_token_id) ||
        !read_uint(json, "pad_token_id", &parsed.pad_token_id) ||
        !read_uint(json, "top_k", &parsed.top_k) ||
        !read_float(json, "temperature", &parsed.temperature) ||
        !read_float(json, "top_p", &parsed.top_p) ||
        !read_bool(json, "do_sample", &parsed.do_sample) ||
        !read_eos_ids(json, vocabulary_size, &parsed) ||
        parsed.bos_token_id >= vocabulary_size ||
        parsed.pad_token_id >= vocabulary_size ||
        parsed.top_k > vocabulary_size ||
        parsed.temperature <= 0.0f ||
        parsed.top_p <= 0.0f || parsed.top_p > 1.0f) return 0;
    *config = parsed;
    return 1;
}

int bolt_generation_config_is_eos(const bolt_generation_config *config,
                                  size_t token_id) {
    if (!config) return 0;
    for (size_t i = 0; i < config->eos_token_count; ++i)
        if (config->eos_token_ids[i] == token_id) return 1;
    return 0;
}
