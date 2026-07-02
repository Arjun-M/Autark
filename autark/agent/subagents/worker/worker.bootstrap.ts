/**
 * worker.bootstrap.ts
 *
 * Entry point for the Node.js worker_thread that runs a sub-agent task.
 *
 * This file is loaded by SubAgentWorker via:
 *   new Worker('./worker.bootstrap.js', { workerData })
 *
 * It runs in a fully isolated V8 context:
 *   - Environment variables are inherited (so API keys are available)
 *   - No shared memory with the main thread
 *   - Communicates via parentPort.postMessage / parentPort.on('message')
 *
 * SECURITY NOTE: This worker creates its own provider and ToolRegistry
 * instances. The tool list passed via workerData is a serialised allow-list;
 * dangerous tools are only loaded if dangerousAllowed=true in the policy.
 */

import { parentPort, workerData } from 'worker_threads';
import type { WorkerInboundMessage, WorkerOutboundMessage } from '../types.js';
import { OpenaiProvider } from '../../../providers/openai.js';

// ─────────────────────────────────────────────────────────────
// Bootstrap state
// ─────────────────────────────────────────────────────────────
let cancelled = false;

// ─────────────────────────────────────────────────────────────
// Utility: post message to main thread
// ─────────────────────────────────────────────────────────────
function post(msg: WorkerOutboundMessage): void {
  parentPort?.postMessage(msg);
}

// ─────────────────────────────────────────────────────────────
// Build an OpenAI-compatible provider using serialised config.
// API keys are read from environment variables inside the worker.
// ─────────────────────────────────────────────────────────────
function buildProvider(cfg: NonNullable<WorkerInboundMessage['providerConfig']>): import('../../../providers/base.js').BaseProvider {
  const provider = new OpenaiProvider({
    apiKey: process.env.AI_API_KEY || undefined,
    apiBase: process.env.AI_BASE_URL || undefined,
    model: cfg.model,
  });
  provider.setModel(cfg.model, cfg.maxTokens);
  provider.setTemperature(cfg.temperature);
  return provider;
}

// ─────────────────────────────────────────────────────────────
// Build a minimal ToolRegistry from serialised tool specs
// ─────────────────────────────────────────────────────────────
async function buildToolRegistry(
  specs: NonNullable<WorkerInboundMessage['toolSpecs']>,
  workspacePath?: string,
  useIsolatedVM?: boolean,
): Promise<import('../types.js').IToolRegistry> {
  const { ToolRegistry } = await import('../../tools/registry.js');
  const { registerFileTools } = await import('../../tools/index.js');

  const registry = new ToolRegistry();
  const workspace = workspacePath || process.cwd();
  registerFileTools(registry, workspace, undefined, useIsolatedVM);

  const toolMap = new Map<string, import('../types.js').IToolSpec>();

  for (const spec of specs) {
    const registered = registry.get(spec.name);
    if (registered) {
      toolMap.set(spec.name, registered);
    } else {
      toolMap.set(spec.name, {
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters,
        dangerous: spec.dangerous,
        execute: async () => `Tool ${spec.name} not available in worker`,
      });
    }
  }

  return {
    get(name: string) { return toolMap.get(name); },
    getAll() { return [...toolMap.values()]; },
    async execute(name: string, args: unknown) {
      const tool = toolMap.get(name);
      if (!tool) throw new Error(`Tool not found: ${name}`);
      return tool.execute(args);
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Build a minimal SkillRegistry from serialised skills
// ─────────────────────────────────────────────────────────────
function buildSkillRegistry(
  skills: Array<{ id: string; name: string; content: string }>,
): import('../SubAgentContext.js').ISkillRegistry {
  const map = new Map(skills.map(s => [s.id, { name: s.name, content: s.content }]));
  return {
    getSkill(id: string) {
      return map.get(id);
    }
  };
}

// ─────────────────────────────────────────────────────────────
// Main execution function
// ─────────────────────────────────────────────────────────────
async function executeTask(msg: WorkerInboundMessage): Promise<void> {
  const { task, agentConfig, providerConfig, toolSpecs, skillsData } = msg;

  if (!task || !agentConfig || !providerConfig || !toolSpecs) {
    post({ type: 'error', taskId: task?.id ?? 'unknown', data: 'Invalid worker message: missing required fields' });
    return;
  }

  post({ type: 'progress', taskId: task.id, data: { stage: 'initializing' } });

  const provider = buildProvider(providerConfig);
  const workspacePath = (agentConfig.metadata?.isolatedWorkspacePath as string) || process.cwd();
  const toolRegistry = await buildToolRegistry(toolSpecs, workspacePath, agentConfig.tools?.useIsolatedTerminal);
  const skillRegistry = buildSkillRegistry(skillsData || []);

  // Dynamically import the executor from the same package
  const { SubAgentExecutor } = await import('../SubAgentExecutor.js');

  const executor = new SubAgentExecutor(agentConfig, provider, toolRegistry, skillRegistry);

  // Forward events to main thread
  executor.on('round', (round: number) => {
    if (cancelled) return;
    post({ type: 'progress', taskId: task.id, data: { stage: 'round', round } });
  });

  executor.on('tool_call', (callId: string, tool: string, args: unknown) => {
    if (cancelled) return;
    post({ type: 'tool_call', taskId: task.id, data: { callId, tool, args } });
  });

  executor.on('approval_request', (callId: string, tool: string, args: unknown) => {
    post({ type: 'approval_request', taskId: task.id, data: { callId, tool, args } });
  });

  executor.on('error', (error: Error) => {
    post({ type: 'error', taskId: task.id, data: error.message });
  });

  executor.on('timeout', () => {
    post({ type: 'error', taskId: task.id, data: 'Task timed out in worker thread' });
  });

  // Intercept approval requests: forward to main thread and wait
  // (simplified: in full implementation, use a SharedArrayBuffer mutex)
  const originalHook = agentConfig.hooks?.onApprovalRequest;
  if (!originalHook) {
    // In worker mode, default to deny dangerous tools unless explicitly allowed
    if (!agentConfig.hooks) agentConfig.hooks = {};
    agentConfig.hooks.onApprovalRequest = async () => {
      return agentConfig.tools?.dangerousAllowed ?? false;
    };
  }

  try {
    const result = await executor.run(task);
    post({ type: 'result', taskId: task.id, data: result });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    post({ type: 'error', taskId: task.id, data: message });
  }
}

// ─────────────────────────────────────────────────────────────
// Message handler
// ─────────────────────────────────────────────────────────────
parentPort?.on('message', (msg: WorkerInboundMessage) => {
  if (msg.type === 'cancel') {
    cancelled = true;
    process.exit(0);
  }

  if (msg.type === 'execute') {
    executeTask(msg).catch((err) => {
      post({ type: 'error', taskId: msg.task?.id ?? 'unknown', data: String(err) });
    });
  }
});

// Signal ready
post({ type: 'ready', taskId: '', data: null });
