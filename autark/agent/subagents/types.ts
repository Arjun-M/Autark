/**
 * Autark Sub-Agent Manager — Type Definitions
 * The single source of truth for every interface in the subsystem.
 */

// ─────────────────────────────────────────────────────────────
// Status & Priority
// ─────────────────────────────────────────────────────────────

export type SubAgentStatus =
  | 'idle'        // created, no task assigned yet
  | 'pending'     // task queued, not yet started
  | 'running'     // actively executing
  | 'paused'      // suspended mid-task (resumable)
  | 'completed'   // task finished successfully
  | 'failed'      // task ended with an unrecoverable error
  | 'terminated'  // forcefully killed
  | 'timeout';    // exceeded configured time limit

export type SubAgentPriority = 'critical' | 'high' | 'normal' | 'low';

export type PrebuiltAgentId =
  | 'coder'
  | 'researcher'
  | 'analyst'
  | 'memory_consolidator'
  | 'orchestrator'
  | 'doc_writer'
  | 'test_writer'
  | 'security_auditor'
  | 'refactor_agent'
  | 'search_summarizer'
  | 'compactor';

// ─────────────────────────────────────────────────────────────
// Tool Policy — what a sub-agent is allowed to do
// ─────────────────────────────────────────────────────────────

export interface SubAgentToolPolicy {
  /** Explicit allow-list of tool names (undefined = all registered tools) */
  allowList?: string[];
  /** Tools that are always blocked for this agent */
  blockList?: string[];
  /** If true, dangerous tools (exec, write_file) run without asking the parent */
  dangerousAllowed?: boolean;
  /** Route exec calls through IsolateManager VM instead of host shell */
  useIsolatedTerminal?: boolean;
  /** Hard cap on tool calls per task (prevents infinite loops) */
  maxCalls?: number;
  /** Execute all tool calls in a single round concurrently (default true) */
  parallelExecution?: boolean;
}

// ─────────────────────────────────────────────────────────────
// Resource Limits
// ─────────────────────────────────────────────────────────────

export interface ResourceLimits {
  /** Max total tokens consumed across all rounds (prompt + completion) */
  maxTokensTotal?: number;
  /** Wall-clock timeout in ms before the task is forcibly killed */
  maxTimeMs?: number;
  /** Hard cap on total tool calls in a single task */
  maxToolCalls?: number;
  /** Max LLM round-trips per task */
  maxRounds?: number;
}

// ─────────────────────────────────────────────────────────────
// Memory Options — per-agent memory configuration
// ─────────────────────────────────────────────────────────────

export interface SubAgentMemoryOptions {
  /** Messages to keep in active context window (L1 ephemeral, default 20) */
  maxContextMessages?: number;
  /** Summarise context automatically when it approaches the limit */
  autoSummarize?: boolean;
  /** Persist working memory across task invocations for this agent instance */
  persistWorkingMemory?: boolean;
  /** Relative path inside .autark/memory/ for episodic writes */
  episodicLogPath?: string;
  /** Seed the agent with these key→value working memory entries on spawn */
  initialVariables?: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────
// Retry Policy
// ─────────────────────────────────────────────────────────────

export interface RetryPolicy {
  /** Number of additional attempts after the first failure */
  maxAttempts: number;
  /** Base delay between retries in ms */
  delayMs: number;
  /** Multiply delay by this factor on each retry (default 2) */
  backoffMultiplier?: number;
  /** Only retry on these terminal statuses (default: ['failed','timeout']) */
  retryOn?: SubAgentStatus[];
}

// ─────────────────────────────────────────────────────────────
// Hooks — lifecycle callbacks
// ─────────────────────────────────────────────────────────────

export interface HookContext {
  agentId: string;
  agentName: string;
  taskId: string;
}

export interface SubAgentHooks {
  onStart?: (ctx: HookContext) => void | Promise<void>;
  onRound?: (ctx: HookContext & { round: number; messages: ChatMessage[] }) => void | Promise<void>;
  onToolCall?: (ctx: HookContext & { tool: string; args: unknown }) => void | Promise<void>;
  onToolResult?: (ctx: HookContext & { tool: string; result: unknown; success: boolean }) => void | Promise<void>;
  /** Streaming: called per token (foreground tasks only) */
  onToken?: (token: string) => void;
  onComplete?: (result: SubAgentResult) => void | Promise<void>;
  onError?: (ctx: HookContext & { error: Error }) => void | Promise<void>;
  onTimeout?: (ctx: HookContext) => void | Promise<void>;
  /**
   * Called when a dangerous tool needs approval.
   * Returning true allows, false denies.
   * If not provided, falls back to dangerousAllowed in tool policy.
   */
  onApprovalRequest?: (ctx: HookContext & { tool: string; args: unknown }) => Promise<boolean>;
}

// ─────────────────────────────────────────────────────────────
// Sub-Agent Config — the full blueprint for one agent
// ─────────────────────────────────────────────────────────────

export interface SubAgentConfig {
  // ── Identity ───────────────────────────────────────────────
  /** Runtime-assigned if omitted */
  id?: string;
  /** Human-readable name (required) */
  name: string;
  description?: string;
  version?: string;
  /** Prebuilt template this config extends */
  prebuiltId?: PrebuiltAgentId;

  // ── Intelligence ───────────────────────────────────────────
  /** The system prompt that defines this agent's role */
  systemPrompt: string;
  /** Override the global default model */
  model?: string;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  /**
   * When set, the agent is forced to respond with valid JSON
   * matching this schema. Validated via Zod at result time.
   */
  outputSchema?: Record<string, unknown>;

  // ── Capabilities ───────────────────────────────────────────
  tools?: SubAgentToolPolicy;
  /** Skill IDs from SkillRegistry to inject into the system prompt */
  skills?: string[];

  // ── Execution ──────────────────────────────────────────────
  limits?: ResourceLimits;
  /** True → run in a Node.js worker thread (non-blocking) */
  background?: boolean;
  /** Streaming is foreground-only */
  streaming?: boolean;
  retry?: RetryPolicy;

  // ── Memory ─────────────────────────────────────────────────
  memory?: SubAgentMemoryOptions;

  // ── Lifecycle hooks ────────────────────────────────────────
  hooks?: SubAgentHooks;

  // ── Metadata ───────────────────────────────────────────────
  tags?: string[];
  metadata?: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────
// Task — a single unit of work dispatched to an agent
// ─────────────────────────────────────────────────────────────

export interface SubAgentTask {
  id: string;
  agentId: string;
  /** The natural-language instruction or question */
  input: string;
  /** Variables injected into working memory at task start */
  variables?: Record<string, unknown>;
  /** For chaining: the task that spawned this one */
  parentTaskId?: string;
  parentAgentId?: string;
  priority: SubAgentPriority;
  createdAt: number;   // unix ms
  startedAt?: number;
  completedAt?: number;
  attemptNumber: number;
}

// ─────────────────────────────────────────────────────────────
// Results
// ─────────────────────────────────────────────────────────────

export interface ToolCallRecord {
  callId: string;
  tool: string;
  args: unknown;
  result: unknown;
  durationMs: number;
  success: boolean;
  error?: string;
  timestamp: number;
  /** True when routed through IsolateManager */
  isolated: boolean;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Rough USD estimate */
  estimatedCostUsd?: number;
}

export interface SubAgentResult {
  taskId: string;
  agentId: string;
  agentName: string;
  /** Final text output (the last assistant message content) */
  output: string;
  /**
   * Parsed structured output when outputSchema was provided.
   * Validated against the schema; null if parsing/validation failed.
   */
  structuredOutput?: unknown;
  toolCalls: ToolCallRecord[];
  rounds: number;
  tokensUsed: TokenUsage;
  durationMs: number;
  success: boolean;
  status: SubAgentStatus;
  error?: string;
  /** Full message history (useful for chaining into another agent) */
  messages: ChatMessage[];
}

// ─────────────────────────────────────────────────────────────
// Instance — runtime state of a spawned agent
// ─────────────────────────────────────────────────────────────

export interface SubAgentMetrics {
  tasksCompleted: number;
  tasksFailed: number;
  totalTokensUsed: number;
  totalTimeMs: number;
  totalToolCalls: number;
  /** Exponential moving average */
  avgRoundsPerTask: number;
  lastError?: string;
  lastErrorAt?: number;
}

export interface SubAgentInstance {
  id: string;
  config: SubAgentConfig;
  status: SubAgentStatus;
  currentTask?: SubAgentTask;
  pendingTasks: SubAgentTask[];
  results: SubAgentResult[];
  createdAt: number;
  lastActiveAt?: number;
  /** Set when background=true */
  workerId?: number;
  metrics: SubAgentMetrics;
}

// ─────────────────────────────────────────────────────────────
// Chat message format (OpenAI-compatible, used by Autark providers)
// ─────────────────────────────────────────────────────────────

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    /** JSON-encoded arguments */
    arguments: string;
  };
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
    strict?: boolean;
  };
}

// ─────────────────────────────────────────────────────────────
// LLM provider & tool registry adapters
// These map to Autark's existing src/providers/base.ts and
// src/agent/tools/registry.ts without importing them directly,
// making the subagent system usable as a standalone module.
// ─────────────────────────────────────────────────────────────

export interface LLMCompletionParams {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  model?: string;
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
}

export interface LLMCompletionResult {
  message: ChatMessage;
  usage: { prompt_tokens: number; completion_tokens: number };
  finish_reason: 'stop' | 'tool_calls' | 'length' | 'content_filter';
}

/** Minimal interface that the executor depends on — fulfilled by Autark's LLMProvider */
export interface ILLMProvider {
  complete(params: LLMCompletionParams): Promise<LLMCompletionResult>;
  readonly model: string;
  readonly maxTokens: number;
  readonly temperature: number;
}

export interface IToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  dangerous?: boolean;
  execute(args: unknown): Promise<unknown>;
}

/** Minimal interface fulfilled by Autark's ToolRegistry */
export interface IToolRegistry {
  get(name: string): IToolSpec | undefined;
  getAll(): IToolSpec[];
  execute(name: string, args: unknown): Promise<unknown>;
}

// ─────────────────────────────────────────────────────────────
// Prebuilt template shape
// ─────────────────────────────────────────────────────────────

export interface PrebuiltAgentTemplate {
  id: PrebuiltAgentId;
  name: string;
  description: string;
  category: 'coding' | 'research' | 'analysis' | 'memory' | 'orchestration' | 'writing' | 'security' | 'system';
  version: string;
  /** Base config; callers merge their overrides on top */
  baseConfig: Omit<SubAgentConfig, 'name' | 'id'>;
  exampleUses: string[];
  /** Tools this prebuilt requires */
  requiredTools: string[];
}

// ─────────────────────────────────────────────────────────────
// Pipeline
// ─────────────────────────────────────────────────────────────

export interface PipelineStepDef {
  agentId: string;
  /**
   * Transform the previous step's output before it becomes this step's input.
   * Defaults to pass-through.
   */
  inputTransform?: (prevOutput: string, ctx: PipelineRunContext) => string;
  /** Whether to run this step in parallel with other parallel steps */
  parallel?: boolean;
  /** Skip this step if the condition returns false */
  condition?: (ctx: PipelineRunContext) => boolean;
}

export interface PipelineRunContext {
  pipelineId: string;
  initialInput: string;
  stepOutputs: Map<string, string>;     // agentId → output
  stepResults: Map<string, SubAgentResult>;
  variables: Record<string, unknown>;
}

export interface PipelineResult {
  pipelineId: string;
  finalOutput: string;
  stepResults: SubAgentResult[];
  durationMs: number;
  success: boolean;
  error?: string;
}

// ─────────────────────────────────────────────────────────────
// Worker thread IPC messages
// ─────────────────────────────────────────────────────────────

export interface WorkerInboundMessage {
  type: 'execute' | 'cancel';
  task?: SubAgentTask;
  agentConfig?: SubAgentConfig;
  /** Serialised provider settings (API key read from env inside worker) */
  providerConfig?: {
    providerType: string;
    model: string;
    maxTokens: number;
    temperature: number;
  };
  /** Serialised tool specs — workers recreate built-in tools from these */
  toolSpecs?: Array<{
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    dangerous: boolean;
  }>;
  /** Serialised skills data for the worker */
  skillsData?: Array<{
    id: string;
    name: string;
    content: string;
  }>;
}

export interface WorkerOutboundMessage {
  type: 'result' | 'error' | 'progress' | 'tool_call' | 'approval_request' | 'ready';
  taskId: string;
  data: unknown;
}

// ─────────────────────────────────────────────────────────────
// Events emitted by SubAgentManager
// ─────────────────────────────────────────────────────────────

export type SubAgentEventType =
  | 'agent:spawned'
  | 'agent:started'
  | 'agent:completed'
  | 'agent:failed'
  | 'agent:terminated'
  | 'agent:timeout'
  | 'task:queued'
  | 'task:started'
  | 'task:completed'
  | 'task:failed'
  | 'tool:call'
  | 'tool:result'
  | 'approval:request'
  | 'approval:granted'
  | 'approval:denied'
  | 'pipeline:started'
  | 'pipeline:completed'
  | 'pipeline:failed';

export interface SubAgentEvent<T = unknown> {
  type: SubAgentEventType;
  agentId: string;
  taskId?: string;
  data: T;
  timestamp: number;
}
