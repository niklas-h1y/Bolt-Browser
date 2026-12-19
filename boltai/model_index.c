#define _FILE_OFFSET_BITS 64
#define _POSIX_C_SOURCE 200809L
#include "model_index.h"

#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct tensor_shard_entry {
    char *tensor_name;
    char *shard_name;
} tensor_shard_entry;

typedef struct model_index_impl {
    tensor_shard_entry *entries;
    size_t entry_count;
    char **shards;
    size_t shard_count;
} model_index_impl;

typedef struct parser {
    const char *cursor;
    const char *end;
} parser;

static void skip_ws(parser *p) {
    while (p->cursor < p->end &&
           (*p->cursor == ' ' || *p->cursor == '\t' ||
            *p->cursor == '\r' || *p->cursor == '\n')) ++p->cursor;
}

static char *parse_string(parser *p) {
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor++ != '"') return NULL;
    size_t capacity = (size_t)(p->end - p->cursor) + 1;
    char *value = (char *)malloc(capacity);
    if (!value) return NULL;
    size_t used = 0;
    while (p->cursor < p->end && *p->cursor != '"') {
        unsigned char ch = (unsigned char)*p->cursor++;
        if (ch == '\\') {
            if (p->cursor >= p->end) { free(value); return NULL; }
            char escaped = *p->cursor++;
            if (escaped == '"' || escaped == '\\' || escaped == '/') ch = (unsigned char)escaped;
            else if (escaped == 'n') ch = '\n';
            else if (escaped == 'r') ch = '\r';
            else if (escaped == 't') ch = '\t';
            else { free(value); return NULL; }
        }
        if (ch < 0x20) { free(value); return NULL; }
        value[used++] = (char)ch;
    }
    if (p->cursor >= p->end || *p->cursor++ != '"') { free(value); return NULL; }
    value[used] = '\0';
    return value;
}

static const char *find_root_key(const char *json, const char *key) {
    const char *p = json;
    size_t depth = 0, key_length = strlen(key);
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
        if (depth == 1 && *after == ':' &&
            (size_t)(end - begin) == key_length &&
            memcmp(begin, key, key_length) == 0) {
            ++after;
            while (*after == ' ' || *after == '\t' || *after == '\r' || *after == '\n') ++after;
            return after;
        }
        p = after;
    }
    return NULL;
}

static int safe_shard_name(const char *name) {
    size_t length = strlen(name);
    if (length < 12 || length > 255 ||
        strcmp(name + length - 12, ".safetensors") != 0 ||
        strstr(name, "..")) return 0;
    for (size_t i = 0; i < length; ++i) {
        char c = name[i];
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
              (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-'))
            return 0;
    }
    return 1;
}

static int compare_entry(const void *a, const void *b) {
    const tensor_shard_entry *x = (const tensor_shard_entry *)a;
    const tensor_shard_entry *y = (const tensor_shard_entry *)b;
    return strcmp(x->tensor_name, y->tensor_name);
}

static void destroy(model_index_impl *impl) {
    if (!impl) return;
    for (size_t i = 0; i < impl->entry_count; ++i) {
        free(impl->entries[i].tensor_name);
        free(impl->entries[i].shard_name);
    }
    for (size_t i = 0; i < impl->shard_count; ++i) free(impl->shards[i]);
    free(impl->entries);
    free(impl->shards);
    free(impl);
}

int bolt_model_index_load(bolt_model_index *index, const char *path) {
    if (!index || !path || index->implementation) return 0;
    FILE *file = fopen(path, "rb");
    if (!file) return 0;
    if (fseek(file, 0, SEEK_END) != 0) { fclose(file); return 0; }
    long length = ftell(file);
    if (length <= 0 || length > 64L * 1024L * 1024L ||
        fseek(file, 0, SEEK_SET) != 0) { fclose(file); return 0; }
    char *json = (char *)malloc((size_t)length + 1);
    if (!json) { fclose(file); return 0; }
    if (fread(json, 1, (size_t)length, file) != (size_t)length) {
        free(json); fclose(file); return 0;
    }
    fclose(file);
    json[length] = '\0';

    const char *map_start = find_root_key(json, "weight_map");
    if (!map_start || *map_start != '{') { free(json); return 0; }
    parser p = {map_start + 1, json + length};
    model_index_impl *impl = (model_index_impl *)calloc(1, sizeof(*impl));
    if (!impl) { free(json); return 0; }
    size_t entry_capacity = 0, shard_capacity = 0;
    int ok = 1;
    skip_ws(&p);
    while (p.cursor < p.end && *p.cursor != '}') {
        char *tensor = parse_string(&p);
        skip_ws(&p);
        if (!tensor || p.cursor >= p.end || *p.cursor++ != ':') {
            free(tensor); ok = 0; break;
        }
        char *shard = parse_string(&p);
        if (!shard || !*tensor || !safe_shard_name(shard)) {
            free(tensor); free(shard); ok = 0; break;
        }
        for (size_t i = 0; i < impl->entry_count; ++i) {
            if (strcmp(impl->entries[i].tensor_name, tensor) == 0) {
                ok = 0; break;
            }
        }
        if (!ok) { free(tensor); free(shard); break; }
        if (impl->entry_count == entry_capacity) {
            size_t next = entry_capacity ? entry_capacity * 2 : 256;
            if (next < entry_capacity || next > SIZE_MAX / sizeof(*impl->entries)) {
                free(tensor); free(shard); ok = 0; break;
            }
            tensor_shard_entry *grown = (tensor_shard_entry *)realloc(
                impl->entries, next * sizeof(*grown));
            if (!grown) { free(tensor); free(shard); ok = 0; break; }
            impl->entries = grown;
            entry_capacity = next;
        }
        impl->entries[impl->entry_count].tensor_name = tensor;
        impl->entries[impl->entry_count].shard_name = shard;
        ++impl->entry_count;

        int shard_found = 0;
        for (size_t i = 0; i < impl->shard_count; ++i)
            if (strcmp(impl->shards[i], shard) == 0) { shard_found = 1; break; }
        if (!shard_found) {
            if (impl->shard_count == shard_capacity) {
                size_t next = shard_capacity ? shard_capacity * 2 : 4;
                if (next < shard_capacity || next > SIZE_MAX / sizeof(*impl->shards)) {
                    ok = 0; break;
                }
                char **grown = (char **)realloc(impl->shards, next * sizeof(*grown));
                if (!grown) { ok = 0; break; }
                impl->shards = grown;
                shard_capacity = next;
            }
            size_t n = strlen(shard) + 1;
            impl->shards[impl->shard_count] = (char *)malloc(n);
            if (!impl->shards[impl->shard_count]) { ok = 0; break; }
            memcpy(impl->shards[impl->shard_count], shard, n);
            ++impl->shard_count;
        }
        skip_ws(&p);
        if (p.cursor < p.end && *p.cursor == ',') {
            ++p.cursor; skip_ws(&p);
            if (p.cursor >= p.end || *p.cursor == '}') { ok = 0; break; }
            continue;
        }
        break;
    }
    if (ok) {
        if (p.cursor >= p.end || *p.cursor++ != '}') ok = 0;
        skip_ws(&p);
        if (p.cursor < p.end && *p.cursor != ',' && *p.cursor != '}') ok = 0;
    }
    free(json);
    if (!ok || impl->entry_count == 0 || impl->shard_count == 0) {
        destroy(impl); return 0;
    }
    qsort(impl->entries, impl->entry_count, sizeof(*impl->entries), compare_entry);
    index->implementation = impl;
    return 1;
}

void bolt_model_index_close(bolt_model_index *index) {
    if (!index) return;
    destroy((model_index_impl *)index->implementation);
    index->implementation = NULL;
}

size_t bolt_model_index_tensor_count(const bolt_model_index *index) {
    const model_index_impl *impl = index ? (const model_index_impl *)index->implementation : NULL;
    return impl ? impl->entry_count : 0;
}

size_t bolt_model_index_shard_count(const bolt_model_index *index) {
    const model_index_impl *impl = index ? (const model_index_impl *)index->implementation : NULL;
    return impl ? impl->shard_count : 0;
}

const char *bolt_model_index_shard_name(const bolt_model_index *index,
                                        size_t shard_index) {
    const model_index_impl *impl = index ? (const model_index_impl *)index->implementation : NULL;
    if (!impl || shard_index >= impl->shard_count) return NULL;
    return impl->shards[shard_index];
}

const char *bolt_model_index_shard_for_tensor(const bolt_model_index *index,
                                              const char *tensor_name) {
    const model_index_impl *impl = index ? (const model_index_impl *)index->implementation : NULL;
    if (!impl || !tensor_name) return NULL;
    size_t low = 0, high = impl->entry_count;
    while (low < high) {
        size_t mid = low + (high - low) / 2;
        int order = strcmp(impl->entries[mid].tensor_name, tensor_name);
        if (order == 0) return impl->entries[mid].shard_name;
        if (order < 0) low = mid + 1;
        else high = mid;
    }
    return NULL;
}
