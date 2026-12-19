CC ?= cc
CFLAGS ?= -O3 -std=c11 -Wall -Wextra -Wpedantic
PREFIX ?= build
.PHONY: all clean
all: $(PREFIX)/libboltai.a
$(PREFIX):
	mkdir -p $(PREFIX)
$(PREFIX)/engine.o: engine.c engine.h | $(PREFIX)
	$(CC) $(CFLAGS) -c engine.c -o $@
$(PREFIX)/memory.o: memory.c memory.h | $(PREFIX)
	$(CC) $(CFLAGS) -c memory.c -o $@
$(PREFIX)/libboltai.a: $(PREFIX)/engine.o $(PREFIX)/memory.o
	ar rcs $@ $^
clean:
	rm -rf $(PREFIX)
