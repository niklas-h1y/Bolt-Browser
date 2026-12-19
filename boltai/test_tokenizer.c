#include "tokenizer.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    bolt_tokenizer tokenizer = {0};
    assert(bolt_tokenizer_load_bpe(&tokenizer, "testdata/vocab.tsv", "testdata/merges.tsv"));

    const uint32_t expected[] = {4};
    uint32_t encoded[8] = {0};
    size_t count = 0;
    assert(bolt_tokenizer_encode_piece(&tokenizer, "ab", 2, encoded, 8, &count));
    assert(count == 1 && encoded[0] == expected[0]);

    char decoded[8] = {0};
    size_t decoded_length = 0;
    assert(bolt_tokenizer_decode(&tokenizer, encoded, count, decoded, sizeof(decoded), &decoded_length));
    assert(decoded_length == 2 && memcmp(decoded, "ab", 2) == 0);

    const char newline[] = "\n";
    assert(bolt_tokenizer_encode_piece(&tokenizer, newline, 1, encoded, 8, &count));
    assert(count == 1 && encoded[0] == 5);
    assert(bolt_tokenizer_decode(&tokenizer, encoded, count, decoded, sizeof(decoded), &decoded_length));
    assert(decoded_length == 1 && decoded[0] == '\n');

    assert(!bolt_tokenizer_encode_piece(&tokenizer, "ab", 2, encoded, 0, &count));
    assert(count == 1);
    bolt_tokenizer_destroy(&tokenizer);
    assert(tokenizer.implementation == NULL);
    puts("BoltAI tokenizer tests passed.");
    return 0;
}
