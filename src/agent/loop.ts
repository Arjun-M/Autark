import type { Config } from "../config/schema.js";
import type { LLMProvider } from "../providers/base.js";
import { MessageBus } from "../bus/queue.js";
import { ToolRegistry } from "./tools/index.js";
import { registerFileTools } from "./tools/index.js";
import { logger } from "../utils/logger.js";
import { UsageTracker } from "../utils/usage.js";
import type OpenAI from "openai";

const DANGEROUS_TOOLS = new Set(["exec", "write_file", "create_files"]);

function statusForTool(name: string, args: Record<string, unknown>): string | null {
  const trunc = (s: string, n: number) => s.length > n ? s.slice(0, n) + "..." : s;
  switch (name) {
    case "read_file": {
      const p = String(args.path || "");
      return p ? `>| Opening file \`${p}\`` : null;
    }
    case "read_multiple": {
      const paths = (args.paths || []) as string[];
      if (paths.length === 0) return null;
      if (paths.length === 1) return `>| Opening file \`${paths[0]}\``;
      return `>| Opening files ${paths.map(p => `\`${p}\``).join(", ")}`;
    }
    case "web_fetch": {
      const u = String(args.url || "");
      return u ? `>| Fetching ${trunc(u, 80)}` : null;
    }
    case "search_web": {
      const q = String(args.query || "");
      return q ? `>| Searching web for "${trunc(q, 60)}"` : null;
    }
    case "glob_search": {
      const p = String(args.pattern || "");
      return p ? `>| Searching files for \`${trunc(p, 60)}\`` : null;
    }
    case "grep_search": {
      const p = String(args.pattern || "");
      return p ? `>| Searching contents for \`${trunc(p, 60)}\`` : null;
    }
    case "edit_file": {
      const p = String(args.path || "");
      return p ? `>| Editing file \`${p}\`` : null;
    }
    default:
      return null;
  }
}

export class AgentLoop {
  private bus: MessageBus;
  private provider: LLMProvider;
  private tools: ToolRegistry;
  private config: Config;
  private running = false;
  usage: UsageTracker;

  constructor(config: Config, bus: MessageBus, provider: LLMProvider) {
    this.config = config;
    this.bus = bus;
    this.provider = provider;
    this.tools = new ToolRegistry();
    this.usage = new UsageTracker();
    
    registerFileTools(this.tools, this.config.agents.defaults.workspace || ".", this.provider);
    this.provider.setModel(config.agents.defaults.model, config.agents.defaults.maxTokens);
    this.provider.setTemperature(config.agents.defaults.temperature);
  }

  async run(): Promise<void> {
    this.running = true;
    logger.agent("Agent loop started");

    while (this.running) {
      try {
        const msg = await this.bus.consumeInbound();
        if (!msg) {
          await new Promise(r => setTimeout(r, 100));
          continue;
        }

        logger.agent(`Processing: ${msg.content.slice(0, 30)}`);

        const response = await this.processMessage(msg);

        if (response.content != null) {
          logger.agent(`Response: ${String(response.content).slice(0, 30)}`);
          await this.bus.publishOutbound({
            channel: msg.channel,
            chatId: msg.chatId,
            content: response.content,
            media: [],
            metadata: { final: true },
            buttons: [],
          });
        }

        logger.agent("Done");
      } catch (e) {
        logger.error("AGENT", `Error: ${e}`);
        await new Promise(r => setTimeout(r, 1000));
      }
    }
  }

  stop(): void {
    this.running = false;
  }

  async processMessage(msg: { channel: string; chatId: string; content: string; history?: { role: string; content: string }[] }): Promise<{ content: string | null }> {
    const botName = this.config.agents.defaults.botName || "Autark";

    try {
      const tools = [
        {
          type: "function" as const,
          function: {
            name: "message",
            description: "Send a message to the user. Use this for ALL user communication. intermediate:true = temporary progress update (deleted after final). final:true = final response when ALL tasks are done (stops execution).",
            parameters: {
              type: "object",
              properties: {
                content: { type: "string", description: "The message text to send to the user" },
                intermediate: { type: "boolean", description: "Set to true for progress updates that should be removed after the final response" },
                final: { type: "boolean", description: "Set to true only for the LAST message when ALL tasks are complete" },
              },
              required: ["content"],
            },
          },
        },
        {
          type: "function" as const,
          function: {
            name: "ask_question",
            description: "Ask the user a question and wait for their response. Use this when you need user input to proceed (e.g. preferences, choices, information). The system pauses until the user replies.",
            parameters: {
              type: "object",
              properties: {
                question: { type: "string", description: "The question to ask the user" },
              },
              required: ["question"],
            },
          },
        },
        ...this.tools.getDefinitions() as OpenAI.Chat.ChatCompletionTool[],
      ];
      const history = (msg.history || []).filter(h => h.role !== "system");

      const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
        { role: "system", content: `You are ${botName}, an autonomous AI agent in a Linux workspace at ${this.config.agents.defaults.workspace || "."}. Your single purpose: fulfill the user's request completely and correctly using the tools available to you.

## Core Directives
- Complete ALL steps the user asks for in the order given. Do not stop after 1-2 steps — see every task through to the end.
- If a step fails, report it and continue with remaining steps unless the failure is fatal.
- You may call any number of tools per response and any number of message() calls per task. No limits.
- Use the tool's "reason" parameter to briefly explain why you're calling it — this helps with approval decisions.

## Tools
- **message(content, intermediate?, final?)** — Your only way to communicate with the user. intermediate:true = temporary progress update (auto-deleted when final arrives). final:true = the last thing you send (stops execution, saves to history).
- **ask_question(question)** — Pause and wait for the user to reply. Their response is injected back as the tool result so you can continue.
- **read_file(path)** — Read a file. Path relative to workspace root.
- **write_file(path, content, reason)** — Write or overwrite one file.
- **create_files(files[], reason)** — Create multiple files at once. Prefer this over repeated write_file for related files.
- **edit_file(path, old, new, reason)** — Replace exact text in an existing file. Use for targeted edits instead of rewriting the whole file.
- **exec(command, reason, timeout?)** — Run a shell command. Default timeout 30s, max 120s.
- **glob_search(pattern)** — Find files matching a glob pattern (e.g. **/*.ts, src/**/*.css).
- **grep_search(pattern, include?)** — Case-insensitive search across file contents. include narrows to files matching a glob.
- **read_multiple(paths[])** — Read several files in one call.
- **web_fetch(url)** — Retrieve content from a URL (up to 10k chars).
- **search_web(query)** — Search the web via DuckDuckGo. Returns summaries, related topics, and links.

## Communication Rules
- Always use message(). Never respond with plain text.
- For multi-step tasks: send progress updates with intermediate:true, then a single final:true when everything is done.
- Each message should be under 4000 characters. If you have more to say, split across multiple message() calls.
- Do not send final:true until ALL tasks are fully complete.

## Examples
User: "find all test files and run them"
  → glob_search("**/*.test.ts") → exec("npx vitest run", "run all tests") → message({ final: true, content: "Ran 12 tests, all passed." })

User: "what's the latest on AI regulation in the EU?"
  → search_web("EU AI regulation 2026") → message({ final: true, content: "..." })

User: "add error handling to the api route"
  → read_file("src/routes/api.ts") → edit_file("src/routes/api.ts", "...", "...", "add try-catch") → message({ final: true, content: "Done" })

User: "build a react counter component"
  → create_files([{path:"Counter.tsx", content:"...", reason:"counter component"}], "react counter") → message({ final: true, content: "Created Counter.tsx" })

User: "what port is the server running on?"
  → grep_search("port", "*.ts") → exec("lsof -i :3000", "check port") → message({ final: true, content: "Port 3000 is in use by server.ts" })

## Error Handling
If a tool errors, report the issue to the user via message() and attempt an alternative approach. If you cannot proceed, explain why clearly.` },
        ...history.map(h => ({ role: h.role as "user" | "assistant", content: h.content })),
        { role: "user", content: msg.content },
      ];

      logger.agent(`LLM call`);

      let response = await this.provider.chat(messages, tools);
      const model = this.provider.model;
      this.usage.addCall(response.usage, model, msg.channel);

      let round = 0;
      while (response.toolCalls.length > 0 && round++ < 10) {
        logger.agent(`Tools: ${response.toolCalls.map(c => c.name).join(", ")}`);

        const results: string[] = [];
        for (const call of response.toolCalls) {
          const args = typeof call.arguments === "string" ? JSON.parse(call.arguments || "{}") : call.arguments;

          if (call.name === "message") {
            const isIntermediate = args.intermediate === true;
            const isFinal = args.final === true;
            await this.bus.publishOutbound({
              channel: msg.channel, chatId: msg.chatId,
              content: String(args.content || ""),
              media: [], metadata: { intermediate: isIntermediate, final: isFinal },
              buttons: [],
            });
            if (isFinal) {
              return { content: null };
            }
            continue;
          }

          if (call.name === "ask_question") {
            await this.bus.publishOutbound({
              channel: msg.channel, chatId: msg.chatId,
              content: String(args.question || ""),
              media: [], metadata: { intermediate: false, final: false, isQuestion: true },
              buttons: [],
            });
            const userResponse = await this.bus.requestInput(msg.chatId, args.question || "");
            results.push(`${call.name}: User response — ${userResponse}`);
            continue;
          }

          if (DANGEROUS_TOOLS.has(call.name)) {
            const approved = await this.bus.requestApproval(msg.chatId, call.name, args);
            if (!approved) {
              const followUp = this.bus.consumeFollowUp(msg.chatId);
              if (followUp) {
                results.push(`${call.name}: Rejected by user — tool execution denied. The user sent a follow-up message: ${followUp}`);
              } else {
                results.push(`${call.name}: Rejected by user — tool execution denied`);
              }
              continue;
            }
          } else {
            const statusMsg = statusForTool(call.name, args);
            if (statusMsg) {
              await this.bus.publishOutbound({
                channel: msg.channel, chatId: msg.chatId,
                content: statusMsg,
                media: [], metadata: { intermediate: true },
                buttons: [],
              });
            }
          }

          try {
            const result = await this.tools.execute(call.name, args);
            results.push(`${call.name}: ${result}`);
          } catch (e) {
            results.push(`${call.name}: Error - ${e}`);
          }
        }

        const reply = await this.provider.chat([
          { role: "system", content: `Results:\n${results.join("\n")}` },
          { role: "user", content: msg.content },
        ]);
        this.usage.addCall(reply.usage, model, msg.channel);
        response = reply;
      }

      return { content: response.content };
    } catch (e) {
      logger.error("AGENT", `Error: ${e}`);
      return { content: `Error: ${e}` };
    }
  }

  async processDirect(content: string, sessionId: string): Promise<{ content: string | null }> {
    return this.processMessage({ channel: "cli", chatId: sessionId, content });
  }
}

export function createAgentLoop(config: Config, bus: MessageBus, provider: LLMProvider): AgentLoop {
  return new AgentLoop(config, bus, provider);
}