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
$(PREFIX)/libboltai.a: $(PREFIX)/engine.o $(PREFIX)/memory.o
	ar rcs $@ $^
$(PREFIX)/test_engine: test_engine.c engine.c engine.h | $(PREFIX)
	$(CC) $(CFLAGS) test_engine.c engine.c -lm -o $@
test: $(PREFIX)/test_engine
	./$(PREFIX)/test_engine
clean:
	rm -rf $(PREFIX)
