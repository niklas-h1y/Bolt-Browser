CC ?= cc
CFLAGS ?= -O3 -std=c11 -Wall -Wextra -Wpedantic
PREFIX ?= build
.PHONY: all test clean
all: $(PREFIX)/libboltai.a
$(PREFIX):
	mkdir -p $(PREFIX)
$(PREFIX)/engine.o: engine.c engine.h | $(PREFIX)
	$(CC) $(CFLAGS) -c engine.c -o $@
$(PREFIX)/memory.o: memory.c memory.h | $(PREFIX)
	$(CC) $(CFLAGS) -c memory.c -o $@
$(PREFIX)/attention.o: attention.c attention.h engine.h memory.h | $(PREFIX)
	$(CC) $(CFLAGS) -c attention.c -o $@
$(PREFIX)/transformer.o: transformer.c transformer.h attention.h engine.h memory.h | $(PREFIX)
	$(CC) $(CFLAGS) -c transformer.c -o $@
$(PREFIX)/libboltai.a: $(PREFIX)/engine.o $(PREFIX)/memory.o $(PREFIX)/attention.o $(PREFIX)/transformer.o
	ar rcs $@ $^
$(PREFIX)/test_engine: test_engine.c engine.c engine.h | $(PREFIX)
	$(CC) $(CFLAGS) test_engine.c engine.c -lm -o $@
$(PREFIX)/test_attention: test_attention.c attention.c attention.h engine.c engine.h memory.c memory.h | $(PREFIX)
	$(CC) $(CFLAGS) test_attention.c attention.c engine.c memory.c -lm -o $@
$(PREFIX)/test_transformer: test_transformer.c transformer.c transformer.h attention.c attention.h engine.c engine.h memory.c memory.h | $(PREFIX)
	$(CC) $(CFLAGS) test_transformer.c transformer.c attention.c engine.c memory.c -lm -o $@
test: $(PREFIX)/test_engine $(PREFIX)/test_attention $(PREFIX)/test_transformer
	./$(PREFIX)/test_engine
	./$(PREFIX)/test_attention
	./$(PREFIX)/test_transformer
clean:
	rm -rf $(PREFIX)
