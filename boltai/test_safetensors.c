#include "safetensors.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

static void write_u64_le(FILE *file, uint64_t value) {
    unsigned char bytes[8];
    for (unsigned int i = 0; i < 8; ++i) bytes[i] = (unsigned char)(value >> (8u * i));
    assert(fwrite(bytes, 1, sizeof(bytes), file) == sizeof(bytes));
}

int main(void) {
    const char header[] =
        "{\"weight\":{\"dtype\":\"BF16\",\"shape\":[2],\"data_offsets\":[0,4]},"
        "\"half\":{\"dtype\":\"F16\",\"shape\":[2],\"data_offsets\":[4,8]}}";
    FILE *file = fopen("build/test.safetensors", "wb");
    assert(file);
    write_u64_le(file, sizeof(header) - 1);
    assert(fwrite(header, 1, sizeof(header) - 1, file) == sizeof(header) - 1);
    const unsigned char values[] = {0x80, 0x3f, 0x00, 0x40, 0x00, 0x3c, 0x01, 0x00};
    assert(fwrite(values, 1, sizeof(values), file) == sizeof(values));
    assert(fclose(file) == 0);

    bolt_safetensors weights = {0};
    assert(bolt_safetensors_open(&weights, "build/test.safetensors"));
    assert(bolt_safetensors_tensor_count(&weights) == 2);
    const bolt_safetensors_tensor *tensor = bolt_safetensors_find(&weights, "weight");
    assert(tensor && tensor->dtype == BOLT_SAFE_DTYPE_BF16);
    assert(tensor->rank == 1 && tensor->shape[0] == 2);
    const unsigned char *mapped = (const unsigned char *)bolt_safetensors_tensor_data(&weights, tensor);
    assert(mapped && mapped[0] == 0x80 && mapped[1] == 0x3f);
    float output[2] = {0};
    assert(bolt_safetensors_read_f32(&weights, tensor, output, 2));
    assert(output[0] == 1.0f && output[1] == 2.0f);
    const bolt_safetensors_tensor *half = bolt_safetensors_find(&weights, "half");
    assert(half && half->dtype == BOLT_SAFE_DTYPE_F16);
    assert(bolt_safetensors_read_f32(&weights, half, output, 2));
    assert(output[0] == 1.0f && output[1] > 5.9e-8f && output[1] < 6.0e-8f);
    bolt_safetensors_tensor copied_descriptor = *tensor;
    assert(!bolt_safetensors_read_f32(&weights, &copied_descriptor, output, 2));
    assert(!bolt_safetensors_read_f32(&weights, tensor, output, 1));
    bolt_safetensors_close(&weights);
    assert(bolt_safetensors_tensor_count(&weights) == 0);
    puts("BoltAI safetensors tests passed.");
    return 0;
}
