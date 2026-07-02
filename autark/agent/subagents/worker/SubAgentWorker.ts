/**
 * SubAgentWorker
 *
 * Wraps a Node.js `worker_thread` that executes one sub-agent task.
 * Provides:
 *   - Promise-based task execution
 *   - EventEmitter for progress / tool_call streaming
 *   - Graceful cancellation (SIGTERM → force-kill after grace period)
 *   - Auto-cleanup on completion
 */

import { Worker } from 'worker_threads';
import { EventEmitter } from 'events';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  SubAgentTask,
  SubAgentConfig,
  SubAgentResult,
  WorkerInboundMessage,
  WorkerOutboundMessage,
  IToolRegistry,
  ILLMProvider,
} from '../types.js';
import type { ISkillRegistry } from '../SubAgentContext.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOOTSTRAP_PATH = path.resolve(__dirname, 'worker.bootstrap.js');

// Grace period before force-kill after cancel()
const KILL_GRACE_MS = 3_000;

// ─────────────────────────────────────────────────────────────
// SubAgentWorker
// ─────────────────────────────────────────────────────────────
export class SubAgentWorker extends EventEmitter {
  private worker: Worker | null = null;
  private _isRunning = false;
  private killTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly provider: ILLMProvider,
    private readonly toolRegistry: IToolRegistry,
    private readonly skillRegistry?: ISkillRegistry | null,
  ) {
    super();
  }

  get isRunning(): boolean {
    return this._isRunning;
  }

  // ─────────────────────────────────────────────────────────────
  // run() — returns a Promise that resolves with the final result
  // ─────────────────────────────────────────────────────────────
  run(task: SubAgentTask, config: SubAgentConfig): Promise<SubAgentResult> {
    if (this._isRunning) {
      return Promise.reject(new Error('Worker is already running a task'));
    }

    return new Promise((resolve, reject) => {
      this._isRunning = true;

      // Serialise the tool specs (functions can't cross thread boundaries)
      const toolSpecs = this.toolRegistry
        .getAll()
        .map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
          dangerous: t.dangerous ?? false,
        }));

      const providerConfig: WorkerInboundMessage['providerConfig'] = {
        providerType: process.env.AI_PROVIDER ?? 'openai',
        model: config.model ?? this.provider.model,
        maxTokens: config.maxTokens ?? this.provider.maxTokens,
        temperature: config.temperature ?? this.provider.temperature,
      };

      // Strip non-serialisable hooks before sending to worker
      const serialisableConfig = this.stripHooks(config);

      this.worker = new Worker(BOOTSTRAP_PATH, {
        // Pass env vars so the worker can read API keys
        env: { ...process.env } as any,
      });

      // ── Worker ready ───────────────────────────────────────────
      let readyReceived = false;

      this.worker.on('message', (msg: WorkerOutboundMessage) => {
        if (msg.type === 'ready' && !readyReceived) {
          readyReceived = true;

          // Resolve skills if registry is available
          const skillsData: WorkerInboundMessage['skillsData'] = [];
          if (this.skillRegistry && config.skills && config.skills.length > 0) {
            for (const id of config.skills) {
              const skill = this.skillRegistry.getSkill(id);
              if (skill) {
                skillsData.push({ id, name: skill.name, content: skill.content });
              }
            }
          }

          // Send the task once the worker signals it's initialised
          const inbound: WorkerInboundMessage = {
            type: 'execute',
            task,
            agentConfig: serialisableConfig,
            providerConfig,
            toolSpecs,
            skillsData,
          };
          this.worker!.postMessage(inbound);
          return;
        }

        switch (msg.type) {
          case 'result':
            this._isRunning = false;
            clearTimeout(this.killTimer);
            this.terminateWorker();
            resolve(msg.data as SubAgentResult);
            break;

          case 'error':
            this._isRunning = false;
            clearTimeout(this.killTimer);
            this.terminateWorker();
            reject(new Error(String(msg.data)));
            break;

          case 'progress':
            this.emit('progress', msg.taskId, msg.data);
            break;

          case 'tool_call':
            this.emit('tool_call', msg.taskId, msg.data);
            break;

          case 'approval_request':
            this.emit('approval_request', msg.taskId, msg.data);
            break;
        }
      });

      this.worker.on('error', (err) => {
        this._isRunning = false;
        this.terminateWorker();
        reject(err);
      });

      this.worker.on('exit', (code) => {
        this._isRunning = false;
        if (code !== 0 && code !== null) {
          reject(new Error(`Worker exited with code ${code}`));
        }
      });
    });
  }

  // ─────────────────────────────────────────────────────────────
  // cancel() — graceful stop
  // ─────────────────────────────────────────────────────────────
  cancel(): void {
    if (!this.worker || !this._isRunning) return;

    this.worker.postMessage({ type: 'cancel' } satisfies WorkerInboundMessage);

    // Force-kill if the worker doesn't exit cleanly
    this.killTimer = setTimeout(() => {
      this.terminateWorker();
    }, KILL_GRACE_MS);
  }

  private terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate().catch(() => {});
      this.worker = null;
    }
  }

  /**
   * Strip non-serialisable fields (functions, class instances) from config
   * before crossing the thread boundary via postMessage.
   */
  private stripHooks(config: SubAgentConfig): SubAgentConfig {
    const { hooks: _hooks, ...rest } = config;
    return { ...rest, hooks: undefined };
  }
}
