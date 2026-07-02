![Autark Banner](assets/images/Autark%20Banner.png)

# Autark — Autonomous Unified Task Agent Runtime Kernel

> ⚠️
> **Autark is in active development and is not yet considered stable.**
>
> Expect breaking changes as new features are added and refined. Feedback, bug reports, feature requests, and contributions are highly appreciated.

**Autark** is a production-grade, highly extensible TypeScript autonomous agent runtime kernel designed to run AI language models directly in your local environment. It connects LLM providers to your workspace, tools, and interfaces through three primary channels: a real-time Web UI, a secure Telegram Bot, and an interactive CLI. 

Autark is built for developers who need agents that actually *work*—meaning executing complex, multi-round, sandboxed terminal commands, reading and writing files safely, conducting web research, coordinating sub-agents, scheduling cron tasks, and responding to event triggers with advanced authorization logic.

---

## 🖥️ Previews & User Interface

### Web UI Dashboard & Real-Time Action Stream
The Web UI dashboard serves a modern, responsive chat interface featuring terminal command status updates, live file logs, and direct authorization request screens.
![Autark Web UI Dashboard](assets/preview/dashboard.png)

### CLI Execution & Usage Cost Profiling
Autark tracks token consumption and cumulative execution costs across prompt/completion API calls for detailed billing and safety boundaries.
![Autark Token Usage and Execution](assets/preview/usage.png)

---

## 📖 Table of Contents

1. [Key Capabilities](#-key-capabilities)
2. [Directory Architecture](#-directory-architecture)
3. [Quick Start & Installation](#-quick-start--installation)
4. [Running Modes](#-running-modes)
5. [Configuration Schema](#-configuration-schema)
6. [Tool System & Safety Model](#-tool-system--safety-model)
7. [Sub-Agent Ecosystem](#-sub-agent-ecosystem)
8. [Communication Channels](#-communication-channels)
9. [Event Trigger System](#-event-trigger-system)
10. [Development & Testing](#-development--testing)
11. [License](#-license)

---

## 🚀 Key Capabilities

*   **🔌 Universal LLM Connection** — Support for OpenAI, OpenRouter, Cloudflare AI, Gemini, Sarvam AI, and Ollama.
*   **👥 Autonomous Sub-Agent Orchestration** — Spawn specialist sub-agents dynamically with dedicated memory, system prompts, temperatures, and sandboxed file systems.
*   **📦 Safe Command Sandboxing** — Execute shell tools within process-confined environments using path confinement checks to prevent directory escaping.
*   **🔐 Risk-Based Approval Gates** — Dangerous tools (like shell execution, overwrite/write file) require explicit user authorization via Telegram inline keyboards or the Web UI.
*   **📡 Hybrid Routing Bus** — Event queuing, message throttling, typing indicators, and automatic OTP setup for channels.
*   **⏰ Declarative Cron Scheduling & Triggers** — Run periodic routines, or monitor system logs, patterns, and webhooks to fire specialized agent loops.
*   **🛠️ Skill System** — Dynamically inject domain-specific instructions (e.g. tracking long-term plans or condensing telemetry logs) into model prompts.

---

## 📂 Directory Architecture

The Autark repository is split into the core framework logic (`autark/`) and standard deployment channels (`apps/`).

```
autark-core/
├── apps/                          # Deployable apps & interface entry points
│   ├── cli/                       # CLI commands, argument routing, and REPL
│   │   ├── commands/              # CLI subcommand controllers (build, doctor, gateway, onboard, serve, skill)
│   │   └── main.ts                # Main CLI entry point
│   ├── telegram/                  # Telegram Bot application (using grammY)
│   └── web/                       # Fastify gateway server & React Web UI client (Vite)
├── assets/                        # Design, brand assets, previews, and banners
│   ├── images/                    # Main Autark branding assets
│   └── preview/                   # Visual dashboard and console previews
├── autark/                        # Core agent runtime library
│   ├── agent/                     # Core execution loop & built-in tooling
│   │   ├── loop.ts                # Main multi-round execution agent loop
│   │   ├── agent.ts               # AIAgent state representation
│   │   ├── tools/                 # Built-in file, shell, web, search, and delegation tools
│   │   └── subagents/             # Multi-agent coordination, supervision, and threading
│   ├── channels/                  # Base channel interfaces and configurations
│   ├── isolate/                   # Subprocess sandboxing & jail architecture
│   ├── session/                   # Session database interfaces and memory models
│   ├── cron/                      # Background cron scheduler services
│   ├── providers/                 # OpenAI-compatible API wrappers
│   ├── triggers/                  # Declarative event, regex pattern, and webhook triggers
│   └── utils/                     # Token telemetry, file systems helpers, and logger
├── package.json                   # Project scripts and dependencies
└── tsconfig.json                  # TypeScript compilation rules
```

### Key Files Reference
*   **Entry Point**: [apps/cli/main.ts](apps/cli/main.ts) - Standard entry point for commands.
*   **Core Logic**: [autark/index.ts](autark/index.ts) - The library's core API export mapping.
*   **Execution Loop**: [autark/agent/loop.ts](autark/agent/loop.ts) - Handles multi-round tool-calls and text yields.
*   **Configuration Manager**: [autark/config.ts](autark/config.ts) - Zod schema verification and configuration persistence.
*   **Sandboxing**: [autark/isolate/IsolateManager.ts](autark/isolate/IsolateManager.ts) - Configures jailed bash execution.
*   **Sub-Agents Coordinator**: [autark/agent/subagents/SubAgentManager.ts](autark/agent/subagents/SubAgentManager.ts) - Orchestrates background workers, supervisors, and pipelines.
*   **Event Trigger Service**: [autark/triggers/EventTriggerService.ts](autark/triggers/EventTriggerService.ts) - Matches inputs against declarative agent pipelines.

---

## ⚡ Quick Start & Installation

### Prerequisites
*   Node.js 18+ (LTS recommended)
*   An active API key from a supported provider (OpenAI, OpenRouter, Gemini, etc.)
*   (Optional) Telegram Bot token from [@BotFather](https://t.me/BotFather) for messaging workflows.

### Installation Steps

1.  **Clone and install dependencies:**
    ```bash
    git clone https://github.com/Arjun-M/autark.git
    cd autark-core
    npm install
    ```

2.  **Configure Environment Variables:**
    Copy the sample configuration template to configure credentials:
    ```bash
    cp .env.example .env
    ```
    Open [`.env`](.env) in your editor and configure your endpoints:
    ```env
    # Model API Access Configuration
    AI_API_KEY="your-api-key-here"
    AI_MODEL="gpt-4o"
    AI_BASE_URL="https://api.openai.com/v1"

    # Port config (Optional)
    PORT=18790
    ```

3.  **Bootstrap settings via Onboarding:**
    Autark contains an onboarding wizard to populate settings. Run:
    ```bash
    npm run autark onboard
    ```
    This initializes `.autark/settings.json` in your project folder.

4.  **Start in Development Mode:**
    Launch the interactive TUI launcher:
    ```bash
    npm run dev
    # or
    npm run autark
    ```

---

## ⚙️ Running Modes

The Autark CLI provides several commands to manage, compile, and execute the agent runtime:

### Interactive TUI Launcher
Launches an interactive console prompt to configure ports and select which channels to run (Web UI and/or Telegram Bot).
```bash
npm run autark
# or
npm run dev
```

### `autark start` (or `autark run`)
Launches the Gateway daemon (Fastify Web server + Telegram Bot) simultaneously.
```bash
npm run autark start
```
*   **Web UI Location**: `http://127.0.0.1:18790`
*   **REST API Host**: `http://127.0.0.1:18790`


### `autark onboard`
Launches an interactive console wizard that walks you through configuring provider keys, Telegram parameters, and paths.
```bash
npm run autark onboard
```

### `autark doctor`
Diagnoses environment files, verifies compiler configs, validates `.autark` databases, and checks connection latency to your LLM API.
```bash
npm run autark doctor
```

### `autark build`
Compiles backend TypeScript files and builds the production React Web UI bundle.
```bash
npm run autark build
```

---

## 🛠️ Configuration Schema

Autark stores its system configurations in `.autark/settings.json`. It is validated on startup via a strict Zod schema inside [autark/config.ts](autark/config.ts).

Here is a typical production configuration structure:

```json
{
  "agents": {
    "defaults": {
      "workspace": "/path/to/your/workspace",
      "model": "gpt-4o",
      "provider": "openai",
      "maxTokens": 8192,
      "temperature": 0.1,
      "botName": "autark",
      "maxToolIterations": 200,
      "maxToolResultChars": 16000,
      "timezone": "UTC",
      "sessionTtlMinutes": 0,
      "maxMessages": 120,
      "consolidationRatio": 0.5,
      "dream": {
        "intervalH": 2,
        "maxBatchSize": 20,
        "maxIterations": 15
      }
    }
  },
  "channels": {
    "telegram": {
      "enabled": false,
      "token": null,
      "allowedUsers": [],
      "botName": "autark"
    },
    "webui": {
      "enabled": true
    }
  },
  "api": {
    "host": "127.0.0.1",
    "port": 8900,
    "timeout": 120
  },
  "gateway": {
    "host": "127.0.0.1",
    "port": 18790
  },
  "tools": {
    "terminalEnabled": true,
    "webSearchEnabled": true,
    "webFetchEnabled": true,
    "timeout": 300,
    "restrictToWorkspace": true,
    "useIsolatedVM": true
  }
}
```

---

## 🔒 Tool System & Safety Model

Autark categorizes tools into **Safe** and **Dangerous** operations to enforce fine-grained safety boundaries:

| Tool Name | Risk Level | Description |
| :--- | :--- | :--- |
| `read_file` | **Safe** | Read a single file contents up to 10k characters |
| `read_multiple` | **Safe** | Read up to 5 files concurrently (5k characters each) |
| `edit_file` | **Safe** | Exact search-and-replace edits inside target files |
| `search_files` | **Safe** | Pattern matching & file search utilizing glob queries |
| `terminal` | **Dangerous** | Runs shell commands in the workspace environment |
| `write_file` | **Dangerous** | Writes new files or overwrites existing structures |
| `create_files` | **Dangerous** | Batch creations of multiple files with reasoning inputs |

### ⛔ Gated Safety Approvals
Whenever the agent attempts to run a **Dangerous** tool (e.g., executing a command or saving a file), execution pauses:
1.  An `approval` SSE event is emitted to all connected clients with the tool name and arguments.
2.  On Telegram, the user sees an interactive block with **Yes / No** approval buttons.
3.  On the Web UI, the frontend receives the `approval` SSE event and renders a confirmation UI, then POSTs to `/api/approve` with `{ approved: true|false }`.
4.  **Auto-Reject Guard**: If the user sends a new text message while an approval request is pending, the current tool execution is immediately rejected to prevent race conditions or stale prompt loops.

### 🛡️ Subprocess Isolation Sandbox
To protect the system during untrusted commands, setting `useIsolatedTerminal: true` in the subagent's policy directs command calls to [autark/isolate/IsolateManager.ts](autark/isolate/IsolateManager.ts).
*   **Path Confinement**: Commands are executed within a confined subsystem workspace.
*   **Traversal Prevention**: Every directory change, source import, or output pipe is checked for path traversal indicators (`..`) to ensure the agent cannot read files or execute packages outside the configured workspace directory.

---

## 👥 Sub-Agent Ecosystem

Autark implements a powerful multi-agent collaboration architecture managed by [autark/agent/subagents/SubAgentManager.ts](autark/agent/subagents/SubAgentManager.ts). The master agent loop can delegate work to specialized sub-agents dynamically.

### Prebuilt Sub-Agent Templates

Autark defines 11 prebuilt agent templates out-of-the-box. Each template configures distinct system prompts, allowed tools, token quotas, and target temperatures:

| Template ID | Specialization Role | Tool Access policy | Primary Use Case |
| :--- | :--- | :--- | :--- |
| `coder` | Senior Software Engineer | `read`, `write`, `terminal`, `search_files`, `edit` | Implementing code, fixing bugs, and refactoring |
| `researcher` | Research Analyst | `search_web`, `web_fetch` | Documentation scrapings and feature discovery |
| `analyst` | Data Analyst | `read_file`, `search_files` | Analyzing database schema, log files, or statistics |
| `memory_consolidator`| Long-term Memory Curator | `read_file`, `write_file`, `search_files` | Summarizing chat history, distilling lessons |
| `orchestrator` | Executive Manager | `delegate_task` | Decomposing tasks and sequencing pipeline execution |
| `doc_writer` | Technical Writer | `read`, `write`, `search_files` | Creating API documentations, writing README files |
| `test_writer` | QA Engineer | `read`, `write`, `terminal`, `search_files` | Writing unit, integration, and interface tests |
| `security_auditor` | Security Engineer | `read_file`, `search_files` | Static vulnerability auditing and secret scanning |
| `refactor_agent` | Software Architect | `read`, `write`, `edit`, `terminal`, `search_files`| Migration, pattern extraction, codebase refactoring |
| `search_summarizer` | Content Aggregator | *(No tools — LLM only)* | Formatting search queries into clean bullet points |
| `compactor` | Context Compactor | *(No tools — LLM only)* | Summarizing long conversation history to fit context |

### 🛠️ Configurable Subagent Interface
```typescript
interface SubAgentToolPolicy {
  allowList?: string[];           // Explicit allowed tools (undefined = all)
  blockList?: string[];           // Forbidden tools
  dangerousAllowed?: boolean;     // Permit dangerous actions without prompt gates
  useIsolatedTerminal?: boolean;  // Enforce jail subprocess sandboxing
  maxCalls?: number;              // Total tools execution budget
}

interface ResourceLimits {
  maxTokensTotal?: number;        // Allowed prompt + completion tokens
  maxTimeMs?: number;             // Hard execution timeout (milliseconds)
  maxToolCalls?: number;          // Hard cap on tools invocation rounds
  maxRounds?: number;             // LLM turn-taking limits
}
```

### 🧠 Background Workers & Supervisor Guardrails
*   **Worker Thread Execution**: Spawning subagents with `background: true` executes the entire agent loop inside an isolated Node.js `worker_threads` context, leaving the main gateway thread completely non-blocking.
*   **Supervisor Circuit Breaker**: The Supervisor keeps track of consecutive execution failures. If a sub-agent fails more than `maxFailures` times consecutively, the circuit opens, auto-rejecting subsequent delegations to avoid runaway API bills until a cooldown timer resolves.

---

## 📡 Communication Channels

Autark channels connect external interfaces directly to the `AIAgent` callbacks, managing real-time tokens, user approvals, and message dispatch.

### 📱 Telegram Bot Channel
Bridges the agent to a conversation on Telegram via Grammy.
*   **Authentication Flow**: When a new user messages the bot, the gateway flags the session as unauthenticated and displays a verification button. On click, the server console prints a 6-digit OTP. Once entered in the chat, the owner ID is registered in the credentials configuration, locking out external users.
*   **Follow-Up Queuing**: If a user submits a prompt while the agent is executing another task, the channel places it in a local FIFO queue, processing it automatically once the current loop completes.

### 💻 Web UI Channel (Fastify + SSE)
The React-based frontend communicates with the Fastify server gateway via REST endpoints and a Server-Sent Events (SSE) stream for real-time updates.

---

## ⚡ Event Trigger System

The declarative trigger system, managed by [autark/triggers/EventTriggerService.ts](autark/triggers/EventTriggerService.ts), runs behind the scenes. It matches incoming events to spawn specialist agent execution loops without manual user intervention.

### Trigger Categories
1.  `pattern`: Runs when a user message matches a specified RegExp.
2.  `keyword`: Runs when all specified terms are found in a message.
3.  `cron`: Triggers a task on a periodic schedule.
4.  `event`: Fires on specific internal event hooks.
5.  `webhook`: Exposes external HTTP endpoints (`/api/triggers/:id`) to fire tasks.

### Programmatic Definition Example
```typescript
import { EventTriggerService } from "./autark/triggers/index.js";

const triggerService = new EventTriggerService(subAgentManager);

// Register a trigger to run a security auditor whenever SQL query changes are suggested
triggerService.register({
  name: "SQL Injection Auditor",
  type: "keyword",
  match: { 
    keywords: ["query", "database", "select"] 
  },
  action: {
    agentType: "security_auditor",
    taskTemplate: "Inspect the database query files for SQL risks: {{message}}",
    resultTarget: "originating",
    background: true
  }
});
```

---

## 🛠️ Development & Testing

Autark is fully written in TypeScript and provides modular development scripts:

```bash
# Start the CLI with hot-reloading (via tsx)
npm run dev

# Run CLI commands using tsx direct runner
npm run autark <command>

# Build TypeScript source code & bundle Web UI code
npm run build

# Compile TypeScript modules directly to dist/
npm run build:ts

# Watch & build frontend assets
npm run dev:webui

# Execute unit and integration tests (Vitest)
npm run test

# Perform strict TypeScript type checking
npm run typecheck
```

---

## 📄 License

This project is licensed under the MIT License. See the `LICENSE` file for more details.
