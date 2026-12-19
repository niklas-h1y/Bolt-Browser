#ifndef BOLTAI_ENGINE_H
#define BOLTAI_ENGINE_H
#include <stddef.h>
#include <stdint.h>
void bolt_matmul_f32(const float*,const float*,float*,size_t,size_t,size_t);
int bolt_matmul_f32_bf16_transposed(const float*,const uint16_t*,float*,size_t,size_t,size_t);
int bolt_rmsnorm_bf16_f32(float*,const float*,const uint16_t*,size_t,float);
int bolt_embedding_lookup_bf16(const uint16_t*,size_t,size_t,size_t,float*);
int bolt_tied_logits_bf16(const float*,const uint16_t*,size_t,size_t,float*);
void bolt_rmsnorm_f32(float*,const float*,const float*,size_t,float);
void bolt_softmax_f32(float*,size_t);
void bolt_silu_f32(float*,size_t);
void bolt_rope_f32(float*,size_t,size_t,float);
void bolt_rope_split_half_f32(float*,size_t,size_t,float);
void bolt_quantize_q8_0(const float*,signed char*,float*,size_t);
void bolt_dequantize_q8_0(const signed char*,float,float*,size_t);
#endif
