#include "sampling.h"

#include <math.h>
#include <stdlib.h>

typedef struct candidate {
    float score;
    uint32_t id;
} candidate;

static int compare_candidate(const void *a, const void *b) {
    const candidate *x = (const candidate *)a;
    const candidate *y = (const candidate *)b;
    if (x->score > y->score) return -1;
    if (x->score < y->score) return 1;
    return x->id < y->id ? -1 : x->id > y->id ? 1 : 0;
}

static uint64_t next_random(uint64_t *state) {
    uint64_t x = *state;
    if (x == 0) x = UINT64_C(0x9e3779b97f4a7c15);
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    *state = x;
    return x * UINT64_C(2685821657736338717);
}

static double random_unit(uint64_t *state) {
    return (double)(next_random(state) >> 11) * (1.0 / 9007199254740992.0);
}

int bolt_sample_logits_f32(const float *logits, size_t vocabulary_size,
                           const bolt_generation_config *config,
                           uint64_t *rng_state, uint32_t *token_id) {
    if (!logits || !config || !token_id || vocabulary_size == 0 ||
        vocabulary_size > UINT32_MAX || config->top_k > vocabulary_size ||
        !isfinite(config->temperature) || config->temperature <= 0.0f ||
        !isfinite(config->top_p) || config->top_p <= 0.0f || config->top_p > 1.0f)
        return 0;
    size_t best = 0;
    for (size_t i = 0; i < vocabulary_size; ++i) {
        if (!isfinite(logits[i])) return 0;
        if (logits[i] > logits[best]) best = i;
    }
    if (!config->do_sample) { *token_id = (uint32_t)best; return 1; }
    if (!rng_state) return 0;
    if (vocabulary_size > SIZE_MAX / sizeof(candidate)) return 0;
    candidate *items = (candidate *)malloc(vocabulary_size * sizeof(candidate));
    if (!items) return 0;
    const float inverse_temperature = 1.0f / config->temperature;
    if (!isfinite(inverse_temperature)) { free(items); return 0; }
    for (size_t i = 0; i < vocabulary_size; ++i) {
        items[i].score = logits[i] * inverse_temperature;
        if (!isfinite(items[i].score)) { free(items); return 0; }
        items[i].id = (uint32_t)i;
    }
    qsort(items, vocabulary_size, sizeof(candidate), compare_candidate);
    size_t count = config->top_k == 0 ? vocabulary_size : config->top_k;
    if (count == 0) { free(items); return 0; }
    const double maximum = items[0].score;
    double total = 0.0;
    for (size_t i = 0; i < count; ++i) {
        items[i].score = (float)exp((double)items[i].score - maximum);
        total += items[i].score;
    }
    if (!isfinite(total) || total <= 0.0) { free(items); return 0; }
    size_t keep = count;
    if (config->top_p < 1.0f) {
        double cumulative = 0.0;
        for (size_t i = 0; i < count; ++i) {
            cumulative += items[i].score / total;
            if (cumulative >= config->top_p) { keep = i + 1; break; }
        }
    }
    double kept_total = 0.0;
    for (size_t i = 0; i < keep; ++i) kept_total += items[i].score;
    double target = random_unit(rng_state) * kept_total;
    size_t selected = keep - 1;
    for (size_t i = 0; i < keep; ++i) {
        target -= items[i].score;
        if (target < 0.0) { selected = i; break; }
    }
    *token_id = items[selected].id;
    free(items);
    return 1;
}
