#ifndef BOLTAI_SAMPLING_H
#define BOLTAI_SAMPLING_H

#include "generation_config.h"

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Samples from finite logits using temperature, top-k, and nucleus top-p.
 * The caller owns a nonzero, persistent RNG state for reproducibility. */
int bolt_sample_logits_f32(const float *logits, size_t vocabulary_size,
                           const bolt_generation_config *config,
                           uint64_t *rng_state, uint32_t *token_id);

#ifdef __cplusplus
}
#endif
#endif
