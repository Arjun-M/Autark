![Autark Banner](images/Autark%20Banner.png)

# Autark — Autonomous Unified Task Agent Runtime Kernel

**Autark** is a TypeScript autonomous agent runtime that connects AI language models to your workspace via Telegram, web UI, or CLI. It executes multi-step tasks using a flexible tool system, supports multiple LLM providers, and features session management, cron scheduling, skill loading, and interactive approval flows.

⚠️ Under Development ! Feel free to Contribute to the Project.

## Features

- **Multi-Provider LLM Support** — OpenAI, OpenRouter, Cloudflare AI, Gemini, Sarvam AI, Ollama
- **Telegram Bot** — Full chat interface with inline keyboard approvals, typing indicators, message queuing, and session history
- **Agent Loop** — Autonomous multi-round tool execution with intermediate progress updates and follow-up message handling
- **Tool System** — File operations, shell execution, web search/fetch, codebase search (glob, grep), and batch file creation — all with risk-based approval gates
- **Authentication** — OTP-based owner verification via Telegram with persistent secrets
- **Sub-Agent Pipeline** — Search results are routed through a summarizer sub-agent that returns clean, topic-organized bullet points instead of raw API dumps
- **Session History** — Persistent conversation history with message ID tracking for Telegram
- **Token Usage Tracking** — Per-call usage logged and queryable via `/usage` command
- **Cron Scheduler** — Schedule periodic tasks
- **Skill System** — Load modular agent skills at runtime
- **Workspace Isolation** — All file operations scoped to a configured workspace directory

## Architecture

```
src/
├── agent/           — Agent loop, tool registry, sub-agents
│   ├── loop.ts      — Main agent execution loop with multi-round tool calling
│   ├── tools/       — Tool definitions (file, exec, search, web)
│   └── subagents/   — Specialized sub-agents (search summarizer)
├── bus/             — Message bus (inbound/outbound queues, approval flow)
├── channels/        — Communication channels
│   ├── telegram/    — Telegram bot (Grammy), markdown-to-HTML converter, text templates
│   ├── webui/       — Web interface
│   └── cli.ts       — Command-line interface
├── config/          — Zod-validated configuration schema
├── cron/            — Scheduled task runner
├── providers/       — LLM provider wrappers (OpenAI, OpenRouter, Gemini, etc.)
├── session/         — Session manager
├── skills/          — Modular agent skills
└── utils/           — Helpers, logger, usage tracker
```

## Quick Start

### Prerequisites

- Node.js 18+
- An LLM API key (OpenAI recommended)

### Setup

```bash
# Clone and install
git clone <repo> && cd autark-core
npm install

# Configure environment
cp .env.example .env
# Edit .env with your API key and Telegram token

# Start
npm run dev
```

### Docker

```bash
docker compose up
```

## Configuration

Autark uses a two-layer config: environment variables for secrets and a config file for runtime settings.

### Environment Variables

| Variable | Description | Required |
|---|---|---|
| `OPENAI_API_KEY` | OpenAI API key | Yes (unless using another provider) |
| `AI_PROVIDER` | Provider name (`openai`, `openrouter`, `gemini`, `cloudflare`, `sarvamai`, `ollama`) | No |
| `AI_MODEL` | Model override | No |
| `TELEGRAM_TOKEN` | Telegram bot token | For Telegram channel |
| `PORT` | Web UI port (default: 3000) | No |

### Config File

Generated at `.autark/config.json` on first run:

```json
{
  "agents": {
    "defaults": {
      "model": "gpt-4o",
      "maxTokens": 4096,
      "temperature": 0.7,
      "workspace": "/path/to/workspace",
      "botName": "Autark"
    }
  },
  "channels": {
    "telegram": {
      "enabled": true,
      "token": "your-bot-token"
    }
  }
}
```

## Telegram Bot

### Commands

| Command | Owner | Anyone | Description |
|---|---|---|---|
| `/start` | ✅ | ✅ | Random welcome message with `{name}`, `{day}`, `{time}` variables / Info page |
| `/help` | ✅ | ✅ | Command reference |
| `/clear` | ✅ | ❌ | Reset conversation history |
| `/usage` | ✅ | ❌ | Token usage statistics |
| `/version` | ✅ | ✅ | Version info |

### Authentication

On first message, the bot prompts for OTP authentication. An OTP is printed to the server logs; enter it in chat to claim ownership. Once authenticated, the owner's chat ID is persisted in `.autark/secrets.json` and auth is skipped on restart.

### Approval Flow

Dangerous tools (`exec`, `write_file`, `create_files`) require inline keyboard approval. While an approval is pending, sending a new message cancels the approval and queues the message as a follow-up.

### Message Queue

If the AI is processing a task and you send a new message, it's queued and automatically injected as a follow-up once the current task completes.

## Tools

| Tool | Dangerous | Description |
|---|---|---|
| `read_file` | No | Read file contents |
| `write_file` | **Yes** | Write or overwrite a file |
| `create_files` | **Yes** | Batch-create multiple files |
| `edit_file` | No | Search-and-replace in a file |
| `exec` | **Yes** | Execute shell commands |
| `web_fetch` | No | Fetch a URL |
| `search_web` | No | DuckDuckGo search (auto-summarized) |
| `glob_search` | No | Find files by glob pattern |
| `grep_search` | No | Search file contents by regex |
| `read_multiple` | No | Read multiple files at once |
| `message` | — | Send messages to the user (intermediate or final) |
| `ask_question` | — | Pause and wait for user input |

## Sub-Agents

Search results from `search_web` are passed through a dedicated summarizer sub-agent with its own system prompt. The sub-agent organizes results by subtopic, formats them as informative bullet points with source URLs, and omits irrelevant content — so the main agent receives clean, structured data instead of raw API output.

## Development

```bash
npm run dev      # Start with hot reload
npm run build    # Compile TypeScript
npm start        # Run compiled output
```

## License
NO MIT only IIT
