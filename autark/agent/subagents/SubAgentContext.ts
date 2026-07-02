/**
 * SubAgentContext
 *
 * Manages the per-task cognitive state of a sub-agent:
 *   L1 – Ephemeral : raw message history (trimmed to window)
 *   L2 – Working   : key-value store for task-scoped variables
 *   L3 – Skills    : read-only injected knowledge / instructions
 *
 * The context is fully JSON-serialisable so it can cross worker-thread
 * boundaries via postMessage.
 */

import type {
  ChatMessage,
  SubAgentMemoryOptions,
  SubAgentConfig,
  IToolSpec,
  ToolDefinition,
} from './types.js';

// ─────────────────────────────────────────────────────────────
// Rough token counter (4 chars ≈ 1 token, good enough for trimming)
// ─────────────────────────────────────────────────────────────
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function messageTokens(msg: ChatMessage): number {
  let chars = (msg.content ?? '').length + msg.role.length + 8; // overhead
  if (msg.tool_calls) {
    for (const tc of msg.tool_calls) {
      chars += tc.function.name.length + tc.function.arguments.length + 20;
    }
  }
  return Math.ceil(chars / 4);
}

// ─────────────────────────────────────────────────────────────
// ContextSnapshot — wire-safe serialised form
// ─────────────────────────────────────────────────────────────
export interface ContextSnapshot {
  agentId: string;
  taskId: string;
  messages: ChatMessage[];
  workingMemory: Record<string, unknown>;
  skillBlocks: string[];
  totalTokensConsumed: number;
}

// ─────────────────────────────────────────────────────────────
// SubAgentContext
// ─────────────────────────────────────────────────────────────
export class SubAgentContext {
  private readonly agentId: string;
  private readonly taskId: string;
  private readonly opts: Required<SubAgentMemoryOptions>;

  /** L1: raw message history (includes system message at [0]) */
  private messages: ChatMessage[] = [];
  /** L2: working memory (persists for this agent instance if configured) */
  private workingMemory: Map<string, unknown>;
  /** L3: skill text blocks injected into the system message */
  private skillBlocks: string[] = [];

  private totalTokensConsumed = 0;

  constructor(
    agentId: string,
    taskId: string,
    opts: SubAgentMemoryOptions = {},
    initialVariables: Record<string, unknown> = {},
  ) {
    this.agentId = agentId;
    this.taskId = taskId;
    this.opts = {
      maxContextMessages: opts.maxContextMessages ?? 30,
      autoSummarize: opts.autoSummarize ?? true,
      persistWorkingMemory: opts.persistWorkingMemory ?? false,
      episodicLogPath: opts.episodicLogPath ?? '',
      initialVariables: opts.initialVariables ?? {},
    };

    // Merge constructor variables with config-level initial variables
    this.workingMemory = new Map(
      Object.entries({ ...this.opts.initialVariables, ...initialVariables }),
    );
  }

  // ── System prompt ────────────────────────────────────────────

  /**
   * Build the system message that will be the first message in every
   * LLM call. Injects working memory summary + skill blocks.
   */
  buildSystemMessage(baseSystemPrompt: string): ChatMessage {
    const parts: string[] = [baseSystemPrompt.trim()];

    if (this.skillBlocks.length > 0) {
      parts.push('\n\n## Injected Skills & Knowledge\n' + this.skillBlocks.join('\n\n---\n\n'));
    }

    if (this.workingMemory.size > 0) {
      const wmLines = [...this.workingMemory.entries()]
        .map(([k, v]) => `  ${k}: ${JSON.stringify(v)}`)
        .join('\n');
      parts.push(`\n\n## Working Memory\n\`\`\`\n${wmLines}\n\`\`\``);
    }

    return { role: 'system', content: parts.join('') };
  }

  // ── Message history ──────────────────────────────────────────

  addMessage(msg: ChatMessage): void {
    this.messages.push(msg);
    this.totalTokensConsumed += messageTokens(msg);

    if (
      this.opts.autoSummarize &&
      this.messages.length > this.opts.maxContextMessages
    ) {
      this.trimContext();
    }
  }

  addMessages(msgs: ChatMessage[]): void {
    msgs.forEach((m) => this.addMessage(m));
  }

  /**
   * Returns the full message array to pass to the LLM.
   * The system message is always rebuilt fresh (picks up latest WM).
   */
  getMessages(systemPrompt: string): ChatMessage[] {
    const sys = this.buildSystemMessage(systemPrompt);
    return [sys, ...this.messages];
  }

  /**
   * Trim oldest non-system messages to stay within window.
   * We keep the first user message (task input) and compress the rest.
   */
  private trimContext(): void {
    const limit = this.opts.maxContextMessages;
    if (this.messages.length <= limit) return;

    // Always keep the very first user message (the original task)
    const firstUser = this.messages.find((m) => m.role === 'user');
    const tail = this.messages.slice(-Math.floor(limit * 0.7));

    const summaryContent =
      `[Context compressed: ${this.messages.length} messages → ${tail.length}. ` +
      `Earliest message was: "${firstUser?.content?.slice(0, 120) ?? '...'}"]`;

    const summary: ChatMessage = {
      role: 'system',
      content: summaryContent,
    };

    this.messages = [summary, ...tail];
  }

  getMessageCount(): number {
    return this.messages.length;
  }

  clearMessages(): void {
    this.messages = [];
  }

  // ── Working memory ────────────────────────────────────────────

  setVariable(key: string, value: unknown): void {
    this.workingMemory.set(key, value);
  }

  getVariable<T = unknown>(key: string): T | undefined {
    return this.workingMemory.get(key) as T | undefined;
  }

  hasVariable(key: string): boolean {
    return this.workingMemory.has(key);
  }

  deleteVariable(key: string): void {
    this.workingMemory.delete(key);
  }

  getAllVariables(): Record<string, unknown> {
    return Object.fromEntries(this.workingMemory);
  }

  mergeVariables(vars: Record<string, unknown>): void {
    for (const [k, v] of Object.entries(vars)) {
      this.workingMemory.set(k, v);
    }
  }

  // ── Skills ────────────────────────────────────────────────────

  injectSkill(skillText: string): void {
    if (!this.skillBlocks.includes(skillText)) {
      this.skillBlocks.push(skillText);
    }
  }

  clearSkills(): void {
    this.skillBlocks = [];
  }

  // ── Metrics ───────────────────────────────────────────────────

  trackTokens(promptTokens: number, completionTokens: number): void {
    this.totalTokensConsumed += promptTokens + completionTokens;
  }

  getTotalTokens(): number {
    return this.totalTokensConsumed;
  }

  // ── Serialisation (for worker thread crossing) ────────────────

  snapshot(): ContextSnapshot {
    return {
      agentId: this.agentId,
      taskId: this.taskId,
      messages: structuredClone(this.messages),
      workingMemory: this.getAllVariables(),
      skillBlocks: [...this.skillBlocks],
      totalTokensConsumed: this.totalTokensConsumed,
    };
  }

  static fromSnapshot(snap: ContextSnapshot): SubAgentContext {
    const ctx = new SubAgentContext(snap.agentId, snap.taskId, {}, snap.workingMemory);
    ctx.messages = snap.messages;
    ctx.skillBlocks = snap.skillBlocks;
    ctx.totalTokensConsumed = snap.totalTokensConsumed;
    return ctx;
  }
}

// ─────────────────────────────────────────────────────────────
// SkillLoader — resolves skill IDs to prompt blocks
// Integrates with Autark's src/skills/index.ts
// ─────────────────────────────────────────────────────────────

export interface ISkillRegistry {
  getSkill(id: string): { name: string; content: string } | undefined;
}

export class SkillLoader {
  constructor(private readonly registry: ISkillRegistry | null) {}

  loadIntoContext(skillIds: string[], ctx: SubAgentContext): void {
    if (!this.registry || skillIds.length === 0) return;

    for (const id of skillIds) {
      const skill = this.registry.getSkill(id);
      if (skill) {
        ctx.injectSkill(`### Skill: ${skill.name}\n${skill.content}`);
      } else {
        // Non-fatal: log the miss but continue
        console.warn(`[SkillLoader] Skill "${id}" not found in registry`);
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────
// ToolFilter — derive the effective tool list for a sub-agent
// ─────────────────────────────────────────────────────────────

export function filterTools(
  allTools: IToolSpec[],
  policy: SubAgentConfig['tools'],
): IToolSpec[] {
  if (!policy) return allTools;

  let tools = [...allTools];

  // Block list (always applied first)
  if (policy.blockList && policy.blockList.length > 0) {
    const blocked = new Set(policy.blockList);
    tools = tools.filter((t) => !blocked.has(t.name));
  }

  // Allow list overrides everything
  if (policy.allowList && policy.allowList.length > 0) {
    const allowed = new Set(policy.allowList);
    tools = tools.filter((t) => allowed.has(t.name));
  }

  // Remove dangerous tools if not explicitly allowed
  if (!policy.dangerousAllowed) {
    tools = tools.filter((t) => !t.dangerous);
  }

  return tools;
}

/** Convert IToolSpec[] to the ToolDefinition[] format expected by the LLM */
export function toToolDefinitions(specs: IToolSpec[]): ToolDefinition[] {
  return specs.map((s) => ({
    type: 'function',
    function: {
      name: s.name,
      description: s.description,
      parameters: s.parameters,
    },
  }));
}
