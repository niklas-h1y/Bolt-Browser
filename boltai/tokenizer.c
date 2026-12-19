#include "tokenizer.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct vocab_entry {
    char *text;
    uint32_t id;
} vocab_entry;

typedef struct added_entry {
    char *text;
    uint32_t id;
} added_entry;

typedef struct merge_entry {
    char *left;
    char *right;
    size_t rank;
} merge_entry;

typedef struct tokenizer_impl {
    vocab_entry *by_text;
    vocab_entry *by_id;
    size_t vocab_count;
    merge_entry *merges;
    size_t merge_count;
    added_entry *added_tokens;
    size_t added_count;
} tokenizer_impl;

static char *copy_string(const char *s) {
    size_t n = strlen(s);
    char *p = (char *)malloc(n + 1);
    if (p) memcpy(p, s, n + 1);
    return p;
}

static int compare_text(const void *a, const void *b) {
    const vocab_entry *x = (const vocab_entry *)a;
    const vocab_entry *y = (const vocab_entry *)b;
    return strcmp(x->text, y->text);
}

static int compare_id(const void *a, const void *b) {
    const vocab_entry *x = (const vocab_entry *)a;
    const vocab_entry *y = (const vocab_entry *)b;
    return x->id < y->id ? -1 : x->id > y->id ? 1 : 0;
}

static int compare_merge(const void *a, const void *b) {
    const merge_entry *x = (const merge_entry *)a;
    const merge_entry *y = (const merge_entry *)b;
    int c = strcmp(x->left, y->left);
    return c ? c : strcmp(x->right, y->right);
}

static void free_impl(tokenizer_impl *impl) {
    if (!impl) return;
    for (size_t i = 0; i < impl->vocab_count; ++i) free(impl->by_text[i].text);
    for (size_t i = 0; i < impl->merge_count; ++i) {
        free(impl->merges[i].left);
        free(impl->merges[i].right);
    }
    free(impl->by_text);
    free(impl->by_id);
    free(impl->merges);
    for (size_t i = 0; i < impl->added_count; ++i) free(impl->added_tokens[i].text);
    free(impl->added_tokens);
    free(impl);
}

static int load_vocab(tokenizer_impl *impl, const char *path) {
    FILE *file = fopen(path, "rb");
    if (!file) return 0;
    char line[8192];
    size_t capacity = 0;
    while (fgets(line, sizeof(line), file)) {
        size_t n = strlen(line);
        if (n == sizeof(line) - 1 && line[n - 1] != '\n') { fclose(file); return 0; }
        if (n && line[n - 1] == '\n') line[--n] = '\0';
        if (n && line[n - 1] == '\r') line[--n] = '\0';
        if (n == 0) continue;
        char *tab = strchr(line, '\t');
        if (!tab || tab == line || !tab[1]) { fclose(file); return 0; }
        *tab++ = '\0';
        for (const char *digit = line; *digit; ++digit) {
            if (*digit < '0' || *digit > '9') { fclose(file); return 0; }
        }
        char *end = NULL;
        unsigned long value = strtoul(line, &end, 10);
        if (!end || end == line || *end || value > UINT32_MAX) { fclose(file); return 0; }
        if (impl->vocab_count == capacity) {
            size_t next = capacity ? capacity * 2 : 256;
            if (next < capacity || next > SIZE_MAX / sizeof(vocab_entry)) { fclose(file); return 0; }
            vocab_entry *grown = (vocab_entry *)realloc(impl->by_text, next * sizeof(*grown));
            if (!grown) { fclose(file); return 0; }
            impl->by_text = grown;
            capacity = next;
        }
        impl->by_text[impl->vocab_count].text = copy_string(tab);
        impl->by_text[impl->vocab_count].id = (uint32_t)value;
        if (!impl->by_text[impl->vocab_count].text) { fclose(file); return 0; }
        ++impl->vocab_count;
    }
    int ok = !ferror(file);
    fclose(file);
    if (!ok || impl->vocab_count == 0) return 0;
    impl->by_id = (vocab_entry *)malloc(impl->vocab_count * sizeof(*impl->by_id));
    if (!impl->by_id) return 0;
    memcpy(impl->by_id, impl->by_text, impl->vocab_count * sizeof(*impl->by_id));
    qsort(impl->by_text, impl->vocab_count, sizeof(*impl->by_text), compare_text);
    qsort(impl->by_id, impl->vocab_count, sizeof(*impl->by_id), compare_id);
    for (size_t i = 1; i < impl->vocab_count; ++i) {
        if (strcmp(impl->by_text[i - 1].text, impl->by_text[i].text) == 0 ||
            impl->by_id[i - 1].id == impl->by_id[i].id)
            return 0;
    }
    return 1;
}

static int load_merges(tokenizer_impl *impl, const char *path) {
    FILE *file = fopen(path, "rb");
    if (!file) return 0;
    char line[8192];
    size_t capacity = 0;
    while (fgets(line, sizeof(line), file)) {
        size_t n = strlen(line);
        if (n == sizeof(line) - 1 && line[n - 1] != '\n') { fclose(file); return 0; }
        if (n && line[n - 1] == '\n') line[--n] = '\0';
        if (n && line[n - 1] == '\r') line[--n] = '\0';
        if (n == 0 || line[0] == '#') continue;
        char *tab = strchr(line, '\t');
        if (!tab || tab == line || !tab[1]) { fclose(file); return 0; }
        *tab++ = '\0';
        if (impl->merge_count == capacity) {
            size_t next = capacity ? capacity * 2 : 256;
            if (next < capacity || next > SIZE_MAX / sizeof(merge_entry)) { fclose(file); return 0; }
            merge_entry *grown = (merge_entry *)realloc(impl->merges, next * sizeof(*grown));
            if (!grown) { fclose(file); return 0; }
            impl->merges = grown;
            capacity = next;
        }
        merge_entry *entry = &impl->merges[impl->merge_count];
        entry->left = copy_string(line);
        entry->right = copy_string(tab);
        entry->rank = impl->merge_count;
        if (!entry->left || !entry->right) {
            free(entry->left);
            free(entry->right);
            entry->left = NULL;
            entry->right = NULL;
            fclose(file);
            return 0;
        }
        ++impl->merge_count;
    }
    int ok = !ferror(file);
    fclose(file);
    if (!ok) return 0;
    qsort(impl->merges, impl->merge_count, sizeof(*impl->merges), compare_merge);
    for (size_t i = 1; i < impl->merge_count; ++i)
        if (compare_merge(&impl->merges[i - 1], &impl->merges[i]) == 0) return 0;
    return 1;
}

static int load_added_tokens(tokenizer_impl *impl, const char *path) {
    if (!path) return 1;
    FILE *file = fopen(path, "rb");
    if (!file) return 0;
    char line[8192];
    size_t capacity = 0;
    while (fgets(line, sizeof(line), file)) {
        size_t n = strlen(line);
        if (n == sizeof(line) - 1 && line[n - 1] != '\n') { fclose(file); return 0; }
        if (n && line[n - 1] == '\n') line[--n] = '\0';
        if (n && line[n - 1] == '\r') line[--n] = '\0';
        if (n == 0 || line[0] == '#') continue;
        char *tab = strchr(line, '\t');
        if (!tab || tab == line || !tab[1] || strchr(tab + 1, '\t')) { fclose(file); return 0; }
        *tab++ = '\0';
        for (const char *digit = line; *digit; ++digit) {
            if (*digit < '0' || *digit > '9') { fclose(file); return 0; }
        }
        char *end = NULL;
        unsigned long value = strtoul(line, &end, 10);
        if (!end || end == line || *end || value > UINT32_MAX) { fclose(file); return 0; }
        int found = 0;
        for (size_t i = 0; i < impl->vocab_count; ++i) {
            if (impl->by_text[i].id == (uint32_t)value &&
                strcmp(impl->by_text[i].text, tab) == 0) { found = 1; break; }
        }
        if (!found) { fclose(file); return 0; }
        for (size_t i = 0; i < impl->added_count; ++i) {
            if (impl->added_tokens[i].id == (uint32_t)value ||
                strcmp(impl->added_tokens[i].text, tab) == 0) { fclose(file); return 0; }
        }
        if (impl->added_count == capacity) {
            size_t next = capacity ? capacity * 2 : 32;
            if (next < capacity || next > SIZE_MAX / sizeof(added_entry)) { fclose(file); return 0; }
            added_entry *grown = (added_entry *)realloc(impl->added_tokens, next * sizeof(*grown));
            if (!grown) { fclose(file); return 0; }
            impl->added_tokens = grown;
            capacity = next;
        }
        impl->added_tokens[impl->added_count].text = copy_string(tab);
        impl->added_tokens[impl->added_count].id = (uint32_t)value;
        if (!impl->added_tokens[impl->added_count].text) { fclose(file); return 0; }
        ++impl->added_count;
    }
    int ok = !ferror(file);
    fclose(file);
    return ok;
}

int bolt_tokenizer_load_bpe_with_added(bolt_tokenizer *tokenizer,
                                       const char *vocabulary_path,
                                       const char *merges_path,
                                       const char *added_tokens_path) {
    if (!tokenizer || !vocabulary_path || !merges_path || tokenizer->implementation)
        return 0;
    tokenizer_impl *impl = (tokenizer_impl *)calloc(1, sizeof(*impl));
    if (!impl) return 0;
    if (!load_vocab(impl, vocabulary_path) || !load_merges(impl, merges_path) ||
        !load_added_tokens(impl, added_tokens_path)) {
        free_impl(impl);
        return 0;
    }
    tokenizer->implementation = impl;
    return 1;
}

int bolt_tokenizer_load_bpe(bolt_tokenizer *tokenizer,
                            const char *vocabulary_path,
                            const char *merges_path) {
    return bolt_tokenizer_load_bpe_with_added(tokenizer, vocabulary_path,
                                              merges_path, NULL);
}

size_t bolt_tokenizer_vocab_size(const bolt_tokenizer *tokenizer) {
    const tokenizer_impl *impl = tokenizer ? (const tokenizer_impl *)tokenizer->implementation : NULL;
    return impl ? impl->vocab_count : 0;
}

uint32_t bolt_tokenizer_max_token_id(const bolt_tokenizer *tokenizer) {
    const tokenizer_impl *impl = tokenizer ? (const tokenizer_impl *)tokenizer->implementation : NULL;
    return impl && impl->vocab_count ? impl->by_id[impl->vocab_count - 1].id : 0;
}

void bolt_tokenizer_destroy(bolt_tokenizer *tokenizer) {
    if (!tokenizer) return;
    free_impl((tokenizer_impl *)tokenizer->implementation);
    tokenizer->implementation = NULL;
}

static size_t utf8_encode(uint32_t cp, char out[5]) {
    if (cp <= 0x7f) { out[0] = (char)cp; out[1] = 0; return 1; }
    if (cp <= 0x7ff) {
        out[0] = (char)(0xc0 | (cp >> 6)); out[1] = (char)(0x80 | (cp & 0x3f)); out[2] = 0; return 2;
    }
    if (cp <= 0xffff) {
        out[0] = (char)(0xe0 | (cp >> 12)); out[1] = (char)(0x80 | ((cp >> 6) & 0x3f));
        out[2] = (char)(0x80 | (cp & 0x3f)); out[3] = 0; return 3;
    }
    out[0] = (char)(0xf0 | (cp >> 18)); out[1] = (char)(0x80 | ((cp >> 12) & 0x3f));
    out[2] = (char)(0x80 | ((cp >> 6) & 0x3f)); out[3] = (char)(0x80 | (cp & 0x3f)); out[4] = 0; return 4;
}

static uint32_t byte_to_unicode(unsigned char b) {
    if ((b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174)
        return b;
    unsigned int offset = 0;
    for (unsigned int i = 0; i < (unsigned int)b; ++i) {
        if ((i >= 33 && i <= 126) || (i >= 161 && i <= 172) || (i >= 174 && i <= 255))
            continue;
        ++offset;
    }
    return 256u + offset;
}

static int unicode_to_byte(uint32_t cp, unsigned char *out) {
    if ((cp >= 33 && cp <= 126) || (cp >= 161 && cp <= 172) || (cp >= 174 && cp <= 255)) {
        *out = (unsigned char)cp; return 1;
    }
    if (cp < 256 || cp > 256 + 255) return 0;
    unsigned int wanted = cp - 256, seen = 0;
    for (unsigned int b = 0; b < 256; ++b) {
        if ((b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255))
            continue;
        if (seen++ == wanted) { *out = (unsigned char)b; return 1; }
    }
    return 0;
}

static const vocab_entry *find_text(const tokenizer_impl *impl, const char *text) {
    size_t lo = 0, hi = impl->vocab_count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        int c = strcmp(text, impl->by_text[mid].text);
        if (c == 0) return &impl->by_text[mid];
        if (c < 0) hi = mid; else lo = mid + 1;
    }
    return NULL;
}

static const vocab_entry *find_id(const tokenizer_impl *impl, uint32_t id) {
    size_t lo = 0, hi = impl->vocab_count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        if (id == impl->by_id[mid].id) return &impl->by_id[mid];
        if (id < impl->by_id[mid].id) hi = mid; else lo = mid + 1;
    }
    return NULL;
}

static size_t merge_rank(const tokenizer_impl *impl, const char *left, const char *right) {
    size_t lo = 0, hi = impl->merge_count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        int c = strcmp(left, impl->merges[mid].left);
        if (!c) c = strcmp(right, impl->merges[mid].right);
        if (!c) return impl->merges[mid].rank;
        if (c < 0) hi = mid; else lo = mid + 1;
    }
    return SIZE_MAX;
}

int bolt_tokenizer_encode_piece(const bolt_tokenizer *tokenizer,
                                const char *utf8, size_t utf8_length,
                                uint32_t *output, size_t output_capacity,
                                size_t *output_count) {
    if (!tokenizer || !tokenizer->implementation || (!utf8 && utf8_length) || !output_count)
        return 0;
    const tokenizer_impl *impl = (const tokenizer_impl *)tokenizer->implementation;
    if (utf8_length > SIZE_MAX / sizeof(char *)) return 0;
    char **symbols = (char **)calloc(utf8_length ? utf8_length : 1, sizeof(*symbols));
    if (!symbols) return 0;
    size_t count = 0;
    for (size_t i = 0; i < utf8_length; ++i) {
        char encoded[5];
        utf8_encode(byte_to_unicode((unsigned char)utf8[i]), encoded);
        symbols[count] = copy_string(encoded);
        if (!symbols[count]) {
            for (size_t j = 0; j < count; ++j) free(symbols[j]);
            free(symbols); return 0;
        }
        ++count;
    }
    int merge_ok = 1;
    while (count > 1) {
        size_t best = SIZE_MAX, best_rank = SIZE_MAX;
        for (size_t i = 0; i + 1 < count; ++i) {
            size_t rank = merge_rank(impl, symbols[i], symbols[i + 1]);
            if (rank < best_rank) { best_rank = rank; best = i; }
        }
        if (best == SIZE_MAX) break;
        size_t a = strlen(symbols[best]), b = strlen(symbols[best + 1]);
        if (a > SIZE_MAX - b - 1) { merge_ok = 0; break; }
        char *joined = (char *)malloc(a + b + 1);
        if (!joined) { merge_ok = 0; break; }
        memcpy(joined, symbols[best], a);
        memcpy(joined + a, symbols[best + 1], b + 1);
        free(symbols[best]); free(symbols[best + 1]);
        symbols[best] = joined;
        for (size_t i = best + 1; i + 1 < count; ++i) symbols[i] = symbols[i + 1];
        --count;
    }
    int ok = merge_ok;
    *output_count = count;
    if (output_capacity < count || (count && !output)) ok = 0;
    if (ok) {
        for (size_t i = 0; i < count; ++i) {
            const vocab_entry *entry = find_text(impl, symbols[i]);
            if (!entry) { ok = 0; break; }
            output[i] = entry->id;
        }
    }
    for (size_t i = 0; i < count; ++i) free(symbols[i]);
    free(symbols);
    return ok;
}

int bolt_tokenizer_encode_text(const bolt_tokenizer *tokenizer,
                               const char *utf8, size_t utf8_length,
                               uint32_t *output, size_t output_capacity,
                               size_t *output_count) {
    if (!tokenizer || !tokenizer->implementation || (!utf8 && utf8_length) ||
        !output_count || utf8_length > SIZE_MAX / sizeof(uint32_t)) return 0;
    const tokenizer_impl *impl = (const tokenizer_impl *)tokenizer->implementation;
    uint32_t *temporary = (uint32_t *)calloc(utf8_length ? utf8_length : 1, sizeof(uint32_t));
    if (!temporary) return 0;
    size_t produced = 0, segment_start = 0, position = 0;
    while (position < utf8_length) {
        const added_entry *matched = NULL;
        size_t matched_length = 0;
        for (size_t i = 0; i < impl->added_count; ++i) {
            size_t length = strlen(impl->added_tokens[i].text);
            if (length > matched_length && length <= utf8_length - position &&
                memcmp(utf8 + position, impl->added_tokens[i].text, length) == 0) {
                matched = &impl->added_tokens[i];
                matched_length = length;
            }
        }
        if (!matched) { ++position; continue; }
        if (position > segment_start) {
            size_t count = 0;
            if (!bolt_tokenizer_encode_piece(tokenizer, utf8 + segment_start,
                    position - segment_start, temporary + produced,
                    utf8_length - produced, &count)) {
                free(temporary); *output_count = produced + count; return 0;
            }
            produced += count;
        }
        if (produced >= utf8_length) { free(temporary); return 0; }
        temporary[produced++] = matched->id;
        position += matched_length;
        segment_start = position;
    }
    if (segment_start < utf8_length) {
        size_t count = 0;
        if (!bolt_tokenizer_encode_piece(tokenizer, utf8 + segment_start,
                utf8_length - segment_start, temporary + produced,
                utf8_length - produced, &count)) {
            free(temporary); *output_count = produced + count; return 0;
        }
        produced += count;
    }
    *output_count = produced;
    if (output_capacity < produced || (produced && !output)) {
        free(temporary);
        return 0;
    }
    if (produced) memcpy(output, temporary, produced * sizeof(uint32_t));
    free(temporary);
    return 1;
}

static int decode_symbol(const char *token, unsigned char *bytes, size_t capacity, size_t *length) {
    size_t i = 0, used = 0, n = strlen(token);
    while (i < n) {
        unsigned char c = (unsigned char)token[i];
        uint32_t cp;
        size_t width;
        if (c < 0x80) { cp = c; width = 1; }
        else if (c >= 0xc2 && c <= 0xdf && i + 1 < n &&
                 ((unsigned char)token[i + 1] & 0xc0) == 0x80) {
            cp = ((uint32_t)(c & 0x1f) << 6) | ((unsigned char)token[i + 1] & 0x3f);
            width = 2;
        } else if (c >= 0xe0 && c <= 0xef && i + 2 < n &&
                   ((unsigned char)token[i + 1] & 0xc0) == 0x80 &&
                   ((unsigned char)token[i + 2] & 0xc0) == 0x80) {
            unsigned char c1 = (unsigned char)token[i + 1];
            if ((c == 0xe0 && c1 < 0xa0) || (c == 0xed && c1 >= 0xa0)) return 0;
            cp = ((uint32_t)(c & 0x0f) << 12) | ((uint32_t)(c1 & 0x3f) << 6) |
                 ((unsigned char)token[i + 2] & 0x3f);
            width = 3;
        } else if (c >= 0xf0 && c <= 0xf4 && i + 3 < n &&
                   ((unsigned char)token[i + 1] & 0xc0) == 0x80 &&
                   ((unsigned char)token[i + 2] & 0xc0) == 0x80 &&
                   ((unsigned char)token[i + 3] & 0xc0) == 0x80) {
            unsigned char c1 = (unsigned char)token[i + 1];
            if ((c == 0xf0 && c1 < 0x90) || (c == 0xf4 && c1 >= 0x90)) return 0;
            cp = ((uint32_t)(c & 0x07) << 18) | ((uint32_t)(c1 & 0x3f) << 12) |
                 (((unsigned char)token[i + 2] & 0x3f) << 6) |
                 ((unsigned char)token[i + 3] & 0x3f);
            width = 4;
        } else return 0;
        unsigned char value;
        if (!unicode_to_byte(cp, &value) || used == capacity) return 0;
        bytes[used++] = value;
        i += width;
    }
    *length = used;
    return 1;
}

int bolt_tokenizer_decode(const bolt_tokenizer *tokenizer,
                          const uint32_t *tokens, size_t token_count,
                          char *output, size_t output_capacity,
                          size_t *output_length) {
    if (!tokenizer || !tokenizer->implementation || (!tokens && token_count) ||
        !output_length || (!output && output_capacity)) return 0;
    const tokenizer_impl *impl = (const tokenizer_impl *)tokenizer->implementation;
    size_t needed = 0;
    for (size_t i = 0; i < token_count; ++i) {
        const vocab_entry *entry = find_id(impl, tokens[i]);
        if (!entry) return 0;
        size_t n = strlen(entry->text);
        if (n > SIZE_MAX - needed) return 0;
        needed += n;
    }
    unsigned char *temporary = (unsigned char *)malloc(needed ? needed : 1);
    if (!temporary) return 0;
    size_t used = 0;
    for (size_t i = 0; i < token_count; ++i) {
        const vocab_entry *entry = find_id(impl, tokens[i]);
        size_t written = 0;
        if (!decode_symbol(entry->text, temporary + used, needed - used, &written)) {
            free(temporary); return 0;
        }
        used += written;
    }
    *output_length = used;
    if (output_capacity < used || (used && !output)) { free(temporary); return 0; }
    if (used) memcpy(output, temporary, used);
    free(temporary);
    return 1;
}
