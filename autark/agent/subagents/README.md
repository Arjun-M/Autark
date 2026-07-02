# Sub-Agents — Specialist Workers You Can Delegate To

The sub-agent system is how Autark breaks big problems into smaller pieces and hands each piece to a focused specialist.

Think of it like a software team:
- **You** (or the main agent) are the team lead
- The **SubAgentManager** is the project manager who assigns work
- Each **sub-agent** is a specialist with their own tools, instructions, and limits
- The **Supervisor** watches everyone and raises flags if things go wrong

## How It Works End to End

```
Main Agent (or your code)
  │
  │  "Research vector databases and write a summary"
  │
  ▼
SubAgentManager
  │
  ├── 1. Spawns a "researcher" sub-agent from the prebuilt template
  │      (or reuses one you already created)
  │
  ├── 2. Delegates the task
  │      ┌─────────────────────────────────┐
  │      │ SubAgentExecutor                 │
  │      │   │                              │
  │      │   ├── LLM call → tool calls      │
  │      │   │   (search_web, web_fetch)    │
  │      │   ├── LLM call → more tools      │
  │      │   ├── ... up to N rounds         │
  │      │   └── Final response             │
  │      └──────────┬──────────────────────┘
  │                 │
  │                 │ result.output
  │                 ▼
  ├── 3. Returns the structured research to the caller
  │
  └── 4. Cleans up the ephemeral agent
```

Each sub-agent runs its own **LLM + tool loop** — the same pattern as the main agent loop, but with its own system prompt and tool policy. It thinks, calls tools, gets results, thinks again, until it finishes or hits a limit.

## When Should You Use Sub-Agents?

**Good use cases:**
- A task has two unrelated parts (e.g. "research X and write tests for Y")
- A task requires a very different skill set (coding vs. security auditing)
- You want parallel execution (background workers run simultaneously)
- You want guardrails — a sub-agent can have stricter tool limits than the main agent
- You want to reuse the same specialist pattern across different projects

**When not to:**
- Simple single-step tasks (the main agent handles those fine)
- Tasks that need full conversational context (sub-agents start fresh each delegation)

## The 10 Prebuilt Templates

| Template | What It Does | Tools It Gets |
|---|---|---|
| `coder` | Writes and fixes code — reads files, edits, runs commands | read/write/terminal/search_files/edit |
| `researcher` | Searches the web and fetches pages for research | search_web, web_fetch |
| `analyst` | Reads data files and produces insights | read_file, search_files |
| `search_summarizer` | Takes raw search results and writes clean bullet points | *(none — pure LLM)* |
| `doc_writer` | Generates READMEs, API docs, guides from source code | read/write/search_files |
| `test_writer` | Writes and runs unit/integration tests | read/write/terminal/search_files |
| `security_auditor` | Scans code for vulnerabilities and secrets | read_file, search_files |
| `refactor_agent` | Restructures code for better architecture | read/write/edit/terminal/search_files |
| `memory_consolidator` | Distils session logs into persistent memory | read_file, write_file, glob |
| `orchestrator` | Breaks complex work into sub-tasks and delegates further | delegate_task only |

Each template has a carefully written system prompt that defines its behaviour, a tool allow-list that keeps it focused, and sensible resource limits so it can't run forever.

## Spawning and Delegating

There are two ways to use sub-agents:

### 1. From the Main Agent (Automatic)

If you're running Autark normally (Telegram, Web UI, or CLI), the main agent already has a `delegate_task` tool. It will decide on its own when to delegate. You don't need to do anything special — just give it complex tasks and it figures out the rest.

The agent's system prompt tells it: *"If a task needs a specialist, use delegate_task. Don't try to do everything yourself."*

### 2. Programmatically (From Your Code)

You can also use the SubAgentManager directly in your own scripts:

```typescript
import { SubAgentManager } from "./subagents/index.js";

const manager = new SubAgentManager(provider, toolRegistry);

// Spawn a researcher
const researcher = manager.spawnFromTemplate("researcher", {
  name: "My Researcher",
});

// Give it work
const result = await manager.delegate(
  researcher.id,
  "What are the key differences between SQL and NoSQL databases?"
);

console.log(result.output);
// → Clean structured report with sources
```

## Foreground vs. Background

**Foreground (default):** `await manager.delegate(id, task)` — blocks until done. Simple, predictable.

**Background:** `manager.delegateBackground(id, task)` — returns immediately with a `taskId`. The agent runs in a worker thread. Listen for the result via events:

```typescript
manager.on("task:completed", (event) => {
  if (event.data.result.success) {
    console.log(event.data.result.output);
  }
});
```

## Pipelines — Chaining Agents Together

A pipeline runs agents one after another, feeding each agent's output into the next. Useful for multi-stage processing.

```typescript
const result = await manager
  .pipeline([
    { agentId: researcher.id },                             // Stage 1: research
    { agentId: analyst.id,                                   // Stage 2: analyse
      inputTransform: (prev) => `Analyse this data:\n${prev}` },
    { agentId: docWriter.id },                               // Stage 3: document
  ])
  .run("Latest trends in WebAssembly");
```

Stages can run in parallel if you set `parallel: true`. The pipeline groups them intelligently.

## The Lifecycle of a Sub-Agent Task

```
spawn()            → Agent created, status: "idle"
  │
delegate(task)     → Status: "running"
  │
  ├── SubAgentExecutor.run()
  │     │
  │     ├── Round 1: LLM → decides to call search_web
  │     │            tool executes → result fed back
  │     │
  │     ├── Round 2: LLM → decides to call web_fetch
  │     │            tool executes → result fed back
  │     │
  │     ├── Round 3: LLM → calls message() with final answer
  │     │
  │     └── Returns SubAgentResult { output, tokensUsed, ... }
  │
  ├── Status: "completed" (or "failed" / "timeout")
  │
  └── Events emitted:
       agent:spawned → task:queued → task:started →
       tool:call → tool:result → ... →
       task:completed → agent:completed
```

## Safety Features

**Tool Policies:**
Every sub-agent has an `allowList` (only these tools) and optionally a `blockList` (never these tools). The `dangerousAllowed` flag controls whether dangerous tools (terminal, write_file) can run without asking the parent agent for permission.

**Circuit Breaker:**
If a sub-agent fails 3 times in a row, the circuit opens. Further delegations to that agent fail fast with "circuit open" — no LLM call wasted. The circuit closes automatically after a cooldown.

**Resource Limits:**
Each agent can have limits on total tokens, wall-clock time, tool calls, and LLM rounds. If any limit is hit, the task is terminated.

**Retry with Backoff:**
If a task fails, it can be retried automatically with exponential backoff:

```typescript
const agent = manager.spawn({
  // ...
  retry: { maxAttempts: 3, delayMs: 2000, backoffMultiplier: 2 },
});
```

## Events — Watching What Happens

The manager emits events for every significant moment. You can listen in:

```typescript
manager.on("agent:spawned", (e) => console.log(`${e.agentId} created`));
manager.on("tool:call", (e) => console.log(`→ ${e.data.tool}()`));
manager.on("tool:result", (e) => console.log(`  → ${e.data.success ? "OK" : "FAIL"}`));
manager.on("task:completed", (e) => console.log(`Done: ${e.data.result.output.slice(0, 100)}`));
```

Full list of event types: `agent:spawned`, `agent:started`, `agent:completed`, `agent:failed`, `agent:terminated`, `agent:timeout`, `task:queued`, `task:started`, `task:completed`, `task:failed`, `tool:call`, `tool:result`, `approval:request`, `approval:granted`, `approval:denied`, `pipeline:started`, `pipeline:completed`, `pipeline:failed`.

## Custom Sub-Agents

The prebuilt templates cover common cases, but you can create your own:

```typescript
const agent = manager.spawn({
  name: "My Custom Agent",
  systemPrompt: "You are a Python dependency analyzer...",
  tools: {
    allowList: ["read_file", "search_files"],
    maxCalls: 20,
  },
  limits: { maxTimeMs: 60_000, maxRounds: 5 },
  temperature: 0.1,
});
```

## The Files Behind It

```
subagents/
├── SubAgentManager.ts      — The main API. Spawn, delegate, pipeline, events.
├── SubAgentExecutor.ts     — Runs one task: LLM loop, tool execution, timeout.
├── SubAgentContext.ts      — Builds the context: system prompt, skills, memory.
├── types.ts                — Every interface and type in one place.
├── prebuilt/index.ts       — The 10 template definitions.
├── supervisor/Supervisor.ts — Circuit breaker, health checks, metrics.
├── worker/
│   ├── SubAgentWorker.ts   — Background execution via worker_threads.
│   └── worker.bootstrap.ts — Entry point for worker threads.
└── README.md               — This file.
```

## Flow Summary

```
Your Code / Main Agent
  │ delegate_task("coder", "Fix bug in auth.ts")
  ▼
SubAgentManager.spawnFromTemplate("coder")
  │ creates SubAgentInstance
  ▼
SubAgentManager.delegate(agentId, task)
  │
  ├── Checks circuit breaker (open? → fail fast)
  ├── Checks concurrency cap (full? → queue)
  │
  ▼
SubAgentExecutor.run(task)
  │
  ├── Build context (system prompt + skills + memory)
  ├── LLM call → parse response
  ├── For each tool call:
  │     ├── Check tool policy (allowed? within limits?)
  │     ├── Check dangerous (needs approval?)
  │     ├── Execute tool → get result
  │     └── Emit events
  ├── Feed results back to LLM
  ├── Repeat until finish (message/final) or limit
  │
  ▼
Return SubAgentResult { output, tokensUsed, rounds, ... }
  │
  ├── Manager updates metrics, emits events
  ├── If pending tasks in queue → drain next
  └── Return to caller
```

It's orchestration. Not magic. Just focused agents with guardrails.
