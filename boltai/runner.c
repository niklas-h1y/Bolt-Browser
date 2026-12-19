#define _POSIX_C_SOURCE 200809L
#include "model_runtime.h"
#include "sampling.h"

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

#define MAX_REQUEST_PIECES 100000u
#define MAX_PIECE_BYTES (4u * 1024u * 1024u)
#define MAX_REQUEST_BYTES (64u * 1024u * 1024u)
#define TOKEN_DECODE_CAPACITY 8192u

static void put_u32(unsigned char output[4], uint32_t value) {
    output[0] = (unsigned char)value;
    output[1] = (unsigned char)(value >> 8);
    output[2] = (unsigned char)(value >> 16);
    output[3] = (unsigned char)(value >> 24);
}

static uint32_t get_u32(const unsigned char input[4]) {
    return (uint32_t)input[0] | ((uint32_t)input[1] << 8) |
           ((uint32_t)input[2] << 16) | ((uint32_t)input[3] << 24);
}

static int write_u32(FILE *stream, uint32_t value) {
    unsigned char bytes[4];
    put_u32(bytes, value);
    return fwrite(bytes, 1, sizeof(bytes), stream) == sizeof(bytes);
}

/* 1 = complete read, 0 = clean EOF before any byte, -1 = truncated frame. */
static int read_u32(FILE *stream, uint32_t *value) {
    unsigned char bytes[4];
    size_t count = fread(bytes, 1, sizeof(bytes), stream);
    if (count == 0 && feof(stream)) return 0;
    if (count != sizeof(bytes)) return -1;
    *value = get_u32(bytes);
    return 1;
}

static int read_exact(FILE *stream, void *buffer, size_t length) {
    return length == 0 || fread(buffer, 1, length, stream) == length;
}

static void write_startup_error(const char *message) {
    const char magic[4] = {'B', 'O', 'L', 'T'};
    (void)fwrite(magic, 1, sizeof(magic), stdout);
    (void)write_u32(stdout, 1);
    size_t length = strlen(message);
    if (length > UINT32_MAX) length = UINT32_MAX;
    (void)write_u32(stdout, (uint32_t)length);
    (void)fwrite(message, 1, length, stdout);
    (void)fflush(stdout);
}

static void write_response_error(const char *message) {
    (void)write_u32(stdout, 1);
    size_t length = strlen(message);
    if (length > UINT32_MAX) length = UINT32_MAX;
    (void)write_u32(stdout, (uint32_t)length);
    (void)fwrite(message, 1, length, stdout);
    (void)write_u32(stdout, 0);
    (void)fflush(stdout);
}

static int write_response_chunk(const char *bytes, size_t length) {
    if (length > UINT32_MAX || !write_u32(stdout, (uint32_t)length)) return 0;
    if (length && fwrite(bytes, 1, length, stdout) != length) return 0;
    return fflush(stdout) == 0;
}

static int encode_pieces(const bolt_model *model, size_t context_capacity,
                         uint32_t piece_count, uint32_t **tokens_out,
                         size_t *token_count_out) {
    if (!model || !tokens_out || !token_count_out ||
        piece_count == 0 || piece_count > MAX_REQUEST_PIECES ||
        context_capacity > SIZE_MAX / sizeof(uint32_t)) return 0;
    uint32_t *tokens = (uint32_t *)malloc(context_capacity * sizeof(uint32_t));
    if (!tokens) return 0;
    size_t token_count = 0;
    size_t total_bytes = 0;
    for (uint32_t i = 0; i < piece_count; ++i) {
        uint32_t length = 0;
        int read_result = read_u32(stdin, &length);
        if (read_result != 1 || length == 0 || length > MAX_PIECE_BYTES ||
            total_bytes > MAX_REQUEST_BYTES - length) {
            free(tokens);
            return 0;
        }
        total_bytes += length;
        char *piece = (char *)malloc((size_t)length + 1);
        if (!piece) { free(tokens); return 0; }
        if (!read_exact(stdin, piece, length)) {
            free(piece); free(tokens); return 0;
        }
        piece[length] = '\0';
        size_t encoded = 0;
        int ok = bolt_tokenizer_encode_text(bolt_model_get_tokenizer(model),
            piece, length, tokens + token_count,
            context_capacity - token_count, &encoded);
        free(piece);
        if (!ok || encoded > context_capacity - token_count) {
            free(tokens);
            return 0;
        }
        token_count += encoded;
    }
    if (token_count == 0) { free(tokens); return 0; }
    *tokens_out = tokens;
    *token_count_out = token_count;
    return 1;
}

static int run_request(bolt_model *model, bolt_model_runtime *runtime,
                       size_t context_capacity, uint32_t piece_count) {
    uint32_t *prompt_tokens = NULL;
    size_t prompt_count = 0;
    if (!encode_pieces(model, context_capacity, piece_count,
                       &prompt_tokens, &prompt_count)) {
        write_response_error("Could not encode the prompt. Check the tokenizer assets and context limit.");
        return 1;
    }
    uint32_t max_new_tokens = 0;
    if (read_u32(stdin, &max_new_tokens) != 1 || max_new_tokens == 0 ||
        max_new_tokens > context_capacity - prompt_count) {
        free(prompt_tokens);
        write_response_error("Invalid generation length or context capacity exceeded.");
        return 1;
    }

    bolt_model_runtime_reset(runtime);
    for (size_t i = 0; i < prompt_count; ++i) {
        if (!bolt_model_runtime_forward(runtime, prompt_tokens[i])) {
            free(prompt_tokens);
            write_response_error("Native model forward pass failed while processing the prompt.");
            return 1;
        }
    }
    free(prompt_tokens);

    if (!write_u32(stdout, 0) || fflush(stdout) != 0) return 0;
    for (uint32_t step = 0; step < max_new_tokens; ++step) {
        uint32_t next_token = 0;
        if (!bolt_sample_logits_f32(bolt_model_runtime_logits(runtime),
                model->config.vocabulary_size, &model->generation,
                &runtime->rng_state, &next_token)) {
            write_response_error("Native token sampling failed.");
            return 1;
        }
        if (bolt_generation_config_is_eos(&model->generation, next_token)) break;

        char decoded[TOKEN_DECODE_CAPACITY];
        size_t decoded_length = 0;
        if (!bolt_tokenizer_decode(bolt_model_get_tokenizer(model),
                &next_token, 1, decoded, sizeof(decoded), &decoded_length)) {
            write_response_error("Native tokenizer could not decode a generated token.");
            return 1;
        }
        if (decoded_length && !write_response_chunk(decoded, decoded_length)) return 0;

        if (step + 1 < max_new_tokens &&
            !bolt_model_runtime_forward(runtime, next_token)) {
            write_response_error("Native model forward pass failed during generation.");
            return 1;
        }
    }
    (void)write_u32(stdout, 0);
    (void)fflush(stdout);
    return 1;
}

static int parse_size(const char *text, size_t *value) {
    if (!text || !*text || !value) return 0;
    for (const char *p = text; *p; ++p)
        if (*p < '0' || *p > '9') return 0;
    errno = 0;
    char *end = NULL;
    unsigned long long parsed = strtoull(text, &end, 10);
    if (errno || !end || *end || parsed == 0 || parsed > SIZE_MAX) return 0;
    *value = (size_t)parsed;
    return 1;
}

int main(int argc, char **argv) {
#if defined(_WIN32)
    (void)_setmode(_fileno(stdin), _O_BINARY);
    (void)_setmode(_fileno(stdout), _O_BINARY);
#endif
    if (argc < 3 || argc > 4) {
        write_startup_error("Usage: boltai-runner <model-directory> <context-capacity> [seed]");
        return 2;
    }
    size_t context_capacity = 0;
    if (!parse_size(argv[2], &context_capacity)) {
        write_startup_error("Invalid context capacity.");
        return 2;
    }
    uint64_t seed = UINT64_C(0x9e3779b97f4a7c15);
    if (argc == 4) {
        size_t parsed_seed = 0;
        if (!parse_size(argv[3], &parsed_seed)) {
            write_startup_error("Invalid random seed.");
            return 2;
        }
        seed = (uint64_t)parsed_seed;
    }

    bolt_model model = {0};
    bolt_model_runtime runtime = {0};
    if (!bolt_model_load_qwen3(&model, argv[1], context_capacity)) {
        write_startup_error("Could not load the Qwen3 BF16 model. Check config, tokenizer exports, safetensors index and shard files.");
        return 1;
    }
    if (!bolt_model_runtime_init(&runtime, &model, seed)) {
        bolt_model_unload(&model);
        write_startup_error("Could not allocate the native model runtime. Reduce context capacity or check available memory.");
        return 1;
    }

    const char magic[4] = {'B', 'O', 'L', 'T'};
    (void)fwrite(magic, 1, sizeof(magic), stdout);
    (void)write_u32(stdout, 0);
    (void)fflush(stdout);

    for (;;) {
        uint32_t piece_count = 0;
        int read_result = read_u32(stdin, &piece_count);
        if (read_result == 0) break;
        if (read_result < 0) break;
        if (!run_request(&model, &runtime, context_capacity, piece_count)) break;
    }

    bolt_model_runtime_free(&runtime);
    bolt_model_unload(&model);
    return 0;
}
