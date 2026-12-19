CC ?= cc
CFLAGS ?= -O3 -std=c11 -Wall -Wextra -Wpedantic
PREFIX ?= build
.PHONY: all test clean
all: $(PREFIX)/libboltai.a $(PREFIX)/boltai-runner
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
$(PREFIX)/model_config.o: model_config.c model_config.h | $(PREFIX)
	$(CC) $(CFLAGS) -c model_config.c -o $@
$(PREFIX)/tokenizer.o: tokenizer.c tokenizer.h | $(PREFIX)
	$(CC) $(CFLAGS) -c tokenizer.c -o $@
$(PREFIX)/boltai-runner: runner.c engine.c memory.c attention.c transformer.c model_config.c tokenizer.c safetensors.c generation_config.c sampling.c model_index.c model_loader.c model_runtime.c | $(PREFIX)
	$(CC) $(CFLAGS) runner.c engine.c memory.c attention.c transformer.c model_config.c tokenizer.c safetensors.c generation_config.c sampling.c model_index.c model_loader.c model_runtime.c -lm -o $@
$(PREFIX)/libboltai.a: $(PREFIX)/engine.o $(PREFIX)/memory.o $(PREFIX)/attention.o $(PREFIX)/transformer.o $(PREFIX)/model_config.o $(PREFIX)/tokenizer.o $(PREFIX)/safetensors.o $(PREFIX)/generation_config.o $(PREFIX)/sampling.o $(PREFIX)/model_index.o $(PREFIX)/model_loader.o $(PREFIX)/model_runtime.o
	ar rcs $@ $^
$(PREFIX)/test_engine: test_engine.c engine.c engine.h | $(PREFIX)
	$(CC) $(CFLAGS) test_engine.c engine.c -lm -o $@
$(PREFIX)/test_attention: test_attention.c attention.c attention.h engine.c engine.h memory.c memory.h | $(PREFIX)
	$(CC) $(CFLAGS) test_attention.c attention.c engine.c memory.c -lm -o $@
$(PREFIX)/test_transformer: test_transformer.c transformer.c transformer.h attention.c attention.h engine.c engine.h memory.c memory.h | $(PREFIX)
	$(CC) $(CFLAGS) test_transformer.c transformer.c attention.c engine.c memory.c -lm -o $@
$(PREFIX)/test_model_config: test_model_config.c model_config.c model_config.h | $(PREFIX)
	$(CC) $(CFLAGS) test_model_config.c model_config.c -lm -o $@
$(PREFIX)/test_tokenizer: test_tokenizer.c tokenizer.c tokenizer.h | $(PREFIX)
	$(CC) $(CFLAGS) test_tokenizer.c tokenizer.c -o $@
$(PREFIX)/safetensors.o: safetensors.c safetensors.h | $(PREFIX)
	$(CC) $(CFLAGS) -c safetensors.c -o $@
$(PREFIX)/test_safetensors: test_safetensors.c safetensors.c safetensors.h | $(PREFIX)
	$(CC) $(CFLAGS) test_safetensors.c safetensors.c -o $@
$(PREFIX)/generation_config.o: generation_config.c generation_config.h | $(PREFIX)
	$(CC) $(CFLAGS) -c generation_config.c -o $@
$(PREFIX)/sampling.o: sampling.c sampling.h generation_config.h | $(PREFIX)
	$(CC) $(CFLAGS) -c sampling.c -o $@
$(PREFIX)/test_sampling: test_sampling.c sampling.c generation_config.c sampling.h generation_config.h | $(PREFIX)
	$(CC) $(CFLAGS) test_sampling.c sampling.c generation_config.c -lm -o $@
$(PREFIX)/model_index.o: model_index.c model_index.h | $(PREFIX)
	$(CC) $(CFLAGS) -c model_index.c -o $@
$(PREFIX)/test_model_index: test_model_index.c model_index.c model_index.h | $(PREFIX)
	$(CC) $(CFLAGS) test_model_index.c model_index.c -o $@
$(PREFIX)/model_loader.o: model_loader.c model_loader.h model_config.h generation_config.h model_index.h safetensors.h tokenizer.h transformer.h | $(PREFIX)
	$(CC) $(CFLAGS) -c model_loader.c -o $@
$(PREFIX)/model_runtime.o: model_runtime.c model_runtime.h model_loader.h sampling.h | $(PREFIX)
	$(CC) $(CFLAGS) -c model_runtime.c -o $@
$(PREFIX)/test_model_loader: test_model_loader.c model_loader.c model_runtime.c model_config.c generation_config.c model_index.c safetensors.c tokenizer.c transformer.c attention.c engine.c memory.c sampling.c | $(PREFIX)
	$(CC) $(CFLAGS) test_model_loader.c model_loader.c model_runtime.c model_config.c generation_config.c model_index.c safetensors.c tokenizer.c transformer.c attention.c engine.c memory.c sampling.c -lm -o $@
test: $(PREFIX)/test_engine $(PREFIX)/test_attention $(PREFIX)/test_transformer $(PREFIX)/test_model_config $(PREFIX)/test_tokenizer $(PREFIX)/test_safetensors $(PREFIX)/test_sampling $(PREFIX)/test_model_index $(PREFIX)/test_model_loader
	./$(PREFIX)/test_engine
	./$(PREFIX)/test_attention
	./$(PREFIX)/test_transformer
	./$(PREFIX)/test_model_config
	./$(PREFIX)/test_tokenizer
	./$(PREFIX)/test_safetensors
	./$(PREFIX)/test_sampling
	./$(PREFIX)/test_model_index
	./$(PREFIX)/test_model_loader
clean:
	rm -rf $(PREFIX)
