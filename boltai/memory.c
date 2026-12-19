#include "memory.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

void *bolt_alloc(size_t size) {
    if (size == 0) return NULL;
    return malloc(size);
}

void *bolt_calloc(size_t count, size_t size) {
    if (count == 0 || size == 0 || count > SIZE_MAX / size) return NULL;
    return calloc(count, size);
}

void *bolt_reallocarray(void *ptr, size_t count, size_t size) {
    if (count == 0 || size == 0 || count > SIZE_MAX / size) return NULL;
    return realloc(ptr, count * size);
}

char *bolt_strdup(const char *text) {
    if (text == NULL) return NULL;
    const size_t length = strlen(text);
    if (length == SIZE_MAX) return NULL;
    char *copy = (char *)bolt_alloc(length + 1);
    if (copy == NULL) return NULL;
    memcpy(copy, text, length + 1);
    return copy;
}

void bolt_free(void *ptr) {
    free(ptr);
}
