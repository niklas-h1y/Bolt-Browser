#define _FILE_OFFSET_BITS 64
#define _POSIX_C_SOURCE 200809L
#include "safetensors.h"

#include <errno.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#if defined(_WIN32)
#include <windows.h>
#include <io.h>
#else
#include <sys/mman.h>
#include <unistd.h>
#endif

typedef struct safe_impl {
    FILE *stream;
    bolt_safetensors_tensor *tensors;
    size_t tensor_count;
    uint64_t data_start;
    uint64_t data_length;
    uint64_t file_size;
    void *mapping;
    size_t mapping_size;
#if defined(_WIN32)
    void *mapping_handle;
#endif
} safe_impl;

typedef struct json_parser {
    const char *cursor;
    const char *end;
} json_parser;

static void skip_ws(json_parser *p) {
    while (p->cursor < p->end &&
           (*p->cursor == ' ' || *p->cursor == '\t' ||
            *p->cursor == '\r' || *p->cursor == '\n')) ++p->cursor;
}

static int parse_string(json_parser *p, char **out) {
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor++ != '"') return 0;
    size_t capacity = (size_t)(p->end - p->cursor) + 1;
    char *value = (char *)malloc(capacity);
    if (!value) return 0;
    size_t used = 0;
    while (p->cursor < p->end && *p->cursor != '"') {
        unsigned char ch = (unsigned char)*p->cursor++;
        if (ch == '\\') {
            if (p->cursor >= p->end) { free(value); return 0; }
            char escaped = *p->cursor++;
            if (escaped == '"' || escaped == '\\' || escaped == '/') ch = (unsigned char)escaped;
            else if (escaped == 'b') ch = '\b';
            else if (escaped == 'f') ch = '\f';
            else if (escaped == 'n') ch = '\n';
            else if (escaped == 'r') ch = '\r';
            else if (escaped == 't') ch = '\t';
            else { free(value); return 0; }
        }
        if (ch < 0x20) { free(value); return 0; }
        value[used++] = (char)ch;
    }
    if (p->cursor >= p->end || *p->cursor++ != '"') { free(value); return 0; }
    value[used] = '\0';
    *out = value;
    return 1;
}

static int parse_u64(json_parser *p, uint64_t *out) {
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor < '0' || *p->cursor > '9') return 0;
    uint64_t value = 0;
    while (p->cursor < p->end && *p->cursor >= '0' && *p->cursor <= '9') {
        unsigned int digit = (unsigned int)(*p->cursor++ - '0');
        if (value > (UINT64_MAX - digit) / 10) return 0;
        value = value * 10 + digit;
    }
    *out = value;
    return 1;
}

static int skip_value(json_parser *p);

static int skip_compound(json_parser *p, char open, char close) {
    if (p->cursor >= p->end || *p->cursor++ != open) return 0;
    skip_ws(p);
    if (p->cursor < p->end && *p->cursor == close) { ++p->cursor; return 1; }
    for (;;) {
        if (open == '{') {
            char *key = NULL;
            if (!parse_string(p, &key)) return 0;
            free(key);
            skip_ws(p);
            if (p->cursor >= p->end || *p->cursor++ != ':') return 0;
        }
        if (!skip_value(p)) return 0;
        skip_ws(p);
        if (p->cursor >= p->end) return 0;
        if (*p->cursor == close) { ++p->cursor; return 1; }
        if (*p->cursor++ != ',') return 0;
    }
}

static int skip_value(json_parser *p) {
    skip_ws(p);
    if (p->cursor >= p->end) return 0;
    if (*p->cursor == '"') {
        char *value = NULL;
        int ok = parse_string(p, &value);
        free(value);
        return ok;
    }
    if (*p->cursor == '{') return skip_compound(p, '{', '}');
    if (*p->cursor == '[') return skip_compound(p, '[', ']');
    const char *start = p->cursor;
    while (p->cursor < p->end && *p->cursor != ',' &&
           *p->cursor != '}' && *p->cursor != ']' &&
           *p->cursor != ' ' && *p->cursor != '\t' &&
           *p->cursor != '\r' && *p->cursor != '\n') ++p->cursor;
    return p->cursor > start;
}

static bolt_safetensors_dtype parse_dtype(const char *s) {
    if (strcmp(s, "F16") == 0) return BOLT_SAFE_DTYPE_F16;
    if (strcmp(s, "BF16") == 0) return BOLT_SAFE_DTYPE_BF16;
    if (strcmp(s, "F32") == 0) return BOLT_SAFE_DTYPE_F32;
    if (strcmp(s, "I8") == 0) return BOLT_SAFE_DTYPE_I8;
    if (strcmp(s, "U8") == 0) return BOLT_SAFE_DTYPE_U8;
    if (strcmp(s, "I16") == 0) return BOLT_SAFE_DTYPE_I16;
    if (strcmp(s, "I32") == 0) return BOLT_SAFE_DTYPE_I32;
    if (strcmp(s, "I64") == 0) return BOLT_SAFE_DTYPE_I64;
    return BOLT_SAFE_DTYPE_UNKNOWN;
}

static size_t dtype_size(bolt_safetensors_dtype dtype) {
    switch (dtype) {
        case BOLT_SAFE_DTYPE_F16:
        case BOLT_SAFE_DTYPE_BF16:
        case BOLT_SAFE_DTYPE_I16: return 2;
        case BOLT_SAFE_DTYPE_F32:
        case BOLT_SAFE_DTYPE_I32: return 4;
        case BOLT_SAFE_DTYPE_I64: return 8;
        case BOLT_SAFE_DTYPE_I8:
        case BOLT_SAFE_DTYPE_U8: return 1;
        default: return 0;
    }
}

static int parse_shape(json_parser *p, bolt_safetensors_tensor *tensor) {
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor++ != '[') return 0;
    skip_ws(p);
    if (p->cursor < p->end && *p->cursor == ']') { ++p->cursor; return 1; }
    for (;;) {
        if (tensor->rank >= BOLT_SAFETENSORS_MAX_RANK ||
            !parse_u64(p, &tensor->shape[tensor->rank])) return 0;
        ++tensor->rank;
        skip_ws(p);
        if (p->cursor >= p->end) return 0;
        if (*p->cursor == ']') { ++p->cursor; return 1; }
        if (*p->cursor++ != ',') return 0;
    }
}

static int parse_offsets(json_parser *p, uint64_t *begin, uint64_t *end) {
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor++ != '[' ||
        !parse_u64(p, begin)) return 0;
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor++ != ',' ||
        !parse_u64(p, end)) return 0;
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor++ != ']') return 0;
    return *end >= *begin;
}

static int parse_tensor(json_parser *p, bolt_safetensors_tensor *tensor) {
    skip_ws(p);
    if (p->cursor >= p->end || *p->cursor++ != '{') return 0;
    int have_dtype = 0, have_shape = 0, have_offsets = 0;
    uint64_t begin = 0, end = 0;
    skip_ws(p);
    while (p->cursor < p->end && *p->cursor != '}') {
        char *key = NULL;
        if (!parse_string(p, &key)) return 0;
        skip_ws(p);
        if (p->cursor >= p->end || *p->cursor++ != ':') { free(key); return 0; }
        int ok = 1;
        if (strcmp(key, "dtype") == 0) {
            char *value = NULL;
            ok = parse_string(p, &value);
            if (ok) { tensor->dtype = parse_dtype(value); have_dtype = tensor->dtype != BOLT_SAFE_DTYPE_UNKNOWN; }
            free(value);
        } else if (strcmp(key, "shape") == 0) {
            ok = parse_shape(p, tensor);
            have_shape = ok;
        } else if (strcmp(key, "data_offsets") == 0) {
            ok = parse_offsets(p, &begin, &end);
            have_offsets = ok;
        } else {
            ok = skip_value(p);
        }
        free(key);
        if (!ok) return 0;
        skip_ws(p);
        if (p->cursor < p->end && *p->cursor == ',') {
            ++p->cursor;
            skip_ws(p);
            if (p->cursor >= p->end || *p->cursor == '}') return 0;
            continue;
        }
        break;
    }
    if (p->cursor >= p->end || *p->cursor++ != '}' ||
        !have_dtype || !have_shape || !have_offsets) return 0;
    uint64_t elements = 1;
    for (size_t i = 0; i < tensor->rank; ++i) {
        if (tensor->shape[i] == 0 || elements > UINT64_MAX / tensor->shape[i]) return 0;
        elements *= tensor->shape[i];
    }
    size_t width = dtype_size(tensor->dtype);
    if (width == 0 || elements > UINT64_MAX / width ||
        end - begin != elements * width) return 0;
    tensor->data_offset = begin;
    tensor->byte_length = end - begin;
    return 1;
}

static int seek_file(FILE *file, uint64_t offset) {
#if defined(_WIN32)
    if (offset > INT64_MAX) return 0;
    return _fseeki64(file, (__int64)offset, SEEK_SET) == 0;
#else
    if (offset > (uint64_t)INT64_MAX) return 0;
    return fseeko(file, (off_t)offset, SEEK_SET) == 0;
#endif
}

static uint64_t file_length(FILE *file) {
#if defined(_WIN32)
    if (_fseeki64(file, 0, SEEK_END) != 0) return UINT64_MAX;
    __int64 size = _ftelli64(file);
    return size < 0 ? UINT64_MAX : (uint64_t)size;
#else
    if (fseeko(file, 0, SEEK_END) != 0) return UINT64_MAX;
    off_t size = ftello(file);
    return size < 0 ? UINT64_MAX : (uint64_t)size;
#endif
}


static int map_shard(safe_impl *impl) {
    if (impl->mapping) return 1;
    if (impl->file_size == 0 || impl->file_size > SIZE_MAX) return 0;
#if defined(_WIN32)
    intptr_t native_handle = _get_osfhandle(_fileno(impl->stream));
    if (native_handle == -1) return 0;
    HANDLE mapping = CreateFileMappingA((HANDLE)native_handle, NULL,
                                        PAGE_READONLY, 0, 0, NULL);
    if (!mapping) return 0;
    void *view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0);
    if (!view) { CloseHandle(mapping); return 0; }
    impl->mapping_handle = (void *)mapping;
    impl->mapping = view;
#else
    void *view = mmap(NULL, (size_t)impl->file_size, PROT_READ, MAP_PRIVATE,
                      fileno(impl->stream), 0);
    if (view == MAP_FAILED) return 0;
    impl->mapping = view;
#endif
    impl->mapping_size = (size_t)impl->file_size;
    return 1;
}

static int owns_tensor(const safe_impl *impl,
                       const bolt_safetensors_tensor *tensor) {
    if (!impl || !tensor) return 0;
    for (size_t i = 0; i < impl->tensor_count; ++i)
        if (&impl->tensors[i] == tensor) return 1;
    return 0;
}

static int compare_offset(const void *a, const void *b) {
    const bolt_safetensors_tensor *x = (const bolt_safetensors_tensor *)a;
    const bolt_safetensors_tensor *y = (const bolt_safetensors_tensor *)b;
    return x->data_offset < y->data_offset ? -1 :
           x->data_offset > y->data_offset ? 1 : 0;
}

static void destroy_impl(safe_impl *impl) {
    if (!impl) return;
#if defined(_WIN32)
    if (impl->mapping) UnmapViewOfFile(impl->mapping);
    if (impl->mapping_handle) CloseHandle((HANDLE)impl->mapping_handle);
#else
    if (impl->mapping) munmap(impl->mapping, impl->mapping_size);
#endif
    if (impl->stream) fclose(impl->stream);
    for (size_t i = 0; i < impl->tensor_count; ++i) free(impl->tensors[i].name);
    free(impl->tensors);
    free(impl);
}

int bolt_safetensors_open(bolt_safetensors *file, const char *path) {
    if (!file || !path || file->implementation) return 0;
    FILE *stream = fopen(path, "rb");
    if (!stream) return 0;
    uint64_t total = file_length(stream);
    if (total < 8 || total == UINT64_MAX || !seek_file(stream, 0)) { fclose(stream); return 0; }
    unsigned char prefix[8];
    if (fread(prefix, 1, sizeof(prefix), stream) != sizeof(prefix)) { fclose(stream); return 0; }
    uint64_t header_size = 0;
    for (unsigned int i = 0; i < 8; ++i) header_size |= (uint64_t)prefix[i] << (8u * i);
    if (header_size == 0 || header_size > 64u * 1024u * 1024u ||
        header_size > total - 8 || header_size > SIZE_MAX - 1) { fclose(stream); return 0; }
    char *header = (char *)malloc((size_t)header_size + 1);
    if (!header) { fclose(stream); return 0; }
    if (fread(header, 1, (size_t)header_size, stream) != (size_t)header_size) {
        free(header); fclose(stream); return 0;
    }
    header[header_size] = '\0';
    safe_impl *impl = (safe_impl *)calloc(1, sizeof(*impl));
    if (!impl) { free(header); fclose(stream); return 0; }
    impl->stream = stream;
    impl->data_start = 8 + header_size;
    impl->data_length = total - impl->data_start;
    impl->file_size = total;

    json_parser p = {header, header + header_size};
    skip_ws(&p);
    int parsed = p.cursor < p.end && *p.cursor++ == '{';
    skip_ws(&p);
    size_t capacity = 0;
    while (parsed && p.cursor < p.end && *p.cursor != '}') {
        char *name = NULL;
        if (!parse_string(&p, &name)) { parsed = 0; break; }
        skip_ws(&p);
        if (p.cursor >= p.end || *p.cursor++ != ':') { free(name); parsed = 0; break; }
        skip_ws(&p);
        if (strcmp(name, "__metadata__") == 0) {
            parsed = skip_value(&p);
            free(name);
        } else {
            if (impl->tensor_count == capacity) {
                size_t next = capacity ? capacity * 2 : 128;
                if (next < capacity || next > SIZE_MAX / sizeof(*impl->tensors)) {
                    free(name); parsed = 0; break;
                }
                bolt_safetensors_tensor *grown = (bolt_safetensors_tensor *)realloc(
                    impl->tensors, next * sizeof(*grown));
                if (!grown) { free(name); parsed = 0; break; }
                impl->tensors = grown;
                capacity = next;
            }
            bolt_safetensors_tensor *tensor = &impl->tensors[impl->tensor_count];
            memset(tensor, 0, sizeof(*tensor));
            tensor->name = name;
            parsed = parse_tensor(&p, tensor);
            if (parsed) {
                if (tensor->data_offset > impl->data_length ||
                    tensor->byte_length > impl->data_length - tensor->data_offset) parsed = 0;
                else ++impl->tensor_count;
            }
            if (!parsed) free(tensor->name);
        }
        skip_ws(&p);
        if (p.cursor < p.end && *p.cursor == ',') {
            ++p.cursor;
            skip_ws(&p);
            if (p.cursor >= p.end || *p.cursor == '}') parsed = 0;
            continue;
        }
        break;
    }
    if (parsed) {
        if (p.cursor >= p.end || *p.cursor++ != '}') parsed = 0;
        skip_ws(&p);
        if (p.cursor != p.end) parsed = 0;
    }
    free(header);
    if (!parsed || impl->tensor_count == 0) { destroy_impl(impl); return 0; }

    qsort(impl->tensors, impl->tensor_count, sizeof(*impl->tensors), compare_offset);
    for (size_t i = 0; i < impl->tensor_count; ++i) {
        uint64_t previous_end = i == 0 ? 0 :
            impl->tensors[i - 1].data_offset + impl->tensors[i - 1].byte_length;
        if (impl->tensors[i].data_offset < previous_end) { destroy_impl(impl); return 0; }
        for (size_t j = 0; j < i; ++j) {
            if (strcmp(impl->tensors[i].name, impl->tensors[j].name) == 0) {
                destroy_impl(impl); return 0;
            }
        }
    }
    file->implementation = impl;
    return 1;
}

void bolt_safetensors_close(bolt_safetensors *file) {
    if (!file) return;
    destroy_impl((safe_impl *)file->implementation);
    file->implementation = NULL;
}

size_t bolt_safetensors_tensor_count(const bolt_safetensors *file) {
    const safe_impl *impl = file ? (const safe_impl *)file->implementation : NULL;
    return impl ? impl->tensor_count : 0;
}

const bolt_safetensors_tensor *bolt_safetensors_find(
    const bolt_safetensors *file, const char *name) {
    const safe_impl *impl = file ? (const safe_impl *)file->implementation : NULL;
    if (!impl || !name) return NULL;
    for (size_t i = 0; i < impl->tensor_count; ++i)
        if (strcmp(impl->tensors[i].name, name) == 0) return &impl->tensors[i];
    return NULL;
}


const void *bolt_safetensors_tensor_data(bolt_safetensors *file,
                                         const bolt_safetensors_tensor *tensor) {
    safe_impl *impl = file ? (safe_impl *)file->implementation : NULL;
    if (!impl || !owns_tensor(impl, tensor) ||
        tensor->data_offset > impl->data_length ||
        tensor->byte_length > impl->data_length - tensor->data_offset ||
        !map_shard(impl)) return NULL;
    uint64_t offset = impl->data_start + tensor->data_offset;
    if (offset > impl->file_size || tensor->byte_length > impl->file_size - offset)
        return NULL;
    return (const unsigned char *)impl->mapping + (size_t)offset;
}

static float half_to_float(uint16_t half) {
    uint32_t sign = (uint32_t)(half & 0x8000u) << 16;
    uint32_t exponent = (half >> 10) & 0x1fu;
    uint32_t mantissa = half & 0x03ffu;
    uint32_t bits;
    if (exponent == 0) {
        if (mantissa == 0) bits = sign;
        else {
            int shift = 0;
            while ((mantissa & 0x0400u) == 0) { mantissa <<= 1; ++shift; }
            mantissa &= 0x03ffu;
            bits = sign | ((uint32_t)(127 - 14 - shift) << 23) | (mantissa << 13);
        }
    } else if (exponent == 31) {
        bits = sign | 0x7f800000u | (mantissa << 13);
    } else {
        bits = sign | ((exponent + 112u) << 23) | (mantissa << 13);
    }
    float result;
    memcpy(&result, &bits, sizeof(result));
    return result;
}

static uint16_t read_le16(const unsigned char *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static uint32_t read_le32(const unsigned char *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) |
           ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

int bolt_safetensors_read_f32(const bolt_safetensors *file,
                              const bolt_safetensors_tensor *tensor,
                              float *output, size_t output_count) {
    const safe_impl *impl = file ? (const safe_impl *)file->implementation : NULL;
    if (!impl || !tensor || (!output && output_count) ||
        (tensor->dtype != BOLT_SAFE_DTYPE_F16 &&
         tensor->dtype != BOLT_SAFE_DTYPE_BF16 &&
         tensor->dtype != BOLT_SAFE_DTYPE_F32)) return 0;
    int owned = 0;
    for (size_t i = 0; i < impl->tensor_count; ++i) {
        if (&impl->tensors[i] == tensor) { owned = 1; break; }
    }
    if (!owned) return 0;
    uint64_t elements = 1;
    for (size_t i = 0; i < tensor->rank; ++i) {
        if (tensor->shape[i] == 0 || elements > UINT64_MAX / tensor->shape[i]) return 0;
        elements *= tensor->shape[i];
    }
    if (elements != output_count || tensor->data_offset > impl->data_length ||
        tensor->byte_length > impl->data_length - tensor->data_offset) return 0;
    size_t width = dtype_size(tensor->dtype);
    if (elements > SIZE_MAX / width ||
        !seek_file(impl->stream, impl->data_start + tensor->data_offset)) return 0;
    unsigned char buffer[8192];
    size_t index = 0;
    while (index < output_count) {
        size_t chunk = output_count - index;
        size_t max_values = sizeof(buffer) / width;
        if (chunk > max_values) chunk = max_values;
        size_t bytes = chunk * width;
        if (fread(buffer, 1, bytes, impl->stream) != bytes) return 0;
        for (size_t i = 0; i < chunk; ++i) {
            const unsigned char *value = buffer + i * width;
            if (tensor->dtype == BOLT_SAFE_DTYPE_F32) {
                uint32_t bits = read_le32(value);
                memcpy(&output[index + i], &bits, sizeof(bits));
            } else if (tensor->dtype == BOLT_SAFE_DTYPE_BF16) {
                uint32_t bits = (uint32_t)read_le16(value) << 16;
                memcpy(&output[index + i], &bits, sizeof(bits));
            } else {
                output[index + i] = half_to_float(read_le16(value));
            }
        }
        index += chunk;
    }
    return 1;
}
