#ifndef BOLT_MEMORY_H
#define BOLT_MEMORY_H

#include <stddef.h>

/*
 * Small, checked allocation helpers for the standalone BoltAI runtime.
 * All functions return NULL on failure and never terminate the process.
 */
void *bolt_alloc(size_t size);
void *bolt_calloc(size_t count, size_t size);
void *bolt_reallocarray(void *ptr, size_t count, size_t size);
char *bolt_strdup(const char *text);
void bolt_free(void *ptr);

#endif
