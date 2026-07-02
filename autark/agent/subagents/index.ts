/**
 * Autark Sub-Agent Manager
 * Public API surface
 */

// Core manager
export { SubAgentManager } from './SubAgentManager.js';
export type { SubAgentManagerConfig } from './SubAgentManager.js';

// Executor (for advanced / standalone use)
export { SubAgentExecutor } from './SubAgentExecutor.js';

// Aggregator — parallel/sequential multi-agent coordination
export { SubAgentAggregator } from './SubAgentAggregator.js';
export type { AgentTask, AggregationOptions, AggregatedResult, AggregationStrategy } from './SubAgentAggregator.js';

// Context & skill utilities
export {
  SubAgentContext,
  SkillLoader,
  filterTools,
  toToolDefinitions,
} from './SubAgentContext.js';
export type { ContextSnapshot, ISkillRegistry } from './SubAgentContext.js';

// Supervisor
export { Supervisor } from './supervisor/Supervisor.js';
export type {
  SupervisorConfig,
  SupervisorSnapshot,
  AgentHealthReport,
} from './supervisor/Supervisor.js';

// Worker
export { SubAgentWorker } from './worker/SubAgentWorker.js';

// Isolated exec support
export { IsolateManager } from '../../isolate/IsolateManager.js';
export { createIsolatedTerminalTool } from '../../isolate/IsolateToolAdapter.js';
export type {
  IsolateManagerConfig,
  ExecOptions,
  ExecResult,
  EvalResult,
} from '../../isolate/IsolateManager.js';

// Pre-built templates
export {
  getPrebuiltTemplate,
  listPrebuiltTemplates,
  PREBUILT_TEMPLATES,
} from './prebuilt/index.js';

// All types
export type {
  // Status
  SubAgentStatus,
  SubAgentPriority,
  PrebuiltAgentId,

  // Config
  SubAgentConfig,
  SubAgentToolPolicy,
  ResourceLimits,
  SubAgentMemoryOptions,
  RetryPolicy,
  SubAgentHooks,
  HookContext,

  // Tasks & Results
  SubAgentTask,
  SubAgentResult,
  SubAgentInstance,
  SubAgentMetrics,
  ToolCallRecord,
  TokenUsage,

  // Chat / LLM types
  ChatMessage,
  ToolCall,
  ToolDefinition,
  LLMCompletionParams,
  LLMCompletionResult,
  ILLMProvider,
  IToolRegistry,
  IToolSpec,

  // Template
  PrebuiltAgentTemplate,

  // Pipeline
  PipelineStepDef,
  PipelineResult,
  PipelineRunContext,

  // Worker IPC
  WorkerInboundMessage,
  WorkerOutboundMessage,

  // Events
  SubAgentEventType,
  SubAgentEvent,
} from './types.js';
