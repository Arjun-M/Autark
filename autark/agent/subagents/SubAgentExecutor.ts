/**
 * SubAgentExecutor
 *
 * Runs the agent loop for a single task:
 *   1. Build context (system prompt + memory + skills)
 *   2. Call LLM
 *   3. Parse response — detect tool_calls
 *   4. Execute tool calls (parallel by default)
 *   5. Handle approval gates for dangerous tools
 *   6. Loop until: no tool calls | maxRounds | error | timeout
 *   7. Return SubAgentResult
 *
 * This is intentionally side-effect-free: it receives all dependencies
 * as constructor arguments, making it usable both in the main thread
 * and inside a worker_thread.
 */

import { EventEmitter } from 'events';
import type {
  SubAgentConfig,
  SubAgentTask,
  SubAgentResult,
  SubAgentStatus,
  ChatMessage,
  ToolCall,
  ToolCallRecord,
  TokenUsage,
  ILLMProvider,
  IToolRegistry,
  IToolSpec,
  SubAgentHooks,
} from './types.js';
import {
  SubAgentContext,
  SkillLoader,
  filterTools,
  toToolDefinitions,
  type ISkillRegistry,
} from './SubAgentContext.js';
import { createIsolatedTerminalTool } from '../../isolate/IsolateToolAdapter.js';

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────
const DEFAULT_MAX_ROUNDS = 20;
const DEFAULT_MAX_TOOL_CALLS = 50;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000; // 5 min

// ─────────────────────────────────────────────────────────────
// ExecutorEvents — allows the manager/supervisor to listen
// ─────────────────────────────────────────────────────────────
export interface ExecutorEvents {
  round: [round: number, messages: ChatMessage[]];
  tool_call: [callId: string, tool: string, args: unknown];
  tool_result: [callId: string, tool: string, result: unknown, success: boolean];
  approval_request: [callId: string, tool: string, args: unknown];
  token: [token: string]; // streaming
  complete: [result: SubAgentResult];
  error: [error: Error];
  timeout: [];
}

// ─────────────────────────────────────────────────────────────
// SubAgentExecutor
// ─────────────────────────────────────────────────────────────
export class SubAgentExecutor extends EventEmitter {
  private aborted = false;
  private timeoutHandle?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly config: SubAgentConfig,
    private readonly provider: ILLMProvider,
    private readonly toolRegistry: IToolRegistry,
    private readonly skillRegistry: ISkillRegistry | null = null,
  ) {
    super();
  }

  // ─────────────────────────────────────────────────────────────
  // Public API
  // ─────────────────────────────────────────────────────────────

  async run(task: SubAgentTask): Promise<SubAgentResult> {
    const startMs = Date.now();
    const ctx = this.buildContext(task);
    const effectiveTools = this.resolveTools();

    const usage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    const toolCallRecords: ToolCallRecord[] = [];
    let rounds = 0;
    let finalOutput = '';
    let status: SubAgentStatus = 'running';
    let lastError: string | undefined;

    // ── Setup timeout ───────────────────────────────────────────
    const timeoutMs = this.config.limits?.maxTimeMs ?? DEFAULT_TIMEOUT_MS;
    this.timeoutHandle = setTimeout(() => {
      this.aborted = true;
      this.emit('timeout');
    }, timeoutMs);

    // ── Fire onStart hook ───────────────────────────────────────
    await this.safeHook('onStart', { agentId: task.agentId, agentName: this.config.name, taskId: task.id });

    // ── Initial user message ────────────────────────────────────
    ctx.addMessage({ role: 'user', content: this.buildUserMessage(task) });

    const maxRounds = this.config.limits?.maxRounds ?? DEFAULT_MAX_ROUNDS;
    const maxToolCalls = this.config.limits?.maxToolCalls ?? this.config.tools?.maxCalls ?? DEFAULT_MAX_TOOL_CALLS;

    // ─────────────────────────────────────────────────────────────
    // Main execution loop
    // ─────────────────────────────────────────────────────────────
    try {
      while (rounds < maxRounds && !this.aborted) {
        rounds++;

        const messages = ctx.getMessages(this.config.systemPrompt);

        await this.safeHook('onRound', {
          agentId: task.agentId,
          agentName: this.config.name,
          taskId: task.id,
          round: rounds,
          messages,
        });

        this.emit('round', rounds, messages);

        // ── Check token budget ───────────────────────────────────
        if (
          this.config.limits?.maxTokensTotal &&
          usage.totalTokens >= this.config.limits.maxTokensTotal
        ) {
          finalOutput = '[Token budget exhausted. Stopping early.]';
          status = 'completed';
          break;
        }

        // ── Call LLM ─────────────────────────────────────────────
        const completion = await this.provider.complete({
          messages,
          tools: effectiveTools.length > 0 ? toToolDefinitions(effectiveTools) : undefined,
          model: this.config.model ?? this.provider.model,
          max_tokens: this.config.maxTokens ?? this.provider.maxTokens,
          temperature: this.config.temperature ?? this.provider.temperature,
          top_p: this.config.topP,
        });

        // Track usage
        usage.promptTokens += completion.usage.prompt_tokens;
        usage.completionTokens += completion.usage.completion_tokens;
        usage.totalTokens = usage.promptTokens + usage.completionTokens;
        ctx.trackTokens(completion.usage.prompt_tokens, completion.usage.completion_tokens);

        const assistantMsg = completion.message;
        ctx.addMessage(assistantMsg);

        // ── No tool calls → we're done ────────────────────────────
        if (
          completion.finish_reason === 'stop' ||
          !assistantMsg.tool_calls ||
          assistantMsg.tool_calls.length === 0
        ) {
          finalOutput = assistantMsg.content ?? '';
          status = 'completed';
          break;
        }

        // ── Execute tool calls ────────────────────────────────────
        if (toolCallRecords.length >= maxToolCalls) {
          ctx.addMessage({
            role: 'user',
            content: `[Tool call limit (${maxToolCalls}) reached. Please provide your final answer now.]`,
          });
          continue;
        }

        const toolResults = await this.executeToolCalls(
          assistantMsg.tool_calls,
          task,
          effectiveTools,
          toolCallRecords,
        );

        // Add all tool result messages in one go
        for (const tr of toolResults) {
          ctx.addMessage(tr);
        }
      }

      // Loop ended without explicit break
      if (rounds >= maxRounds && status !== 'completed') {
        finalOutput = ctx.getMessages(this.config.systemPrompt).reverse()
          .find((m) => m.role === 'assistant')?.content ?? '[Max rounds reached without final answer]';
        status = 'completed';
      }

      if (this.aborted && status !== 'completed') {
        status = 'timeout';
        finalOutput = '[Task timed out]';
        lastError = 'Execution timed out';
      }
    } catch (err: unknown) {
      status = 'failed';
      const error = err instanceof Error ? err : new Error(String(err));
      lastError = error.message;
      finalOutput = '';
      this.emit('error', error);
      await this.safeHook('onError', {
        agentId: task.agentId,
        agentName: this.config.name,
        taskId: task.id,
        error,
      });
    } finally {
      clearTimeout(this.timeoutHandle);
    }

    // ── Parse structured output ───────────────────────────────────
    let structuredOutput: unknown = undefined;
    if (this.config.outputSchema && finalOutput) {
      try {
        const cleaned = finalOutput.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        structuredOutput = JSON.parse(cleaned);
      } catch {
        // Best-effort; don't fail the whole task
      }
    }

    // ── Estimate cost (GPT-4o rates as baseline) ─────────────────
    usage.estimatedCostUsd = (usage.promptTokens * 0.000005) + (usage.completionTokens * 0.000015);

    const result: SubAgentResult = {
      taskId: task.id,
      agentId: task.agentId,
      agentName: this.config.name,
      output: finalOutput,
      structuredOutput,
      toolCalls: toolCallRecords,
      rounds,
      tokensUsed: usage,
      durationMs: Date.now() - startMs,
      success: status === 'completed',
      status,
      error: lastError,
      messages: ctx.getMessages(this.config.systemPrompt),
    };

    this.emit('complete', result);
    await this.safeHook('onComplete', result);

    return result;
  }

  /** Abort a running task */
  abort(): void {
    this.aborted = true;
    clearTimeout(this.timeoutHandle);
  }

  // ─────────────────────────────────────────────────────────────
  // Private helpers
  // ─────────────────────────────────────────────────────────────

  private buildContext(task: SubAgentTask): SubAgentContext {
    const ctx = new SubAgentContext(
      task.agentId,
      task.id,
      this.config.memory ?? {},
      task.variables ?? {},
    );

    // Load skills into context
    if (this.config.skills && this.config.skills.length > 0) {
      const loader = new SkillLoader(this.skillRegistry);
      loader.loadIntoContext(this.config.skills, ctx);
    }

    return ctx;
  }

  private buildUserMessage(task: SubAgentTask): string {
    const lines = [task.input];

    if (task.parentTaskId) {
      lines.unshift(
        `[Delegated by agent ${task.parentAgentId ?? 'parent'}, task ${task.parentTaskId}]\n`,
      );
    }

    if (this.config.outputSchema) {
      lines.push(
        '\n\nIMPORTANT: Your response MUST be valid JSON matching the provided schema. ' +
        'Do not include markdown code fences.',
      );
    }

    return lines.join('');
  }

  private resolveTools(): IToolSpec[] {
    const all = this.toolRegistry.getAll();
    let tools = filterTools(all, this.config.tools);

    if (this.config.tools?.useIsolatedTerminal) {
      const workspacePath =
        typeof this.config.metadata?.isolatedWorkspacePath === 'string'
          ? this.config.metadata.isolatedWorkspacePath
          : process.cwd();
      const isolatedTerminal = createIsolatedTerminalTool({
        workspacePath,
        timeoutMs: this.config.limits?.maxTimeMs,
      });
        tools = tools.map((tool) => tool.name === 'terminal' ? isolatedTerminal : tool);
    }

    return tools;
  }

  private async executeToolCalls(
    calls: ToolCall[],
    task: SubAgentTask,
    availableTools: IToolSpec[],
    records: ToolCallRecord[],
  ): Promise<ChatMessage[]> {
    const availableNames = new Set(availableTools.map((t) => t.name));

    const executeOne = async (call: ToolCall): Promise<ChatMessage> => {
      const toolName = call.function.name;
      const callStart = Date.now();

      // ── Validate tool is in scope ───────────────────────────────
      if (!availableNames.has(toolName)) {
        const record: ToolCallRecord = {
          callId: call.id,
          tool: toolName,
          args: null,
          result: `Tool "${toolName}" is not available to this agent.`,
          durationMs: 0,
          success: false,
          error: 'Tool not in scope',
          timestamp: Date.now(),
          isolated: false,
        };
        records.push(record);
        return { role: 'tool', tool_call_id: call.id, content: record.result as string };
      }

      // ── Parse arguments ──────────────────────────────────────────
      let args: unknown;
      try {
        args = JSON.parse(call.function.arguments);
      } catch {
        const record: ToolCallRecord = {
          callId: call.id,
          tool: toolName,
          args: call.function.arguments,
          result: 'Failed to parse tool arguments as JSON.',
          durationMs: 0,
          success: false,
          error: 'JSON parse error',
          timestamp: Date.now(),
          isolated: false,
        };
        records.push(record);
        return { role: 'tool', tool_call_id: call.id, content: record.result as string };
      }

      // ── Approval gate for dangerous tools ───────────────────────
      const spec = availableTools.find((t) => t.name === toolName);
      if (spec?.dangerous && !this.config.tools?.dangerousAllowed) {
        const hookResult = await this.requestApproval(call, task, args);
        if (!hookResult) {
          const record: ToolCallRecord = {
            callId: call.id,
            tool: toolName,
            args,
            result: `Tool "${toolName}" denied by approval gate.`,
            durationMs: 0,
            success: false,
            error: 'Approval denied',
            timestamp: Date.now(),
            isolated: false,
          };
          records.push(record);
          return { role: 'tool', tool_call_id: call.id, content: record.result as string };
        }
      }

      // ── Emit event ───────────────────────────────────────────────
      this.emit('tool_call', call.id, toolName, args);
      await this.safeHook('onToolCall', {
        agentId: task.agentId,
        agentName: this.config.name,
        taskId: task.id,
        tool: toolName,
        args,
      });

      // ── Execute ──────────────────────────────────────────────────
      let result: unknown;
      let success = true;
      let errorMsg: string | undefined;

      try {
        if (spec && typeof spec.execute === 'function') {
          result = await spec.execute(args);
        } else {
          result = await this.toolRegistry.execute(toolName, args);
        }
      } catch (err: unknown) {
        success = false;
        errorMsg = err instanceof Error ? err.message : String(err);
        result = `Tool execution error: ${errorMsg}`;
      }

      const durationMs = Date.now() - callStart;
      const record: ToolCallRecord = {
        callId: call.id,
        tool: toolName,
        args,
        result,
        durationMs,
        success,
        error: errorMsg,
        timestamp: Date.now(),
        isolated: this.config.tools?.useIsolatedTerminal === true && toolName === 'terminal',
      };
      records.push(record);

      this.emit('tool_result', call.id, toolName, result, success);
      await this.safeHook('onToolResult', {
        agentId: task.agentId,
        agentName: this.config.name,
        taskId: task.id,
        tool: toolName,
        result,
        success,
      });

      // Truncate very large results to avoid context explosion
      const resultStr = this.truncateResult(result);
      return { role: 'tool', tool_call_id: call.id, content: resultStr };
    };

    // Parallel execution (default) or sequential
    if (this.config.tools?.parallelExecution !== false) {
      return Promise.all(calls.map(executeOne));
    } else {
      const results: ChatMessage[] = [];
      for (const call of calls) {
        results.push(await executeOne(call));
      }
      return results;
    }
  }

  private async requestApproval(call: ToolCall, task: SubAgentTask, args: unknown): Promise<boolean> {
    this.emit('approval_request', call.id, call.function.name, args);

    const hook = this.config.hooks?.onApprovalRequest;
    if (hook) {
      return hook({
        agentId: task.agentId,
        agentName: this.config.name,
        taskId: task.id,
        tool: call.function.name,
        args,
      });
    }

    // Default: deny if no hook is registered
    return false;
  }

  private truncateResult(result: unknown): string {
    const str = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
    const MAX_CHARS = 8000; // ~2000 tokens
    if (str.length <= MAX_CHARS) return str;
    return str.slice(0, MAX_CHARS) + `\n...[truncated ${str.length - MAX_CHARS} chars]`;
  }

  private async safeHook<K extends keyof SubAgentHooks>(
    hookName: K,
    args: Parameters<NonNullable<SubAgentHooks[K]>>[0],
  ): Promise<void> {
    const hook = this.config.hooks?.[hookName];
    if (!hook) return;
    try {
      await (hook as (a: unknown) => void | Promise<void>)(args);
    } catch (err) {
      console.error(`[Executor] Hook "${hookName}" threw:`, err);
    }
  }
}
