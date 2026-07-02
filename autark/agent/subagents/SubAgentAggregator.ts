/**
 * SubAgentAggregator
 *
 * Coordinates parallel/sequential subagent execution and aggregates
 * their results back to the main agent or a WebUI channel.
 *
 * Features:
 *  - Spawn N agents concurrently, wait for all to finish
 *  - Merge results with configurable strategies (concat, first-success, vote)
 *  - Stream individual agent progress through events
 *  - Timeout-aware: gracefully handle slow agents
 *  - Returns a unified result
 *
 * Usage:
 *   const aggregator = new SubAgentAggregator(manager);
 *   const result = await aggregator.runParallel([
 *     { agentType: 'researcher', task: 'Find X', chatId, channel },
 *     { agentType: 'analyst',    task: 'Analyse X', chatId, channel },
 *   ], { strategy: 'concat', label: 'Research + Analysis' });
 */

import { EventEmitter } from "events";
import { logger } from "../../utils/logger.js";
import type { SubAgentManager } from "./SubAgentManager.js";
import type { SubAgentResult } from "./types.js";

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

export type AggregationStrategy =
  | "concat"         // Join all outputs with section headers
  | "first_success"  // Return the first successful result
  | "vote"           // Return the most common answer (for factual queries)
  | "structured";    // Each result is parsed as JSON, merged into one object

export interface AgentTask {
  agentType: string;
  task: string;
  systemPromptOverride?: string;
  variables?: Record<string, unknown>;
  label?: string;               // Human-readable name for this task
  channel?: string;             // Stream progress to this channel
  chatId?: string;              // Stream progress to this chatId
  priority?: "critical" | "high" | "normal" | "low";
  timeoutMs?: number;
}

export interface AggregationOptions {
  strategy?: AggregationStrategy;
  label?: string;               // Overall task label for progress messages
  channel?: string;             // Default channel for all tasks
  chatId?: string;              // Default chatId for all tasks
  timeoutMs?: number;           // Global timeout across all agents
  continueOnFailure?: boolean;  // Don't abort if one agent fails (default true)
  streamProgress?: boolean;     // Send intermediate progress to bus (default true)
}

export interface AggregatedResult {
  success: boolean;
  output: string;
  agentResults: SubAgentResult[];
  failedAgents: string[];
  durationMs: number;
  strategy: AggregationStrategy;
}

// ─────────────────────────────────────────────────────────────
// SubAgentAggregator
// ─────────────────────────────────────────────────────────────

export class SubAgentAggregator extends EventEmitter {
  constructor(
    private readonly manager: SubAgentManager,
  ) {
    super();
  }

  // ── Public API ──────────────────────────────────────────────

  /**
   * Run multiple agents in parallel and aggregate their results.
   */
  async runParallel(tasks: AgentTask[], opts: AggregationOptions = {}): Promise<AggregatedResult> {
    const startMs = Date.now();
    const strategy = opts.strategy ?? "concat";
    const continueOnFailure = opts.continueOnFailure ?? true;
    const streamProgress = opts.streamProgress ?? true;
    const globalTimeout = opts.timeoutMs ?? 180_000;

    if (streamProgress) {
      await this.sendProgress(opts.channel, opts.chatId,
        `>| Starting ${tasks.length} parallel agents${opts.label ? ` for **${opts.label}**` : ""}...`
      );
    }

    logger.agent(`[Aggregator] Launching ${tasks.length} agents in parallel`);

    // Launch all agents concurrently
    const taskPromises = tasks.map((task, i) =>
      this.runSingleAgent(task, { ...opts, channel: task.channel ?? opts.channel, chatId: task.chatId ?? opts.chatId }, i, streamProgress),
    );

    // Apply global timeout
    let resolved: Array<SubAgentResult | null>;
    try {
      const withTimeout = Promise.all(
        taskPromises.map((p) =>
          Promise.race([
            p,
            new Promise<null>((_, rej) =>
              setTimeout(() => rej(new Error(`Agent timed out after ${globalTimeout}ms`)), globalTimeout),
            ),
          ]).catch((err): null => {
            logger.error("Aggregator", `Agent failed: ${err}`);
            return null;
          }),
        ),
      );
      resolved = await withTimeout;
    } catch (err) {
      logger.error("Aggregator", `Parallel execution failed: ${err}`);
      resolved = [];
    }

    const successes = resolved.filter((r): r is SubAgentResult => r !== null && r.success);
    const failures = resolved.filter((r): r is SubAgentResult => r !== null && !r.success);
    const failed = [
      ...failures.map((r) => r.agentName),
      ...resolved.filter((r) => r === null).map((_, i) => tasks[i]?.label ?? tasks[i]?.agentType ?? `agent_${i}`),
    ];

    if (!continueOnFailure && failures.length > 0) {
      return {
        success: false,
        output: `${failures.length} agent(s) failed: ${failed.join(", ")}`,
        agentResults: resolved.filter((r): r is SubAgentResult => r !== null),
        failedAgents: failed,
        durationMs: Date.now() - startMs,
        strategy,
      };
    }

    const output = this.aggregate(successes, tasks, strategy);

    if (streamProgress) {
      await this.sendProgress(opts.channel, opts.chatId,
        `>| All agents completed (${successes.length}/${tasks.length} succeeded)`
      );
    }

    logger.agent(`[Aggregator] Done — ${successes.length}/${tasks.length} succeeded`);

    return {
      success: successes.length > 0,
      output,
      agentResults: resolved.filter((r): r is SubAgentResult => r !== null),
      failedAgents: failed,
      durationMs: Date.now() - startMs,
      strategy,
    };
  }

  /**
   * Run agents in sequential pipeline order.
   * Each agent's output is fed as input to the next.
   */
  async runSequential(tasks: AgentTask[], opts: AggregationOptions = {}): Promise<AggregatedResult> {
    const startMs = Date.now();
    const strategy = opts.strategy ?? "concat";
    const streamProgress = opts.streamProgress ?? true;

    const allResults: SubAgentResult[] = [];
    const failed: string[] = [];
    let lastOutput = "";

    for (let i = 0; i < tasks.length; i++) {
      const task = { ...tasks[i], task: tasks[i].task.replace("{{prev}}", lastOutput) };

      if (streamProgress) {
        await this.sendProgress(opts.channel, opts.chatId,
          `>| Step ${i + 1}/${tasks.length}: Running **${task.label ?? task.agentType}**...`
        );
      }

      const result = await this.runSingleAgent(task, opts, i, false);

      if (result) {
        allResults.push(result);
        if (result.success) {
          lastOutput = result.output;
        } else {
          failed.push(result.agentName);
          if (!(opts.continueOnFailure ?? true)) break;
        }
      } else {
        failed.push(task.label ?? task.agentType);
        if (!(opts.continueOnFailure ?? true)) break;
      }
    }

    const successes = allResults.filter((r) => r.success);
    const output = this.aggregate(successes, tasks, strategy);

    return {
      success: successes.length > 0,
      output,
      agentResults: allResults,
      failedAgents: failed,
      durationMs: Date.now() - startMs,
      strategy,
    };
  }

  // ── Private ─────────────────────────────────────────────────

  private async runSingleAgent(
    task: AgentTask,
    opts: AggregationOptions,
    index: number,
    streamProgress: boolean,
  ): Promise<SubAgentResult | null> {
    const channel = task.channel ?? opts.channel ?? "system";
    const chatId = task.chatId ?? opts.chatId ?? "system";
    const label = task.label ?? task.agentType;

    try {
      // Build override config
      const overrides: Parameters<typeof this.manager.spawnFromTemplate>[1] = {
        name: `${task.agentType}_agg_${Date.now()}_${index}`,
        ...(task.priority ? { } : {}), // priority handled at task level
      };

      if (task.systemPromptOverride) {
        overrides.systemPrompt = task.systemPromptOverride;
      }

      const instance = this.manager.spawnFromTemplate(task.agentType, overrides);

      // Wire up tool-call events to stream progress
      if (streamProgress) {
        this.manager.on("tool:call", async (ev: any) => {
          if (ev.agentId !== instance.id) return;
          const toolName = ev.data?.tool;
          if (toolName) {
            await this.sendProgress(channel, chatId,
              `>| [${label}] Using \`${toolName}\`...`
            );
          }
        });
      }

      const result = await this.manager.delegate(instance.id, task.task, {
        variables: task.variables,
        priority: task.priority,
      });

      this.manager.remove(instance.id);

      if (streamProgress) {
        const status = result.success ? "✅" : "❌";
        await this.sendProgress(channel, chatId,
          `>| [${label}] ${status} ${result.success ? "Done" : `Failed: ${result.error}`}`
        );
      }

      return result;
    } catch (err) {
      logger.error("Aggregator", `Agent ${label} threw: ${err}`);
      if (streamProgress) {
        await this.sendProgress(channel, chatId, `>| [${label}] ❌ Error: ${err}`);
      }
      return null;
    }
  }

  private aggregate(results: SubAgentResult[], tasks: AgentTask[], strategy: AggregationStrategy): string {
    if (results.length === 0) return "No results produced.";

    switch (strategy) {
      case "concat": {
        return results
          .map((r, i) => {
            const label = tasks[i]?.label ?? r.agentName;
            return `## ${label}\n\n${r.output}`;
          })
          .join("\n\n---\n\n");
      }

      case "first_success": {
        return results[0].output;
      }

      case "vote": {
        // Simple majority: return the output that appears most often (by trimmed equality)
        const counts = new Map<string, number>();
        for (const r of results) {
          const key = r.output.trim();
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        const winner = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
        return winner?.[0] ?? results[0].output;
      }

      case "structured": {
        const merged: Record<string, unknown> = {};
        for (const r of results) {
          try {
            const parsed = JSON.parse(r.output);
            if (typeof parsed === "object" && parsed !== null) {
              Object.assign(merged, parsed);
            }
          } catch {
            // Not JSON — include as raw string under agent name
            merged[r.agentName] = r.output;
          }
        }
        return JSON.stringify(merged, null, 2);
      }

      default:
        return results.map((r) => r.output).join("\n\n");
    }
  }

  private async sendProgress(channel?: string, chatId?: string, content?: string): Promise<void> {
    if (!channel || !chatId || !content) return;
    // Emit as event — channels subscribed to this aggregator can forward to users
    this.emit("progress", { channel, chatId, content });
  }
}
