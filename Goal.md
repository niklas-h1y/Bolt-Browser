# ⚡ BoltAI — Project Roadmap & Architecture (`goal.md`)

**Goal:** Build a fast, lightweight, custom-coded Large Language Model (LLM) engine from scratch in C/Rust (**BoltAI**) and integrate it directly into **BoltBrowser** with three core capabilities:
1. **Live Web Search (`<search>`)** — Mid-sentence internet lookups powered by BoltBrowser's own web engine.
2. **Page Summarization (`<page>`)** — One-click summarization and Q&A for the currently active browser tab.
3. **Python Code Execution (`<python>`)** — Local sandboxed Python runner for exact math, data parsing, and scripting.

---

## 🏗️ System Architecture

```text
[ BoltBrowser UI (Sidebar / Address Bar) ]
       │
       ├──► Active Tab Text ──────────────────────────┐
       │                                              ▼
       └──► User Prompt ──► [ BoltAI Engine (C / Rust) ]
                                   │
                    ┌──────────────┴──────────────┐
                    ▼                             ▼
        Detects <search>...</search>    Detects <python>...</python>
                    │                             │
                    ▼                             ▼
       [ BoltBrowser Background Fetch ]  [ Local Python Subprocess ]
       (Loads URL & strips HTML tags)    (Runs temp.py w/ 5s timeout)
                    │                             │
                    └──────────────┬──────────────┘
                                   ▼
                 Injects <result> / <output> into context
                                   │
                                   ▼
                 [ BoltAI Resumes Token Generation ]
```

---

## 📅 16-Day Build Schedule

### Phase 1: The Raw LLM Engine (Days 1–8)
*Build as a standalone CLI program first for fast debugging.*
- [ ] **Day 1:** Set up project structure, Makefile / Cargo.toml, and memory allocation helpers.
- [ ] **Day 2:** Implement core tensor math from scratch (`matmul`, `rmsnorm`, `softmax`, `silu`).
- [ ] **Day 3:** Implement Rotary Position Embeddings (`RoPE`) and Multi-Head Attention + KV Cache.
- [ ] **Day 4:** Connect Transformer layers into the forward-pass loop.
- [ ] **Day 5:** Build/integrate the BPE Tokenizer (text → token IDs → text).
- [ ] **Day 6:** Write the weight loader to read a small pre-trained open-source model (e.g., Qwen-2.5 1.5B/3B or Llama-3.2 1B/3B).
- [ ] **Day 7:** Implement sampling strategies (Temperature, Top-P) and the streaming token output loop.
- [ ] **Day 8:** Test standalone CLI text generation and verify coherent outputs.

### Phase 2: Speed & Optimization (Days 9–11)
*Make BoltAI run fast on standard consumer CPUs.*
- [ ] **Day 9:** Add multithreading (`OpenMP` in C or `Rayon` in Rust) to matrix multiplication loops.
- [ ] **Day 10:** Add basic quantization support (e.g., `Q8_0` or `Q4_0`) to cut RAM usage by 50–75% and double speed.
- [ ] **Day 11:** Benchmark tokens-per-second (target: 15+ tok/s) and fix any memory leaks.

### Phase 3: The Agentic Pause-and-Resume Loop (Days 12–13)
*Give BoltAI the ability to stop mid-sentence, run tools, and keep writing.*
- [ ] **Day 12:** Build the stream watcher to detect stop tags (`</search>` and `</python>`) and pause generation cleanly without clearing the KV cache.
- [ ] **Day 13 (Bonus Feature 1 — Python):** 
  - Write subprocess runner (`popen` in C / `std::process::Command` in Rust).
  - Save code to `temp.py`, enforce a 5-second timeout, capture `stdout`/`stderr`, and inject `<output>...</output>` back into the token stream.

### Phase 4: BoltBrowser Integration (Days 14–16)
*Compile BoltAI into a library and connect it to the browser.*
- [ ] **Day 14:** Compile BoltAI as a shared library (`.dll` / `.so` / `.dylib`) or direct C/C++ module and build the BoltBrowser AI Sidebar UI.
- [ ] **Day 15 (Core Feature — Live Search):** 
  - Connect `<search>query</search>` to BoltBrowser's networking/tab engine.
  - Fetch search results, strip HTML tags to extract clean text snippets, and feed `<result>...</result>` back to BoltAI.
- [ ] **Day 16 (Bonus Feature 2 — Page Summarizer & Polish):** 
  - Add a **"Summarize Page"** button that passes `document.body.innerText` of the active tab into BoltAI's prompt.
  - Add a user permission prompt before running `<python>` blocks for safety.
  - Final end-to-end testing!

---

## 🛠️ Tool Protocol (System Prompt Format)

When initializing BoltAI, prepend this system instruction so the model knows how to trigger BoltBrowser's tools:

```text
You are BoltAI, an intelligent assistant built into BoltBrowser.
You can pause your response at any time to use tools:
1. To search the internet for live facts, output: <search>your search query</search>
2. To run Python code for math, logic, or data processing, output: <python>your python code</python>
Wait for the system to return <result> or <output> before continuing your answer.
```

---

## ✅ Definition of Done
- [ ] BoltAI runs completely locally inside BoltBrowser with zero external AI API costs.
- [ ] Asking *"What is the current weather or top news today?"* automatically triggers `<search>` via BoltBrowser and answers with live facts.
- [ ] Asking *"What is 94827 * 18492?"* automatically triggers `<python>` and returns the exact calculated number.
- [ ] Clicking **"Summarize Page"** on any open tab generates an instant, accurate summary.
