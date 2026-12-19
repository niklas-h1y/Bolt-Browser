#ifndef BOLTAI_SAFETENSORS_H
#define BOLTAI_SAFETENSORS_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define BOLT_SAFETENSORS_MAX_RANK 8

typedef enum bolt_safetensors_dtype {
    BOLT_SAFE_DTYPE_UNKNOWN = 0,
    BOLT_SAFE_DTYPE_F16,
    BOLT_SAFE_DTYPE_BF16,
    BOLT_SAFE_DTYPE_F32,
    BOLT_SAFE_DTYPE_I8,
    BOLT_SAFE_DTYPE_U8,
    BOLT_SAFE_DTYPE_I16,
    BOLT_SAFE_DTYPE_I32,
    BOLT_SAFE_DTYPE_I64
} bolt_safetensors_dtype;

typedef struct bolt_safetensors_tensor {
    char *name;
    bolt_safetensors_dtype dtype;
    size_t rank;
    uint64_t shape[BOLT_SAFETENSORS_MAX_RANK];
    uint64_t data_offset;
    uint64_t byte_length;
} bolt_safetensors_tensor;

typedef struct bolt_safetensors {
    void *implementation;
} bolt_safetensors;

/* Initialize the handle as {0} before first use. Opens and validates one
 * safetensors shard; offsets are checked against the data section. The handle
 * owns the file stream and tensor descriptors until close. Not thread-safe. */
int bolt_safetensors_open(bolt_safetensors *file, const char *path);
void bolt_safetensors_close(bolt_safetensors *file);
size_t bolt_safetensors_tensor_count(const bolt_safetensors *file);
const bolt_safetensors_tensor *bolt_safetensors_find(
    const bolt_safetensors *file, const char *name);
/* Returns a read-only pointer into the mapped shard, valid until close. */
const void *bolt_safetensors_tensor_data(bolt_safetensors *file,
                                         const bolt_safetensors_tensor *tensor);

/* Reads F16, BF16, or F32 tensors and converts them to float32. The output
 * count must equal the tensor's element count. Other dtypes are metadata-only. */
int bolt_safetensors_read_f32(const bolt_safetensors *file,
                              const bolt_safetensors_tensor *tensor,
                              float *output, size_t output_count);

#ifdef __cplusplus
}
#endif
#endif
