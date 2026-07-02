/**
 * SubAgentManager
 *
 * The single public entry point for the sub-agent subsystem.
 *
 * ┌──────────────────────────────────────────────────────────────────────┐
 * │                       SubAgentManager                               │
 * │                                                                      │
 * │  spawn(config)          → SubAgentInstance                          │
 * │  spawnFromTemplate(id)  → SubAgentInstance                          │
 * │  delegate(agentId, input) → Promise<SubAgentResult>  (foreground)   │
 * │  delegateBackground(agentId, input) → taskId  (worker thread)       │
 * │  pipeline([...steps]).run(input) → Promise<PipelineResult>          │
 * │  kill(agentId)          → void                                       │
 * │  pause(agentId)         → void (queues new tasks; stops executing)  │
 * │  resume(agentId)        → void                                       │
 * │  getStatus(agentId)     → SubAgentStatus                            │
 * │  getResult(taskId)      → SubAgentResult | undefined                │
 * │  listAgents()           → SubAgentInstance[]                        │
 * │  metrics()              → SupervisorSnapshot                        │
 * │  on(event, handler)     → EventEmitter                               │
 * └──────────────────────────────────────────────────────────────────────┘
 *
 * Integration with Autark's existing architecture:
 *   - Pass your LLMProvider and ToolRegistry from src/providers and src/agent/tools
 *   - The manager creates a `delegate_task` tool you can register in the main ToolRegistry
 *     so the main AgentLoop can delegate to sub-agents transparently.
 */

import { EventEmitter } from 'events';
import crypto from 'crypto';

import type {
  SubAgentConfig,
  SubAgentInstance,
  SubAgentStatus,
  SubAgentTask,
  SubAgentResult,
  SubAgentMetrics,
  SubAgentPriority,
  SubAgentEventType,
  SubAgentEvent,
  PipelineStepDef,
  PipelineResult,
  PipelineRunContext,
  ILLMProvider,
  IToolRegistry,
  IToolSpec,
  PrebuiltAgentTemplate,
} from './types.js';

import { SubAgentExecutor } from './SubAgentExecutor.js';
import { SubAgentWorker } from './worker/SubAgentWorker.js';
import { Supervisor, type SupervisorConfig, type SupervisorSnapshot } from './supervisor/Supervisor.js';
import { getPrebuiltTemplate, listPrebuiltTemplates } from './prebuilt/index.js';
import type { ISkillRegistry } from './SubAgentContext.js';

// ─────────────────────────────────────────────────────────────
// Manager Config
// ─────────────────────────────────────────────────────────────

export interface SubAgentManagerConfig {
  /** Max concurrently running foreground agents (default 5) */
  maxConcurrentAgents?: number;
  /** Max worker threads for background agents (default 3) */
  maxWorkerThreads?: number;
  /** Default priority when not specified (default 'normal') */
  defaultPriority?: SubAgentPriority;
  /** Supervisor settings */
  supervisor?: SupervisorConfig;
  /** If provided, skill IDs are resolved through this */
  skillRegistry?: ISkillRegistry;
  /** Enable verbose event logging to console */
  verbose?: boolean;
}

// ─────────────────────────────────────────────────────────────
// Priority queue helpers
// ─────────────────────────────────────────────────────────────

const PRIORITY_WEIGHT: Record<SubAgentPriority, number> = {
  critical: 4,
  high: 3,
  normal: 2,
  low: 1,
};

function priorityCompare(a: SubAgentTask, b: SubAgentTask): number {
  return PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
}

// ─────────────────────────────────────────────────────────────
// Pipeline builder (returned by manager.pipeline())
// ─────────────────────────────────────────────────────────────

class PipelineBuilder {
  private readonly steps: PipelineStepDef[] = [];
  private readonly id: string;

  constructor(
    steps: PipelineStepDef[],
    private readonly manager: SubAgentManager,
  ) {
    this.id = `pipeline_${Date.now()}`;
    this.steps = steps;
  }

  async run(input: string, variables: Record<string, unknown> = {}): Promise<PipelineResult> {
    const startMs = Date.now();
    const ctx: PipelineRunContext = {
      pipelineId: this.id,
      initialInput: input,
      stepOutputs: new Map(),
      stepResults: new Map(),
      variables,
    };

    this.manager.emit('pipeline:started', { type: 'pipeline:started', agentId: 'pipeline', data: ctx, timestamp: Date.now() });

    const allResults: SubAgentResult[] = [];

    try {
      // Separate parallel and sequential steps
      const groups = this.groupSteps(this.steps);

      let lastOutput = input;

      for (const group of groups) {
        if (group.length === 1) {
          // Sequential
          const step = group[0];

          if (step.condition && !step.condition(ctx)) {
            continue;
          }

          const stepInput = step.inputTransform
            ? step.inputTransform(lastOutput, ctx)
            : lastOutput;

          const result = await this.manager.delegate(step.agentId, stepInput, { variables: ctx.variables });
          allResults.push(result);
          ctx.stepOutputs.set(step.agentId, result.output);
          ctx.stepResults.set(step.agentId, result);
          lastOutput = result.output;
        } else {
          // Parallel group
          const eligibleSteps = group.filter((s) => !s.condition || s.condition(ctx));
          const parallelResults = await Promise.all(
            eligibleSteps.map(async (step) => {
              const stepInput = step.inputTransform
                ? step.inputTransform(lastOutput, ctx)
                : lastOutput;
              return this.manager.delegate(step.agentId, stepInput, { variables: ctx.variables });
            }),
          );

          for (let i = 0; i < eligibleSteps.length; i++) {
            const step = eligibleSteps[i];
            const result = parallelResults[i];
            ctx.stepOutputs.set(step.agentId, result.output);
            ctx.stepResults.set(step.agentId, result);
            allResults.push(result);
          }

          // For parallel groups, join outputs as numbered sections
          lastOutput = parallelResults
            .map((r, i) => `## Result from ${eligibleSteps[i].agentId}\n\n${r.output}`)
            .join('\n\n---\n\n');
        }
      }

      const pipelineResult: PipelineResult = {
        pipelineId: this.id,
        finalOutput: lastOutput,
        stepResults: allResults,
        durationMs: Date.now() - startMs,
        success: true,
      };

      this.manager.emit('pipeline:completed', {
        type: 'pipeline:completed',
        agentId: 'pipeline',
        data: pipelineResult,
        timestamp: Date.now(),
      });

      return pipelineResult;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const pipelineResult: PipelineResult = {
        pipelineId: this.id,
        finalOutput: '',
        stepResults: allResults,
        durationMs: Date.now() - startMs,
        success: false,
        error,
      };

      this.manager.emit('pipeline:failed', {
        type: 'pipeline:failed',
        agentId: 'pipeline',
        data: pipelineResult,
        timestamp: Date.now(),
      });

      return pipelineResult;
    }
  }

  /** Group steps into sequential and parallel batches */
  private groupSteps(steps: PipelineStepDef[]): PipelineStepDef[][] {
    const groups: PipelineStepDef[][] = [];
    let currentParallelGroup: PipelineStepDef[] = [];

    for (const step of steps) {
      if (step.parallel) {
        currentParallelGroup.push(step);
      } else {
        if (currentParallelGroup.length > 0) {
          groups.push(currentParallelGroup);
          currentParallelGroup = [];
        }
        groups.push([step]);
      }
    }

    if (currentParallelGroup.length > 0) {
      groups.push(currentParallelGroup);
    }

    return groups;
  }
}

// ─────────────────────────────────────────────────────────────
// SubAgentManager
// ─────────────────────────────────────────────────────────────

export class SubAgentManager extends EventEmitter {
  private readonly instances = new Map<string, SubAgentInstance>();
  private readonly results = new Map<string, SubAgentResult>();
  private readonly activeWorkers = new Map<string, SubAgentWorker>();
  private readonly pausedAgents = new Set<string>();
  private readonly cfg: Required<SubAgentManagerConfig>;
  private readonly supervisor: Supervisor;
  private activeCount = 0;

  constructor(
    private readonly provider: ILLMProvider,
    private readonly toolRegistry: IToolRegistry,
    config: SubAgentManagerConfig = {},
  ) {
    super();
    this.cfg = {
      maxConcurrentAgents: config.maxConcurrentAgents ?? 5,
      maxWorkerThreads: config.maxWorkerThreads ?? 3,
      defaultPriority: config.defaultPriority ?? 'normal',
      supervisor: config.supervisor ?? {},
      skillRegistry: config.skillRegistry ?? null as any,
      verbose: config.verbose ?? false,
    };

    this.supervisor = new Supervisor(this.instances, this.cfg.supervisor);
    this.supervisor.start();

    // Bubble supervisor events
    this.supervisor.on('stale', (id) => this.log(`warn`, `Agent ${id} appears stale`));
    this.supervisor.on('circuit_open', (id, reason) =>
      this.log('warn', `Circuit open for agent ${id}: ${reason}`),
    );
    this.supervisor.on('circuit_close', (id) => this.log('info', `Circuit reset for ${id}`));
  }

  // ──────────────────────────────────────────────────────────────
  // Spawn
  // ──────────────────────────────────────────────────────────────

  /**
   * Spawn a new sub-agent from a raw config.
   * Returns the instance immediately — no task is run yet.
   */
  spawn(config: SubAgentConfig): SubAgentInstance {
    const id = config.id ?? `agent_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    if (this.instances.has(id)) {
      throw new Error(`Agent with id "${id}" already exists`);
    }

    const instance: SubAgentInstance = {
      id,
      config: { ...config, id },
      status: 'idle',
      pendingTasks: [],
      results: [],
      createdAt: Date.now(),
      metrics: {
        tasksCompleted: 0,
        tasksFailed: 0,
        totalTokensUsed: 0,
        totalTimeMs: 0,
        totalToolCalls: 0,
        avgRoundsPerTask: 0,
      },
    };

    this.instances.set(id, instance);
    this.supervisor.watch(id);

    this.emitEvent('agent:spawned', id, { config });
    this.log('info', `Spawned agent "${config.name}" [${id}]`);

    return instance;
  }

  /**
   * Spawn from a pre-built template with optional overrides.
   * Deep-merges the template's baseConfig with your overrides.
   */
  spawnFromTemplate(
    templateId: string,
    overrides: Partial<SubAgentConfig> & { name: string },
  ): SubAgentInstance {
    const template = getPrebuiltTemplate(templateId);
    if (!template) {
      throw new Error(
        `Unknown prebuilt template: "${templateId}". ` +
        `Available: ${listPrebuiltTemplates().map((t) => t.id).join(', ')}`,
      );
    }

    const merged = this.deepMergeConfig(template.baseConfig, overrides);
    return this.spawn({ ...merged, prebuiltId: template.id as any, name: overrides.name ?? template.name });
  }

  // ──────────────────────────────────────────────────────────────
  // Delegate — foreground (blocking)
  // ──────────────────────────────────────────────────────────────

  /**
   * Run a task on a spawned agent in the current thread.
   * Awaiting this blocks until the task completes.
   */
  async delegate(
    agentId: string,
    input: string,
    options: {
      variables?: Record<string, unknown>;
      priority?: SubAgentPriority;
      parentTaskId?: string;
      parentAgentId?: string;
      chatId?: string;
      channel?: string;
    } = {},
  ): Promise<SubAgentResult> {
    const instance = this.requireInstance(agentId);

    if (this.supervisor.isCircuitOpen(agentId)) {
      throw new Error(`Circuit breaker is open for agent "${agentId}" — too many recent failures`);
    }

    if (this.pausedAgents.has(agentId)) {
      // Queue the task; it will be picked up when resumed
      const task = this.buildTask(agentId, input, options);
      instance.pendingTasks.push(task);
      instance.pendingTasks.sort(priorityCompare);
      this.emitEvent('task:queued', agentId, { task });
      return new Promise<SubAgentResult>((resolve, reject) => {
        // Store resolver to call when agent is resumed
        (task as any).__resolve = resolve;
        (task as any).__reject = reject;
      });
    }

    const task = this.buildTask(agentId, input, options);
    return this.executeTask(instance, task);
  }

  // ──────────────────────────────────────────────────────────────
  // Delegate — background (non-blocking, worker thread)
  // ──────────────────────────────────────────────────────────────

  /**
   * Run a task in a background worker_thread.
   * Returns a taskId immediately; listen to 'task:completed' event for result.
   */
  delegateBackground(
    agentId: string,
    input: string,
    options: {
      variables?: Record<string, unknown>;
      priority?: SubAgentPriority;
      chatId?: string;
      channel?: string;
    } = {},
  ): string {
    const instance = this.requireInstance(agentId);

    if (this.supervisor.isCircuitOpen(agentId)) {
      throw new Error(`Circuit breaker is open for agent "${agentId}"`);
    }

    const task = this.buildTask(agentId, input, options);
    this.emitEvent('task:queued', agentId, { task });

    // Fire and forget — result delivered via event
    this.executeBackgroundTask(instance, task).catch((err) => {
      this.log('error', `Background task ${task.id} failed: ${err.message}`);
    });

    return task.id;
  }

  // ──────────────────────────────────────────────────────────────
  // Pipeline builder
  // ──────────────────────────────────────────────────────────────

  /**
   * Create a multi-step pipeline that chains agents.
   *
   * @example
   * const result = await manager
   *   .pipeline([
   *     { agentId: 'researcher_1' },
   *     { agentId: 'analyst_1', parallel: false },
   *     { agentId: 'doc_writer_1', inputTransform: (prev) => `Summarise this for docs:\n${prev}` },
   *   ])
   *   .run('Research the latest React 19 features');
   */
  pipeline(steps: PipelineStepDef[]): PipelineBuilder {
    // Validate all step agents exist
    for (const step of steps) {
      this.requireInstance(step.agentId);
    }
    return new PipelineBuilder(steps, this);
  }

  // ──────────────────────────────────────────────────────────────
  // Lifecycle control
  // ──────────────────────────────────────────────────────────────

  /**
   * Stop a running agent and release its resources.
   * In-flight tasks are cancelled gracefully.
   */
  kill(agentId: string): void {
    const instance = this.instances.get(agentId);
    if (!instance) return;

    // Cancel worker thread if running in background
    const worker = this.activeWorkers.get(agentId);
    if (worker) {
      worker.cancel();
      this.activeWorkers.delete(agentId);
    }

    instance.status = 'terminated';
    instance.pendingTasks = [];
    this.supervisor.unwatch(agentId);
    this.emitEvent('agent:terminated', agentId, {});
    this.log('info', `Killed agent ${agentId}`);
  }

  /**
   * Remove a terminated/completed agent from the registry.
   */
  remove(agentId: string): void {
    this.kill(agentId);
    this.instances.delete(agentId);
  }

  /**
   * Pause: queues new tasks but stops executing them.
   * Current in-flight task continues to completion.
   */
  pause(agentId: string): void {
    this.requireInstance(agentId);
    this.pausedAgents.add(agentId);
    this.log('info', `Paused agent ${agentId}`);
  }

  /**
   * Resume: flush the pending task queue.
   */
  async resume(agentId: string): Promise<void> {
    const instance = this.requireInstance(agentId);
    this.pausedAgents.delete(agentId);
    this.log('info', `Resumed agent ${agentId}`);

    // Drain pending queue
    const pending = [...instance.pendingTasks].sort(priorityCompare);
    instance.pendingTasks = [];

    for (const task of pending) {
      const { __resolve, __reject } = task as any;
      if (__resolve) {
        try {
          const result = await this.executeTask(instance, task);
          __resolve(result);
        } catch (err) {
          if (__reject) __reject(err);
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Querying
  // ──────────────────────────────────────────────────────────────

  getStatus(agentId: string): SubAgentStatus {
    return this.requireInstance(agentId).status;
  }

  getInstance(agentId: string): SubAgentInstance | undefined {
    return this.instances.get(agentId);
  }

  getResult(taskId: string): SubAgentResult | undefined {
    return this.results.get(taskId);
  }

  listAgents(): SubAgentInstance[] {
    return [...this.instances.values()];
  }

  listPrebuiltTemplates(): PrebuiltAgentTemplate[] {
    return listPrebuiltTemplates();
  }

  metrics(): SupervisorSnapshot {
    return this.supervisor.snapshot();
  }

  // ──────────────────────────────────────────────────────────────
  // Built-in delegate_task tool (register into main ToolRegistry)
  // ──────────────────────────────────────────────────────────────

  /**
   * Returns an IToolSpec that the main AgentLoop can register.
   * This allows the main agent to call: delegate_task({ agent_type, task, [variables] })
   *
   * @example
   * toolRegistry.register(manager.getDelegateTaskTool());
   */
  getDelegateTaskTool(contextProvider?: () => { chatId: string; channel: string } | null): IToolSpec {
    const manager = this;
    return {
      name: 'delegate_task',
      description:
        'Delegate a task to a specialized sub-agent. Use this instead of doing complex work yourself.',
      parameters: {
        type: 'object',
        properties: {
          agent_type: {
            type: 'string',
            enum: listPrebuiltTemplates().map((t) => t.id),
            description: 'The type of specialist agent to use.',
          },
          task: {
            type: 'string',
            description: 'The detailed task description for the sub-agent.',
          },
          variables: {
            type: 'object',
            description: 'Optional key-value context to inject into the agent\'s working memory.',
            additionalProperties: true,
          },
          agent_name: {
            type: 'string',
            description: 'Optional label for this agent instance (auto-generated if omitted).',
          },
        },
        required: ['agent_type', 'task'],
      },
      dangerous: false,
      async execute(args: unknown) {
        const { agent_type, task, variables, agent_name } = args as {
          agent_type: string;
          task: string;
          variables?: Record<string, unknown>;
          agent_name?: string;
        };

        const instance = manager.spawnFromTemplate(agent_type, {
          name: agent_name ?? `${agent_type}_${Date.now()}`,
        });

        const ctx = contextProvider ? contextProvider() : null;
        const result = await manager.delegate(instance.id, task, {
          variables,
          chatId: ctx?.chatId,
          channel: ctx?.channel,
        });

        // Clean up ephemeral instances after delegation
        manager.remove(instance.id);

        if (!result.success) {
          throw new Error(`Sub-agent "${agent_type}" failed: ${result.error ?? 'unknown error'}`);
        }

        return result.output;
      },
    };
  }

  // ──────────────────────────────────────────────────────────────
  // EventEmitter typed helpers
  // ──────────────────────────────────────────────────────────────

  onEvent<T = unknown>(type: SubAgentEventType, handler: (event: SubAgentEvent<T>) => void): this {
    return this.on(type, handler);
  }

  emitEvent<T = unknown>(type: SubAgentEventType, agentId: string, data: T, taskId?: string): void {
    const event: SubAgentEvent<T> = { type, agentId, taskId, data, timestamp: Date.now() };
    
    // Attempt to enrich event with context if taskId or data has task info
    const instance = this.instances.get(agentId);
    let task: any = null;
    if (instance) {
      if (instance.currentTask && instance.currentTask.id === taskId) {
        task = instance.currentTask;
      } else {
        task = instance.pendingTasks.find(t => t.id === taskId);
      }
    }
    
    if (task) {
      if (task._chatId) (event as any)._chatId = task._chatId;
      if (task._channel) (event as any)._channel = task._channel;
    } else if (data && typeof data === 'object') {
      const dataTask = (data as any).task;
      if (dataTask) {
        if (dataTask._chatId) (event as any)._chatId = dataTask._chatId;
        if (dataTask._channel) (event as any)._channel = dataTask._channel;
      }
    }

    this.emit(type, event);
    if (this.cfg.verbose) {
      this.log('debug', `[event] ${type} agent=${agentId}${taskId ? ` task=${taskId}` : ''}`);
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Shutdown
  // ──────────────────────────────────────────────────────────────

  async shutdown(): Promise<void> {
    this.supervisor.stop();
    const agentIds = [...this.instances.keys()];
    for (const id of agentIds) {
      this.kill(id);
    }
    this.log('info', 'SubAgentManager shut down');
  }

  // ──────────────────────────────────────────────────────────────
  // Private: core execution
  // ──────────────────────────────────────────────────────────────

  private async executeTask(instance: SubAgentInstance, task: SubAgentTask): Promise<SubAgentResult> {
    if (this.activeCount >= this.cfg.maxConcurrentAgents) {
      // Queue with priority ordering instead of rejecting
      instance.pendingTasks.push(task);
      instance.pendingTasks.sort(priorityCompare);
      this.emitEvent('task:queued', instance.id, { task }, task.id);

      return new Promise<SubAgentResult>((resolve, reject) => {
        (task as any).__resolve = resolve;
        (task as any).__reject = reject;
      });
    }

    return this.doExecuteTask(instance, task);
  }

  private async doExecuteTask(instance: SubAgentInstance, task: SubAgentTask): Promise<SubAgentResult> {
    this.activeCount++;
    instance.status = 'running';
    instance.currentTask = task;
    task.startedAt = Date.now();
    instance.lastActiveAt = Date.now();

    this.emitEvent('agent:started', instance.id, { task }, task.id);
    this.emitEvent('task:started', instance.id, { task }, task.id);

    const config = instance.config;
    const retry = config.retry ?? { maxAttempts: 1, delayMs: 0 };
    let lastResult: SubAgentResult | undefined;

    for (let attempt = 0; attempt <= retry.maxAttempts; attempt++) {
      if (attempt > 0) {
        const backoff = retry.delayMs * Math.pow(retry.backoffMultiplier ?? 2, attempt - 1);
        await sleep(backoff);
        this.emitEvent('agent:started', instance.id, { attempt }, task.id);
      }

      try {
        const executor = new SubAgentExecutor(
          config,
          this.provider,
          this.toolRegistry,
          this.cfg.skillRegistry,
        );

        // Forward executor events as manager events
        executor.on('tool_call', (callId, tool, args) => {
          instance.lastActiveAt = Date.now();
          this.emitEvent('tool:call', instance.id, { callId, tool, args }, task.id);
        });

        executor.on('tool_result', (callId, tool, result, success) => {
          this.emitEvent('tool:result', instance.id, { callId, tool, result, success }, task.id);
        });

        executor.on('approval_request', (callId, tool, args) => {
          this.emitEvent('approval:request', instance.id, { callId, tool, args }, task.id);
        });

        const result = await executor.run({ ...task, attemptNumber: attempt });
        lastResult = result;

        if (result.success) break;

        const shouldRetry = (retry.retryOn ?? ['failed', 'timeout']).includes(result.status);
        if (!shouldRetry || attempt >= retry.maxAttempts) break;

        this.log('warn', `Task ${task.id} attempt ${attempt + 1} failed (${result.status}), retrying...`);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        lastResult = this.buildErrorResult(task, instance, error);
        if (attempt >= retry.maxAttempts) break;
      }
    }

    const result = lastResult!;
    this.activeCount--;
    this.results.set(task.id, result);
    instance.results.push(result);
    instance.currentTask = undefined;
    instance.lastActiveAt = Date.now();

    // Update metrics
    this.updateMetrics(instance, result);

    if (result.success) {
      instance.status = 'completed';
      this.supervisor.recordSuccess(instance.id);
      this.emitEvent('agent:completed', instance.id, { result }, task.id);
      this.emitEvent('task:completed', instance.id, { result }, task.id);
    } else {
      instance.status = 'failed';
      instance.metrics.lastError = result.error;
      this.supervisor.recordFailure(instance.id);
      this.emitEvent('agent:failed', instance.id, { result }, task.id);
      this.emitEvent('task:failed', instance.id, { result }, task.id);
    }

    // Drain next pending task if any
    if (instance.pendingTasks.length > 0) {
      instance.pendingTasks.sort(priorityCompare);
      const next = instance.pendingTasks.shift()!;
      // Async drain — don't block caller
      this.doExecuteTask(instance, next).then((r) => {
        const { __resolve } = next as any;
        if (__resolve) __resolve(r);
      }).catch((e) => {
        const { __reject } = next as any;
        if (__reject) __reject(e);
      });
    }

    return result;
  }

  private async executeBackgroundTask(instance: SubAgentInstance, task: SubAgentTask): Promise<void> {
    if (this.activeWorkers.size >= this.cfg.maxWorkerThreads) {
      throw new Error(`Max worker thread limit (${this.cfg.maxWorkerThreads}) reached`);
    }

    instance.status = 'running';
    task.startedAt = Date.now();
    instance.lastActiveAt = Date.now();
    this.emitEvent('task:started', instance.id, { task, background: true }, task.id);

    const worker = new SubAgentWorker(this.provider, this.toolRegistry, this.cfg.skillRegistry);
    this.activeWorkers.set(instance.id, worker);

    // Forward worker events
    worker.on('progress', (_taskId: string, data: unknown) => {
      instance.lastActiveAt = Date.now();
      this.emitEvent('task:started', instance.id, data, task.id);
    });

    worker.on('tool_call', (_taskId: string, data: unknown) => {
      this.emitEvent('tool:call', instance.id, data, task.id);
    });

    worker.on('approval_request', (_taskId: string, data: unknown) => {
      this.emitEvent('approval:request', instance.id, data, task.id);
    });

    try {
      const result = await worker.run(task, instance.config);
      this.activeWorkers.delete(instance.id);
      this.results.set(task.id, result);
      instance.results.push(result);
      instance.lastActiveAt = Date.now();
      this.updateMetrics(instance, result);

      if (result.success) {
        instance.status = 'completed';
        this.supervisor.recordSuccess(instance.id);
        this.emitEvent('task:completed', instance.id, { result }, task.id);
        this.emitEvent('agent:completed', instance.id, { result }, task.id);
      } else {
        instance.status = 'failed';
        this.supervisor.recordFailure(instance.id);
        this.emitEvent('task:failed', instance.id, { result }, task.id);
      }
    } catch (err) {
      this.activeWorkers.delete(instance.id);
      const error = err instanceof Error ? err : new Error(String(err));
      const result = this.buildErrorResult(task, instance, error);
      this.results.set(task.id, result);
      instance.status = 'failed';
      this.supervisor.recordFailure(instance.id);
      this.emitEvent('task:failed', instance.id, { result, error: error.message }, task.id);
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Private utilities
  // ──────────────────────────────────────────────────────────────

  private buildTask(
    agentId: string,
    input: string,
    options: {
      variables?: Record<string, unknown>;
      priority?: SubAgentPriority;
      parentTaskId?: string;
      parentAgentId?: string;
      chatId?: string;
      channel?: string;
    },
  ): SubAgentTask {
    const task: SubAgentTask = {
      id: `task_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      agentId,
      input,
      variables: options.variables,
      parentTaskId: options.parentTaskId,
      parentAgentId: options.parentAgentId,
      priority: options.priority ?? this.cfg.defaultPriority,
      createdAt: Date.now(),
      attemptNumber: 0,
    };
    if (options.chatId) (task as any)._chatId = options.chatId;
    if (options.channel) (task as any)._channel = options.channel;
    return task;
  }

  private buildErrorResult(task: SubAgentTask, instance: SubAgentInstance, error: Error): SubAgentResult {
    return {
      taskId: task.id,
      agentId: instance.id,
      agentName: instance.config.name,
      output: '',
      toolCalls: [],
      rounds: 0,
      tokensUsed: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      durationMs: task.startedAt ? Date.now() - task.startedAt : 0,
      success: false,
      status: 'failed',
      error: error.message,
      messages: [],
    };
  }

  private updateMetrics(instance: SubAgentInstance, result: SubAgentResult): void {
    const m = instance.metrics;
    if (result.success) {
      m.tasksCompleted++;
      const totalTasks = m.tasksCompleted;
      m.avgRoundsPerTask = (m.avgRoundsPerTask * (totalTasks - 1) + result.rounds) / totalTasks;
    } else {
      m.tasksFailed++;
    }
    m.totalTokensUsed += result.tokensUsed.totalTokens;
    m.totalTimeMs += result.durationMs;
    m.totalToolCalls += result.toolCalls.length;
  }

  private requireInstance(agentId: string): SubAgentInstance {
    const instance = this.instances.get(agentId);
    if (!instance) throw new Error(`Agent "${agentId}" not found. Did you call spawn() first?`);
    return instance;
  }

  private deepMergeConfig(
    base: Omit<SubAgentConfig, 'name' | 'id'>,
    overrides: Partial<SubAgentConfig>,
  ): Omit<SubAgentConfig, 'name' | 'id'> {
    return {
      ...base,
      ...overrides,
      tools: { ...(base.tools ?? {}), ...(overrides.tools ?? {}) },
      limits: { ...(base.limits ?? {}), ...(overrides.limits ?? {}) },
      memory: { ...(base.memory ?? {}), ...(overrides.memory ?? {}) },
      tags: [...(base.tags ?? []), ...(overrides.tags ?? [])],
      hooks: { ...(base.hooks ?? {}), ...(overrides.hooks ?? {}) },
      metadata: { ...(base.metadata ?? {}), ...(overrides.metadata ?? {}) },
    };
  }

  private log(level: 'debug' | 'info' | 'warn' | 'error', msg: string): void {
    const prefix = '[SubAgentManager]';
    if (level === 'error') console.error(prefix, msg);
    else if (level === 'warn') console.warn(prefix, msg);
    else if (this.cfg.verbose) console.log(`[${level.toUpperCase()}]`, prefix, msg);
  }
}

// ─────────────────────────────────────────────────────────────
// Utility
// ─────────────────────────────────────────────────────────────
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
