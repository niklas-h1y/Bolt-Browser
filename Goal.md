# ⚡ BoltAI — Project Goals & Development Roadmap

**Project:** Build BoltAI as the native, locally running AI system integrated into BoltBrowser.

**Core design decision:** BoltAI will use an existing pretrained model's weights. We will **not train a model**. We will build our own native inference engine and agent runtime around those weights, then connect that runtime to browser capabilities and tools.

The model supplies language understanding and generation. The custom BoltAI software is responsible for loading the model, running inference, deciding when tools are needed, executing tools safely, and returning their results to the model.

## 1. Product goals

BoltAI should:

- Run locally on the user's computer, without requiring a paid AI API or an Ollama installation.
- Use compatible pretrained model weights and the matching tokenizer/configuration.
- Have a custom native inference engine (C and/or Rust); do not make a third-party model runtime a required dependency.
- Work as an agent: select tools, call them, inspect their results, and continue reasoning until it can answer.
- Integrate with BoltBrowser tabs, page content, networking, and sidebar UI.
- Be installed and configured by the Windows installer, including downloading the selected model if the user chooses that setup.
- Clearly communicate hardware/model requirements and provide graceful errors when a model cannot run on the device.

## 2. System architecture

```text
┌──────────────────────────── BoltBrowser ────────────────────────────┐
│  Sidebar / chat UI       Active tab       Browser search/network     │
└──────────┬──────────────────┬──────────────────────┬─────────────────┘
           │ prompt           │ page content         │ search requests
           ▼                 ▼                      ▲
┌──────────────────────────── BoltAI ─────────────────────────────────┐
│  Agent runtime                                                     │
│  - conversation/context management                                 │
│  - model-specific prompt and tool-call formatting                  │
│  - tool selection, validation, dispatch, result handling           │
│  - pause → execute tool → resume generation loop                   │
│                 │                              ▲                   │
│                 ▼                              │                   │
│       Native inference engine                  │                   │
│       - tokenizer                               │                   │
│       - model/weight loader                     │                   │
│       - transformer forward pass                │                   │
│       - sampling and streaming                  │                   │
│                 │                              │                   │
│                 ▼                              │                   │
│        Pretrained model weights                 │                   │
│                                                │                   │
│  Tool registry / adapters ──────────────────────┘                   │
│  - Python execution       - Web search                             │
│  - Page summarization     - Markdown formatting/rendering          │
│  - Additional tools defined by the project                         │
└────────────────────────────────────────────────────────────────────┘
```

Keep these responsibilities separate:
1. **Model:** interprets the request, reasons, generates responses, and proposes tool calls.
2. **Inference engine:** tokenizes input, loads weights, executes the model, and streams generated output.
3. **Agent runtime:** manages the conversation and tool-calling cycle.
4. **Tool implementations:** perform real actions, such as searching or running Python.
5. **Browser integration:** supplies page context and browser services and displays the result.

## 3. Pretrained model policy

- Use pretrained, openly downloadable model weights; do not create a training pipeline.
- Select a model only after checking its license, redistribution terms, supported architecture, tokenizer, quantization formats, memory needs, and tool-use/instruction-following ability.
- The model loader, architecture implementation, tokenizer, and chat template must match the selected model. They are not interchangeable.
- Prefer a compact model/quantization that can run on ordinary supported consumer hardware, while allowing larger models on capable machines.
- Keep model files separate from the application binaries. The installer/first-run setup should download the selected compatible files, verify downloads where possible, and configure their paths.
- Do not claim that BoltAI has trained or created the pretrained model. BoltAI's custom work is its inference engine, agent runtime, tools, and browser integration.

## 4. Agent and tool system

Build a general tool framework rather than hard-coding a few text tags.

Each registered tool should define:
- A stable tool name and clear description.
- A parameter schema with required fields and validation.
- An execution adapter and a defined result format.
- Permission requirements and execution limits.
- Error and cancellation behavior.

The agent loop should:
1. Send the conversation and available tool descriptions to the model using the selected model's supported chat/tool-call format.
2. Parse the model output. Validate any proposed tool call against the registered tool and its parameter schema.
3. Ask for user approval when required by the tool's risk policy.
4. Execute the tool outside the model process, with appropriate limits.
5. Return the structured result to the model.
6. Resume generation with the updated context.
7. Repeat until the model produces a final answer, the user cancels, or a configured step/time limit is reached.

Do not assume every pretrained model supports the same native function-calling format. Implement a model-specific adapter and test the selected model's tool-use behavior. If the model emits malformed or unsupported calls, handle that safely rather than executing arbitrary text.

### Initial tools and capabilities

| Tool / capability | Required behavior |
|---|---|
| **Web Search** | Search the web for current information, return relevant titles, URLs, and text snippets, and allow the model to cite or identify its sources. Use BoltBrowser's networking/search integration where available. |
| **Python** | Execute model-proposed Python in a separate, restricted environment; capture standard output, errors, and results; return them to the agent. |
| **Page Summarization** | Extract readable content from the active tab and let the model summarize it or answer questions about it. Include a clear user-triggered “Summarize Page” action. |
| **Markdown** | Generate valid Markdown for headings, lists, tables, links, and fenced code. Render it safely in the sidebar; do not treat Markdown rendering as arbitrary code execution. |
| **Additional tools** | Make the registry extensible so further tools described in this file or added later can use the same schema, validation, permission, execution, and result cycle. |

### Tool security requirements

- Never execute Python or other generated code inside the browser's privileged UI process.
- A subprocess alone is **not** a security sandbox. Use OS-level isolation and resource controls where supported; document limitations on platforms where strong isolation is unavailable.
- Apply execution timeouts, memory/CPU limits where available, output-size limits, cancellation, and temporary-file cleanup.
- Require explicit user approval before code execution initially. Provide a clear permission model for any later user-configurable trust settings.
- Validate tool names and arguments; never execute arbitrary tool names or shell commands supplied by model text.
- Treat web pages, documents, and tool results as untrusted input. They must not be allowed to override system instructions or silently authorize actions.
- Do not expose browser credentials, cookies, local files, or privileged APIs to the model or Python environment by default.

## 5. Development roadmap

Work incrementally. Each step should be implemented, reviewed, and tested before moving on. Push completed work directly to the repository's `main` branch; do not create pull requests.

### Phase 1 — Native inference foundation
1. Establish the native project structure, build configuration, memory helpers, and error conventions.
2. Implement and test core tensor operations (matrix multiplication, RMS normalization, softmax, and SiLU).
3. Implement RoPE, multi-head attention, and the KV cache.
4. Implement the selected model's transformer blocks and forward pass.
5. Implement or integrate the tokenizer required by the selected pretrained model.
6. Implement model configuration parsing and a weight loader for the selected model format.
7. Implement sampling (temperature, top-p, repetition controls as appropriate) and streaming token generation.
8. Run standalone CLI inference tests and verify output, memory handling, and error paths.

### Phase 2 — Performance and model compatibility
9. Profile the native engine and optimize measured bottlenecks.
10. Add CPU parallelism where useful and supported.
11. Add the selected model format's required quantization support; validate numerical correctness against reference outputs.
12. Benchmark memory use and generation speed on documented hardware. Do not promise a fixed tokens-per-second target across different computers.

### Phase 3 — Agent runtime and tools
13. Implement conversation/context management and the model-specific chat template.
14. Implement tool registration, descriptions, parameter schemas, validation, and dispatch.
15. Implement the pause → tool execution → result injection → resume loop, including cancellation and maximum-step limits.
16. Implement the Python tool with isolation, permissions, timeouts, resource/output limits, and security tests.
17. Implement web search through BoltBrowser's networking/search facilities and return structured source information.
18. Implement active-page extraction, page summarization, and page Q&A.
19. Implement safe Markdown generation and rendering in the sidebar.
20. Add and test further tools specified in this roadmap using the shared tool framework.

### Phase 4 — BoltBrowser integration
21. Expose the native engine to the Electron/browser application through a stable interface (for example, a native library or a separate managed process).
22. Connect the sidebar chat UI, streaming output, active-tab context, tool status, errors, and cancellation.
23. Add the “Summarize Page” action and appropriate user permission prompts.
24. Test the complete workflow across supported Windows configurations and verify that the browser remains responsive during inference and tool execution.

### Phase 5 — Installer and first-run setup
25. Build a Windows installer that installs the browser and required BoltAI components without requiring the user to install a compiler, Python development environment, or Ollama.
26. On first run, detect hardware and available storage, explain model choices/requirements, and download the selected compatible pretrained weights and tokenizer/configuration files.
27. Verify downloaded files, configure paths, and provide progress, retry, cancellation, and recovery for failed downloads.
28. Run a first-start self-check and provide actionable errors if the model or hardware is unsupported.
29. Test a clean installation on a machine without development tools installed.

## 6. Testing and acceptance criteria

- **Native inference:** loads the selected pretrained model and produces coherent output without an external AI API or required Ollama runtime.
- **Tool calling:** the model can request a registered tool, the agent validates and executes it, and the model uses the returned result to finish the answer.
- **Search:** a request for current information triggers web search and the answer reflects returned results rather than invented live facts.
- **Python:** a calculation/data-processing request can trigger Python, return the actual execution result, and respect permissions and resource limits.
- **Summarization:** the active page can be summarized and queried using extracted page text.
- **Markdown:** responses render headings, lists, tables, links, and code blocks correctly and safely.
- **Reliability:** malformed tool calls, tool failures, timeouts, cancellation, oversized output, and model-load failures are handled without crashing the browser.
- **Privacy/security:** tools receive only the access needed for their task; untrusted page content cannot grant permissions or execute code.
- **Installation:** a clean Windows installation can set up the application and selected model without developer tools or a separately installed AI runtime.

## 7. Definition of done

BoltAI is complete when it runs locally inside BoltBrowser using pretrained weights and the custom native inference engine; can reliably reason through multi-step tasks using its registered tools; supports Python, live web search, page summarization, and safe Markdown output; and can be installed and configured through a straightforward Windows installer.

**Non-goal:** training a foundation model or fine-tuning a model as part of this project.
