import fs from "fs";
import path from "path";
import type { Config } from "../config.js";
import type { BaseProvider } from "../providers/base.js";
import { ToolRegistry } from "./tools/index.js";
import { registerFileTools } from "./tools/index.js";
import { SubAgentManager } from "./subagents/index.js";
import { createSkillRegistry, getSkillsDir, SkillRegistry } from "../skills/index.js";
import { logger } from "../utils/logger.js";
import { UsageTracker } from "../utils/usage.js";
import { getAutarkDir, getProjectRoot, getWorkspacePath, estimateTokens } from "../utils/helpers.js";
import type OpenAI from "openai";
import { PromptBuilder } from "./prompt/builder.js";
import { defaultSections } from "./prompt/sections.js";
import { SessionManager } from "../session/manager.js";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ProcessMessageCallbacks {
  /** Raw token from LLM — fires for every delta regardless of tool usage. */
  onDelta?: (token: string) => void | Promise<void>;

  /**
   * Called only when the LLM invokes the `message()` tool.
   * Only fires when `useMessageTool: true`.
   * `content` is a JSON-serialised parts array:
   *   Array<{ type: "text" | "thinking", value: string | Record<string, unknown> }>
   * Channels that need plain text can JSON.parse and extract `type === "text"` entries.
   */
  onMessage?: (msg: {
    content: string;
    type: "intermediate" | "final";
    metadata?: Record<string, unknown>;
  }) => void | Promise<void>;

  /** Approval gate for dangerous tools. Return true = proceed, false = deny. */
  onApproval?: (req: {
    toolName: string;
    args: Record<string, unknown>;
  }) => Promise<boolean>;

  /** LLM called ask_question(). Return the user's answer string. */
  onQuestion?: (question: string) => Promise<string>;

  /** Thinking / reasoning steps (internal bookkeeping events). */
  onThinkingStep?: (step: {
    step: string;
    timestamp: number;
    details?: Record<string, unknown>;
  }) => void;

  /** Tool execution lifecycle events. */
  onToolStatus?: (status: {
    toolName: string;
    status: "started" | "completed" | "failed";
    args?: Record<string, unknown>;
    error?: string;
  }) => void;

  /** Called when the agent sets the conversation name via chat_name tool. */
  onSessionName?: (name: string) => void;
}

export interface ProcessMessageInput {
  content: string;
  channel: string;
  chatId: string;
  sessionId?: string;
  history?: { role: string; content: string }[];
  callbacks?: ProcessMessageCallbacks;
  /**
   * true  → include message() tool in the LLM's tool list (Telegram, CLI).
   * false → omit message() tool; LLM streams plain text via onDelta (Web UI).
   */
  useMessageTool?: boolean;
  /** Optional system-prompt override / channel-specific directives. */
  systemPrompt?: string;
  /** If true, the chat_name tool is available to name this conversation. */
  firstMessage?: boolean;
}

export interface ProcessMessageOutput {
  /** Final text content. Null if the agent returned via message(final:true). */
  content: string | null;
  /** Full conversation messages including assistant + tool messages. */
  history: OpenAI.Chat.ChatCompletionMessageParam[];
  /** Total tool calls executed across all rounds. */
  toolCalls: number;
  /** Aggregated token usage. */
  usage: { promptTokens: number; completionTokens: number };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Convert a parts array or plain string to a flat text string.
 * Mirrors the same utility in loop.ts — kept here to avoid circular imports.
 */
export function convertContentToText(
  content: string | Array<any> | undefined | null
): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p: any) => {
        if (p.type === "text") return p.value || "";
        if (p.type === "tool" || p.type === "action") return p.content || p.value?.content || "";
        return "";
      })
      .join("");
  }
  return "";
}

function getSessionKey(channel: string, chatId: string): string {
  if (channel === "webui") {
    return chatId.includes(":") ? chatId.split(":")[1] : chatId;
  }
  if (channel === "telegram") {
    return `t-${chatId}`;
  }
  return chatId;
}

const DANGEROUS_TOOLS = new Set(["terminal", "write_file", "create_files"]);

interface ToolStatusObj {
  tagName: string;
  attrs: Record<string, string>;
  content: string;
}

function statusForTool(name: string, args: Record<string, unknown>): ToolStatusObj | null {
  const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "..." : s);
  switch (name) {
    case "read_file":
    case "view_file": {
      const p = String(args.path || args.AbsolutePath || "");
      return p ? { tagName: "file_read", attrs: { path: p }, content: `Reading file \`${p}\`...` } : null;
    }
    case "read_multiple": {
      const paths = (args.paths || []) as string[];
      if (paths.length === 0) return null;
      if (paths.length === 1)
        return { tagName: "file_read", attrs: { path: paths[0] }, content: `Reading file \`${paths[0]}\`...` };
      return {
        tagName: "file_read",
        attrs: { path: paths[0] },
        content: `Reading files ${paths.map((p) => `\`${p}\``).join(", ")}...`,
      };
    }
    case "search_web": {
      const q = String(args.query || "");
      return q ? { tagName: "search", attrs: { query: q }, content: `Searching the web for "${trunc(q, 60)}"...` } : null;
    }
    case "search_files":
    case "grep_search": {
      const p = String(args.pattern || args.Query || "");
      return p ? { tagName: "search", attrs: { query: p }, content: `Searching files for \`${trunc(p, 60)}\`...` } : null;
    }
    case "edit_file":
    case "replace_file_content":
    case "write_to_file":
    case "multi_replace_file_content": {
      const p = String(args.path || args.TargetFile || "");
      return p ? { tagName: "file_edit", attrs: { path: p }, content: `Editing file \`${p}\`...` } : null;
    }
    case "run_command":
    case "terminal": {
      const cmd = String(args.CommandLine || args.command || "");
      return cmd ? { tagName: "execute", attrs: { command: cmd }, content: `Executing command \`${trunc(cmd, 60)}\`...` } : null;
    }
    case "delegate_task": {
      const t = String(args.agent_type || args.TypeName || "");
      const task = String(args.task || args.Prompt || "").slice(0, 50);
      return t ? { tagName: "subagent", attrs: { type: t }, content: `Delegating to **${t}** agent: ${task}...` } : null;
    }
    default:
      return null;
  }
}

// ─── AIAgent ─────────────────────────────────────────────────────────────────

export class AIAgent {
  private provider: BaseProvider;
  private tools: ToolRegistry;
  private subAgentManager: SubAgentManager;
  private config: Config;
  private skillRegistry: SkillRegistry;
  private sessionManager: SessionManager;
  private autarkDir: string;

  usage: UsageTracker;
  activeTasks = 0;

  // Edge case 5.1 / 5.2: store per-call context so subagent events can route back
  private currentChatContext: { chatId: string; channel: string } | null = null;
  private currentCallbacks: ProcessMessageCallbacks | undefined = undefined;

  // Edge case 5.3: autonomous subagent results need a stored callback keyed by chatId
  private autonomousCallbacks = new Map<string, ProcessMessageCallbacks>();

  constructor(opts: { provider: BaseProvider; config: Config }) {
    const { provider, config } = opts;
    this.config = config;
    this.provider = provider;
    this.tools = new ToolRegistry();
    this.usage = new UsageTracker();
    this.autarkDir = getAutarkDir();
    this.sessionManager = new SessionManager();
    this.skillRegistry = createSkillRegistry(this.config.agents.defaults.disabledSkills);

    this.subAgentManager = new SubAgentManager(this.provider, this.tools, {
      maxConcurrentAgents: 5,
      maxWorkerThreads: 3,
      skillRegistry: this.skillRegistry,
      verbose: process.env.DEBUG === "1",
    });

    registerFileTools(
      this.tools,
      getWorkspacePath(this.config.agents.defaults.workspace),
      this.subAgentManager,
      this.config.tools.useIsolatedVM,
      this.config.tools.restrictToWorkspace,
      this.config.tools.terminalEnabled,
    );
    this.tools.register(this.subAgentManager.getDelegateTaskTool(() => this.currentChatContext));

    // ── skill_manage tool ────────────────────────────────────────────────────
    const skillsDir = getSkillsDir();
    this.tools.register({
      name: "skill_manage",
      description:
        "Manage skills. Actions: view (load full instructions), list (all skills), create, edit, delete.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["view", "list", "create", "edit", "delete"],
            description: "What to do with the skill",
          },
          name: { type: "string", description: "Skill name (required for view, create, edit, delete)" },
          description: { type: "string", description: "New description (required for create, optional for edit)" },
          instructions: { type: "string", description: "Full markdown instructions (required for create, optional for edit)" },
        },
        required: ["action"],
      },
      execute: async (args) => {
        const parsed = typeof args === "string" ? JSON.parse(args) : args;
        const action = (parsed as Record<string, unknown>).action as string;
        const name = (parsed as Record<string, unknown>).name as string | undefined;
        const description = (parsed as Record<string, unknown>).description as string | undefined;
        const instructions = (parsed as Record<string, unknown>).instructions as string | undefined;

        switch (action) {
          case "list": {
            const all = this.skillRegistry.all;
            if (all.length === 0) return "No skills installed.";
            return all.map((s) => `- ${s.name}: ${s.description}`).join("\n");
          }
          case "view": {
            if (!name) return "Error: name is required for view";
            const skill = this.skillRegistry.get(name);
            if (!skill)
              return `Error: Skill "${name}" not found. Available: ${this.skillRegistry.names.join(", ")}`;
            return `### ${skill.name}\n${skill.description}\n\n${skill.instructions}`;
          }
          case "create": {
            if (!name || !description || !instructions)
              return "Error: name, description, and instructions are required for create";
            if (!/^[a-zA-Z0-9_-]+$/.test(name))
              return "Error: name must only contain letters, numbers, hyphens, and underscores";
            if (this.skillRegistry.get(name)) return `Error: Skill "${name}" already exists.`;
            const skillDir = path.join(skillsDir, name);
            const skillFile = path.join(skillDir, "SKILL.md");
            if (fs.existsSync(skillFile)) return `Error: Skill file already exists at ${skillFile}`;
            fs.mkdirSync(skillDir, { recursive: true });
            const content = `---\nname: ${name}\ndescription: ${description}\n---\n\n${instructions}`;
            fs.writeFileSync(skillFile, content, "utf-8");
            this.skillRegistry.register({ name, description, instructions });
            return `Skill "${name}" created and loaded.`;
          }
          case "edit": {
            if (!name) return "Error: name is required for edit";
            const existing = this.skillRegistry.get(name);
            if (!existing) return `Error: Skill "${name}" not found.`;
            const skillFile = path.join(skillsDir, name, "SKILL.md");
            if (!fs.existsSync(skillFile)) return `Error: Skill file not found at ${skillFile}`;
            const newDesc = description ?? existing.description;
            const newInstr = instructions ?? existing.instructions;
            const content = `---\nname: ${name}\ndescription: ${newDesc}\n---\n\n${newInstr}`;
            fs.writeFileSync(skillFile, content, "utf-8");
            this.skillRegistry.register({ name, description: newDesc, instructions: newInstr });
            return `Skill "${name}" updated.`;
          }
          case "delete": {
            if (!name) return "Error: name is required for delete";
            if (!this.skillRegistry.get(name)) return `Error: Skill "${name}" not found.`;
            this.skillRegistry.remove(name);
            const skillDir = path.join(skillsDir, name);
            if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });
            return `Skill "${name}" deleted.`;
          }
          default:
            return `Error: Unknown action "${action}". Use: view, list, create, edit, delete`;
        }
      },
    });

    // ── chat_name tool (registered for execution only, hidden from normal channel listing) ──
    this.tools.register({
      name: "chat_name",
      description:
        "Set a concise, descriptive title for this conversation. Call this ONLY on the very first turn — never rename an existing conversation.",
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: "Short descriptive title (2-6 words) capturing the user's intent.",
          },
        },
        required: ["name"],
      },
      channels: ["__init__"],
      execute: async (args) => {
        const parsed = typeof args === "string" ? JSON.parse(args) : args;
        const n = (parsed as Record<string, unknown>).name as string;
        if (!n) return "Error: name is required";
        this.currentCallbacks?.onSessionName?.(n);
        return `Conversation title set to: "${n}"`;
      },
    });

    this.provider.setModel(config.agents.defaults.model, config.agents.defaults.maxTokens);
    this.provider.setTemperature(config.agents.defaults.temperature);

    // ── Wire subagent events → callbacks ─────────────────────────────────────
    const getChatContext = (ev: any): { chatId: string; channel: string } | null => {
      if (ev._chatId && ev._channel) return { chatId: ev._chatId, channel: ev._channel };
      if (this.currentChatContext) return this.currentChatContext;
      return null;
    };

    /**
     * Route subagent progress to the active callbacks.
     * Edge case 5.1: we use this.currentCallbacks (stored at processMessage start).
     */
    const publishProgress = (ev: any, text: string) => {
      const ctx = getChatContext(ev);
      if (!ctx) return;

      // Try to find callbacks from the active call or the autonomous map (edge 5.3)
      const cbs = this.autonomousCallbacks.get(ctx.chatId) ?? this.currentCallbacks;
      if (!cbs) return;

      void cbs.onMessage?.({ content: JSON.stringify([{ type: "text", value: text }]), type: "intermediate" });
    };

    this.subAgentManager.on("agent:spawned", (ev) => {
      logger.agent(`[SubAgent] Spawned: ${ev.data?.config?.name ?? ev.agentId}`);
    });

    this.subAgentManager.on("task:started", (ev) => {
      logger.agent(`[SubAgent] Task started on ${ev.agentId}`);
      const input = ev.data?.task?.input || "";
      publishProgress(ev, `🔍 **[SubAgent]** Starting task: *${input.slice(0, 120)}${input.length > 120 ? "..." : ""}*`);
    });

    this.subAgentManager.on("task:completed", (ev: any) => {
      logger.agent(`[SubAgent] Task completed on ${ev.agentId}`);
      const result = ev.data?.result;
      if (!result) return;

      // Edge case 5.3: autonomous subagent — route through stored callbacks map
      if (ev._autonomousChatId) {
        const chatId = ev._autonomousChatId as string;
        const cbs = this.autonomousCallbacks.get(chatId);
        const finalText = `**[SubAgent: ${result.agentName}]** Task complete.\n\n${result.output}`;
        void cbs?.onMessage?.({
          content: JSON.stringify([{ type: "text", value: finalText }]),
          type: "final",
        });
      } else {
        publishProgress(ev, `🎯 **[SubAgent: ${result.agentName}]** Task completed:\n\n${result.output}`);
      }
    });

    this.subAgentManager.on("task:failed", (ev: any) => {
      logger.error("SubAgent", `Task failed on ${ev.agentId}: ${ev.data?.result?.error}`);
      const errorMsg = ev.data?.result?.error || "unknown error";
      publishProgress(ev, `❌ **[SubAgent]** Task failed: ${errorMsg}`);
    });

    this.subAgentManager.on("tool:call", (ev: any) => {
      logger.agent(`[SubAgent] Tool call: ${ev.data?.tool} on ${ev.agentId}`);
      publishProgress(ev, `⚙️ **[SubAgent]** Calling tool \`${ev.data?.tool}\`...`);
    });

    this.subAgentManager.on("tool:result", (ev: any) => {
      logger.agent(`[SubAgent] Tool result: ${ev.data?.tool} success=${ev.data?.success} on ${ev.agentId}`);
      const successStr = ev.data?.success ? "successfully" : "with error";
      publishProgress(ev, `✅ **[SubAgent]** Tool \`${ev.data?.tool}\` completed ${successStr}.`);
    });
  }

  reloadToolsConfig(): void {
    this.tools.clear();
    registerFileTools(
      this.tools,
      getWorkspacePath(this.config.agents.defaults.workspace),
      this.subAgentManager,
      this.config.tools.useIsolatedVM,
      this.config.tools.restrictToWorkspace,
      this.config.tools.terminalEnabled,
    );
    this.tools.register(this.subAgentManager.getDelegateTaskTool(() => this.currentChatContext));
  }

  // ─── Core: processMessage ─────────────────────────────────────────────────

  async processMessage(input: ProcessMessageInput): Promise<ProcessMessageOutput> {
    this.activeTasks++;
    const { channel, chatId, content, callbacks, useMessageTool = false, systemPrompt } = input;
    const botName = this.config.agents.defaults.botName || "Autark";
    const cbs = callbacks ?? {};

    // Edge case 5.2: set chat context so subagent events can find the right channel
    this.currentChatContext = { chatId, channel };
    // Edge case 5.1: store callbacks instance-wide for subagent event handlers
    this.currentCallbacks = cbs;
    // Edge case 5.3: register callbacks under chatId for autonomous subagent routing
    if (Object.keys(cbs).length > 0) {
      this.autonomousCallbacks.set(chatId, cbs);
    }

    let totalToolCalls = 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;

    const thinkingSteps: Array<{ step: string; timestamp: number; details?: Record<string, unknown> }> = [];
    let pendingThinkingTags: Array<{ type: "thinking"; value: Record<string, unknown> }> = [];

    const addThinkingStep = (step: string, details?: Record<string, unknown>) => {
      const item = { step, timestamp: Date.now(), details };
      thinkingSteps.push(item);
      pendingThinkingTags.push({ type: "thinking", value: item as Record<string, unknown> });
      cbs.onThinkingStep?.(item);
    };

    addThinkingStep("user_message_received", { content });
    let messages: OpenAI.Chat.ChatCompletionMessageParam[] = [];

    try {
      // ── Build tool definitions ──────────────────────────────────────────────
      const messageToolDef: OpenAI.Chat.ChatCompletionTool = {
        type: "function",
        function: {
          name: "message",
          description:
            "Send a message to the user. Use this for ALL user communication. intermediate:true = temporary progress update (deleted after final). final:true = final response when ALL tasks are done (stops execution).",
          parameters: {
            type: "object",
            properties: {
              content: { type: "string", description: "The message text to send to the user" },
              intermediate: {
                type: "boolean",
                description: "Set to true for progress updates that should be removed after the final response",
              },
              final: {
                type: "boolean",
                description: "Set to true only for the LAST message when ALL tasks are complete",
              },
            },
            required: ["content"],
          },
        },
      };

      const askQuestionToolDef: OpenAI.Chat.ChatCompletionTool = {
        type: "function",
        function: {
          name: "ask_question",
          description:
            "Ask the user a question and wait for their response. Use this when you need user input to proceed (e.g. preferences, choices, information). The system pauses until the user replies.",
          parameters: {
            type: "object",
            properties: {
              question: { type: "string", description: "The question to ask the user" },
            },
            required: ["question"],
          },
        },
      };

      const toolDefinitions: OpenAI.Chat.ChatCompletionTool[] = [
        ...(useMessageTool ? [messageToolDef] : []),
        askQuestionToolDef,
        ...(this.tools.getDefinitionsForChannel(channel) as OpenAI.Chat.ChatCompletionTool[]),
        ...(input.firstMessage ? [{
          type: "function" as const,
          function: {
            name: "chat_name",
            description:
              "Set a concise, descriptive title for this conversation (2-6 words capturing the user's intent). Call this ONLY on the very first turn.",
            parameters: {
              type: "object",
              properties: {
                name: {
                  type: "string",
                  description: "Short descriptive title (2-6 words).",
                },
              },
              required: ["name"],
            },
          },
        }] : []),
      ];

      // ── Build system prompt ─────────────────────────────────────────────────
      const history = (input.history || []).filter((h) => h.role !== "system");

      const builder = new PromptBuilder();
      for (const section of defaultSections) {
        builder.add(section.name, section.fn);
      }

      const ctx: import("./prompt/builder.js").PromptContext = {
        botName,
        workspace: getWorkspacePath(this.config.agents.defaults.workspace),
        tools: this.tools,
        channel,
        extra: { chatId, useMessageTool },
      };

      let systemContent = builder.build(ctx);

      // Inject channel-specific directives if provided
      if (systemPrompt) {
        systemContent = `${systemContent}\n\n${systemPrompt}`;
      }

      // On first message, instruct the agent to name the conversation
      if (input.firstMessage) {
        systemContent = `${systemContent}\n\nThis is the first message in a new conversation. As your very first action, call \`chat_name\` to set a short descriptive title (2-6 words). Only after naming the conversation should you proceed with the user's request.`;
      }

      // Inject skills
      const skills = this.skillRegistry.all;
      const finalSystem =
        skills.length > 0
          ? `${systemContent}\n\n## Skill Usage\nYou have specialized skills stored as markdown files. When a user's request falls under a skill's domain, call \`skill_manage({ action: "view", name: "<name>" })\` to load full instructions, then follow them precisely. Do not announce skills — use them silently. Use \`skill_manage\` to list, create, edit, or delete skills as needed.\n\nAvailable skills:\n${skills.map((s) => `  - ${s.name}: ${s.description}`).join("\n")}`
          : systemContent;

      // ── Inject stored compaction context ───────────────────────────────────
      const sessionKey = getSessionKey(channel, chatId);
      const session = this.sessionManager.getOrCreate(sessionKey);
      const compact = session.metadata.compact as { messages: number; content: string } | undefined;
      let compactedContext: OpenAI.Chat.ChatCompletionMessageParam[] = [];
      let activeHistory = session.messages;
      if (compact && typeof compact.messages === "number" && compact.messages > 0) {
        compactedContext = [
          { role: "user", content: `[Compacted from earlier session:]\n\n${compact.content}` },
        ];
        activeHistory = session.messages.slice(compact.messages);
      }

      // Deduplicate: if last history message is the same as current input, remove it
      if (activeHistory.length > 0) {
        const lastMsg = activeHistory[activeHistory.length - 1];
        if (lastMsg.role === "user" && convertContentToText(lastMsg.content) === content) {
          activeHistory = activeHistory.slice(0, -1);
        }
      }

      // ── Full conversation messages array ───────────────────────────────────
      messages = [
        { role: "system", content: finalSystem },
        ...compactedContext,
        ...activeHistory.map((h) => ({
          role: h.role as "user" | "assistant",
          content: convertContentToText(h.content),
        })),
        { role: "user", content },
      ];

      logger.agent("LLM call");
      addThinkingStep("llm_call_initiated", { model: this.provider.model, messageCount: messages.length });

      // ── First LLM call ─────────────────────────────────────────────────────
      let response = await this.provider.chatStream(messages, toolDefinitions, (delta) => {
        void cbs.onDelta?.(delta);
      });

      const model = this.provider.model;
      this.usage.addCall(response.usage, model, channel);
      totalPromptTokens += response.usage?.promptTokens ?? 0;
      totalCompletionTokens += response.usage?.completionTokens ?? 0;

      addThinkingStep("llm_call_completed", {
        hasContent: !!response.content,
        toolCalls: response.toolCalls.map((tc) => ({ name: tc.name, id: tc.id || "" })),
      });

      // ── Agentic loop ───────────────────────────────────────────────────────
      let round = 0;
      const maxRounds = 100;
      const rejectedTools = new Map<string, number>();

      while (response.toolCalls.length > 0 && round++ < maxRounds) {
        logger.agent(`[Round ${round}] Tools: ${response.toolCalls.map((c) => c.name).join(", ")}`);

        // Append the assistant's tool-call message
        const assistantToolCallMsg: OpenAI.Chat.ChatCompletionMessageParam = {
          role: "assistant",
          content: response.content ?? null,
          tool_calls: response.toolCalls.map((tc) => ({
            id: tc.id ?? `call_r${round}_${tc.name}`,
            type: "function" as const,
            function: {
              name: tc.name,
              arguments: typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments),
            },
          })),
        };
        messages.push(assistantToolCallMsg);

        const toolResultMsgs: OpenAI.Chat.ChatCompletionMessageParam[] = [];
        const skippedRejected: string[] = [];

        for (const call of response.toolCalls) {
          const callId = call.id ?? `call_r${round}_${call.name}`;
          const args =
            typeof call.arguments === "string"
              ? JSON.parse(call.arguments || "{}")
              : call.arguments;

          // ── Block tools rejected 3+ times ──────────────────────────────────
          const rejectKey = call.name;
          if ((rejectedTools.get(rejectKey) ?? 0) >= 3) {
            const blockMsg = `[BLOCKED] "${call.name}" was rejected by user 3+ times. The tool is blocked for this session.`;
            toolResultMsgs.push({
              role: "tool",
              tool_call_id: callId,
              content: blockMsg,
            } as OpenAI.Chat.ChatCompletionMessageParam);
            skippedRejected.push(call.name);
            continue;
          }

          // ── message() tool ─────────────────────────────────────────────────
          if (call.name === "message") {
            const isIntermediate = args.intermediate === true;
            const isFinal = args.final === true;

            // Edge case 7.2: prepend pending thinking tags
            // Edge case 7.1: serialize parts array to JSON string for onMessage
            const parts = [
              ...pendingThinkingTags,
              { type: "text", value: String(args.content || "") },
            ];
            pendingThinkingTags = [];

            const type: "intermediate" | "final" = isFinal ? "final" : isIntermediate ? "intermediate" : "final";

            // Edge case 7.3: provider already pushed message() content through onDelta —
            // we do NOT call onDelta again here. We only call onMessage.
            await cbs.onMessage?.({
              content: JSON.stringify(parts),
              type,
            });

            if (isFinal) {
              // Clean up per-call context
              this.currentChatContext = null;
              this.currentCallbacks = undefined;
              totalToolCalls++;
              this.activeTasks--;
              return {
                content: null,
                history: messages,
                toolCalls: totalToolCalls,
                usage: { promptTokens: totalPromptTokens, completionTokens: totalCompletionTokens },
              };
            }

            totalToolCalls++;
            // message() does not get a tool result pushed — it's not a real tool
            continue;
          }

          // ── ask_question() tool ────────────────────────────────────────────
          if (call.name === "ask_question") {
            const parts = [
              ...pendingThinkingTags,
              { type: "text", value: String(args.question || "") },
            ];
            pendingThinkingTags = [];

            let userResponse: string;
            if (cbs.onQuestion) {
              userResponse = await cbs.onQuestion(String(args.question || ""));
            } else {
              userResponse = "[No question handler configured]";
            }

            toolResultMsgs.push({
              role: "tool",
              tool_call_id: callId,
              content: `User responded: ${userResponse}`,
            } as OpenAI.Chat.ChatCompletionMessageParam);
            totalToolCalls++;
            continue;
          }

          // ── Dangerous tool approval gate ───────────────────────────────────
          if (DANGEROUS_TOOLS.has(call.name)) {
            let approved: boolean;
            if (cbs.onApproval) {
              approved = await cbs.onApproval({ toolName: call.name, args });
            } else {
              // No approval handler — execute directly (trust mode)
              approved = true;
            }

            if (!approved) {
              // Edge case 6.3: [DENIED] message format stays in agent, not channel
              // Edge case note on consumeFollowUp: no equivalent — channel handles queuing
              const denyMsg = `[DENIED] "${call.name}" was rejected by user — try a different approach.`;
              rejectedTools.set(rejectKey, (rejectedTools.get(rejectKey) ?? 0) + 1);
              toolResultMsgs.push({
                role: "tool",
                tool_call_id: callId,
                content: denyMsg,
              } as OpenAI.Chat.ChatCompletionMessageParam);
              continue;
            }
          } else {
            // ── Status messages for non-dangerous tools ─────────────────────
            const statusObj = statusForTool(call.name, args);
            if (statusObj) {
              cbs.onToolStatus?.({ toolName: call.name, status: "started", args });
            }
          }

          // ── Execute tool ───────────────────────────────────────────────────
          addThinkingStep("tool_execution_started", { name: call.name, id: callId, arguments: args });
          let toolContent: string;
          try {
            cbs.onToolStatus?.({ toolName: call.name, status: "started", args });
            const result = await this.tools.execute(call.name, args);
            toolContent = String(result);
            cbs.onToolStatus?.({ toolName: call.name, status: "completed", args });
            addThinkingStep("tool_execution_completed", {
              name: call.name,
              id: callId,
              success: true,
              resultLength: toolContent.length,
            });
          } catch (e) {
            toolContent = `[ERROR] ${e}`;
            cbs.onToolStatus?.({ toolName: call.name, status: "failed", args, error: String(e) });
            addThinkingStep("tool_execution_completed", {
              name: call.name,
              id: callId,
              success: false,
              error: String(e),
            });
          }

          toolResultMsgs.push({
            role: "tool",
            tool_call_id: callId,
            content: toolContent,
          } as OpenAI.Chat.ChatCompletionMessageParam);
          totalToolCalls++;
        }

        // Append tool results
        messages.push(...toolResultMsgs);

        // If all tools were skipped due to blocking, break to avoid infinite loop
        if (response.toolCalls.length > 0 && toolResultMsgs.length === 0 && skippedRejected.length > 0) {
          break;
        }

        // ── Context compaction ─────────────────────────────────────────────
        const totalTokens = estimateTokens(JSON.stringify(messages));
        if (totalTokens > 100_000 && round > 3) {
          logger.agent(`[Compaction] ${totalTokens} tokens — delegating to compactor...`);
          addThinkingStep("compaction_initiated", { totalTokens, round });
          try {
            const historyToCompact = messages.slice(1);
            const summary = await this.runCompactor(historyToCompact);
            if (summary) {
              const existingCompact = session.metadata.compact as
                | { messages: number; content: string }
                | undefined;
              const compactedCount = existingCompact?.messages || 0;
              const uncompactedCount = session.messages.length - compactedCount;
              const numToCompact = Math.max(0, uncompactedCount - 6);

              if (numToCompact > 0) {
                const newCompactedCount = compactedCount + numToCompact;
                session.metadata.compact = {
                  messages: newCompactedCount,
                  content: existingCompact
                    ? `${existingCompact.content}\n\n[Subsequent part compaction:]\n${summary}`
                    : summary,
                };
                this.sessionManager.save(session);
              }

              messages.splice(1, messages.length - 1, {
                role: "user",
                content: `[Previous conversation compacted by compactor. Summary:]\n\n${summary}\n\n[Continue with the original task.]`,
              });
              logger.agent(
                `[Compaction] Done — reduced to ~${estimateTokens(JSON.stringify(messages))} tokens`
              );
              addThinkingStep("compaction_completed", { summaryLength: summary.length });
            }
          } catch (e) {
            logger.agent(`[Compaction] Failed: ${e} — continuing with full history`);
            addThinkingStep("compaction_failed", { error: String(e) });
          }
        }

        // ── Next LLM call ──────────────────────────────────────────────────
        addThinkingStep("llm_call_initiated", {
          model: this.provider.model,
          messageCount: messages.length,
          round,
        });

        const reply = await this.provider.chatStream(messages, toolDefinitions, (delta) => {
          void cbs.onDelta?.(delta);
        });

        this.usage.addCall(reply.usage, model, channel);
        totalPromptTokens += reply.usage?.promptTokens ?? 0;
        totalCompletionTokens += reply.usage?.completionTokens ?? 0;
        response = reply;

        addThinkingStep("llm_call_completed", {
          hasContent: !!response.content,
          toolCalls: response.toolCalls.map((tc) => ({ name: tc.name, id: tc.id || "" })),
        });
      }

      // ── Final response (no tool calls remain) ──────────────────────────────
      addThinkingStep("execution_finished", { finalContentLength: response.content?.length || 0 });

      // Edge case 7.2: prepend pending thinking tags to final content
      const finalParts = [
        ...pendingThinkingTags,
        { type: "text", value: String(response.content || "") },
      ];
      const finalContent = JSON.stringify(finalParts);

      // If useMessageTool is true but the LLM returned plain text instead of calling
      // message(final:true), fire onMessage as a final fallback per PROMPT.md step 5.
      if (useMessageTool && response.content) {
        await cbs.onMessage?.({ content: finalContent, type: "final" });
      }

      this.currentChatContext = null;
      this.currentCallbacks = undefined;

      this.activeTasks--;

      return {
        content: finalContent,
        history: messages,
        toolCalls: totalToolCalls,
        usage: { promptTokens: totalPromptTokens, completionTokens: totalCompletionTokens },
      };
    } catch (e) {
      logger.error("AGENT", `Error: ${e}`);
      this.currentChatContext = null;
      this.currentCallbacks = undefined;

      // Reconstruct partial content from accumulated assistant messages in the conversation history
      const partialParts: Array<{ type: string; value: any }> = [...pendingThinkingTags];
      let accumulatedText = "";
      if (messages) {
        for (const m of messages) {
          if (m.role === "assistant" && typeof m.content === "string" && m.content.trim()) {
            accumulatedText += (accumulatedText ? "\n" : "") + m.content;
          }
        }
      }
      if (accumulatedText) {
        partialParts.push({ type: "text", value: accumulatedText });
      }
      const partialContent = JSON.stringify(partialParts);

      const errorWithContent = new Error(String(e));
      (errorWithContent as any).accumulatedContent = partialContent;
      this.activeTasks--;
      throw errorWithContent;
    }
  }

  // ─── Convenience wrapper matching AgentLoop.processDirect() ──────────────
  async processDirect(content: string, sessionId: string): Promise<{ content: string | null }> {
    const result = await this.processMessage({
      content,
      channel: "cli",
      chatId: sessionId,
      useMessageTool: true,
    });
    return { content: result.content };
  }

  // ─── Autonomous task (mirrors AgentLoop.runAutonomous) ───────────────────
  async runAutonomous(opts: {
    content: string;
    channel: string;
    chatId: string;
    systemPromptOverride?: string;
    agentType?: string;
    variables?: Record<string, unknown>;
    callbacks?: ProcessMessageCallbacks;
  }): Promise<{ content: string | null }> {
    const { content, channel, chatId, systemPromptOverride, agentType, variables, callbacks } = opts;

    // Edge case 5.3: register autonomous callbacks before spawning
    if (callbacks && Object.keys(callbacks).length > 0) {
      this.autonomousCallbacks.set(chatId, callbacks);
    }

    if (agentType) {
      try {
        const instance = this.subAgentManager.spawnFromTemplate(agentType, {
          name: `${agentType}_cron_${Date.now()}`,
          ...(systemPromptOverride ? { systemPrompt: systemPromptOverride } : {}),
        });

        (instance as any)._autonomousChatId = chatId;
        (instance as any)._autonomousChannel = channel;

        this.currentChatContext = { channel, chatId };
        const result = await this.subAgentManager.delegate(instance.id, content, {
          variables,
          chatId,
          channel,
        });
        this.currentChatContext = null;
        this.subAgentManager.remove(instance.id);

        const finalText = `**[Autonomous Agent: ${agentType}]** Completed.\n\n${result.output}`;
        const cbs = this.autonomousCallbacks.get(chatId);
        await cbs?.onMessage?.({
          content: JSON.stringify([{ type: "text", value: finalText }]),
          type: "final",
        });
        this.autonomousCallbacks.delete(chatId);
        return { content: null };
      } catch (e) {
        logger.error("AGENT", `Autonomous delegation failed: ${e}`);
        this.autonomousCallbacks.delete(chatId);
        return { content: `Autonomous task failed: ${e}` };
      }
    }

    const result = await this.processMessage({
      content,
      channel,
      chatId,
      history: [],
      callbacks,
      systemPrompt: systemPromptOverride,
    });
    this.autonomousCallbacks.delete(chatId);
    return { content: result.content };
  }

  /** Expose SubAgentManager for external wiring (e.g. EventTriggerService). */
  getSubAgentManager(): SubAgentManager {
    return this.subAgentManager;
  }

  stop(): void {
    void this.subAgentManager.shutdown();
  }

  // ─── Private: compaction sub-agent ───────────────────────────────────────
  private async runCompactor(history: OpenAI.Chat.ChatCompletionMessageParam[]): Promise<string> {
    const instance = this.subAgentManager.spawnFromTemplate("compactor", {
      name: `compactor_${Date.now()}`,
    });
    const taskJson = JSON.stringify(
      history.map((m) => ({ role: m.role, content: m.content })).slice(-60)
    );
    const result = await this.subAgentManager.delegate(
      instance.id,
      `Compress the following conversation history into a concise summary preserving: original request, key decisions, completed steps, pending items, errors.\n\n${taskJson}`
    );
    this.subAgentManager.remove(instance.id);
    return result.output;
  }
}

// ─── Factory ──────────────────────────────────────────────────────────────────
export function createAIAgent(opts: { provider: BaseProvider; config: Config }): AIAgent {
  return new AIAgent(opts);
}
