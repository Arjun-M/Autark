/**
 * EventTriggerService
 *
 * Declarative trigger system: define conditions → spawn agents with specific system prompts.
 *
 * ┌───────────────────────────────────────────────────────────────────────┐
 * │                       EventTriggerService                             │
 * │                                                                       │
 * │  register(trigger)       → TriggerRegistration                        │
 * │  unregister(id)          → void                                       │
 * │  fire(event)             → Promise<SubAgentResult[]>  (manual)        │
 * │  list()                  → TriggerRegistration[]                      │
 * │  pause(id) / resume(id)  → void                                       │
 * │  save() / load()         → persistence                                │
 * └───────────────────────────────────────────────────────────────────────┘
 *
 * Trigger types:
 *   - 'pattern'  : fires when a user message matches a regex/string
 *   - 'keyword'  : fires when message includes specific keywords
 *   - 'cron'     : fires on a cron schedule (uses CronService)
 *   - 'event'    : fires on a named system event (e.g. 'request:erbhoom')
 *   - 'webhook'  : fires via external HTTP call (wired in the channel)
 *
 * Example — trigger an agent on every Erbhoom request:
 *
 *   triggers.register({
 *     name: 'Erbhoom Handler',
 *     type: 'keyword',
 *     match: { keywords: ['erbhoom'] },
 *     action: {
 *       agentType: 'researcher',
 *       systemPromptOverride: 'You are a specialist in Erbhoom real estate requests...',
 *       taskTemplate: 'Process this Erbhoom request: {{message}}',
 *     },
 *   });
 */

import { EventEmitter } from "events";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getAutarkDir, ensureDir } from "../utils/helpers.js";
import { logger } from "../utils/logger.js";
import type { SubAgentManager } from "../agent/subagents/index.js";

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

export type TriggerType = "pattern" | "keyword" | "cron" | "event" | "webhook";

export interface TriggerMatchConfig {
  /** Regex string to match against the full user message (type: 'pattern') */
  pattern?: string;
  /** Array of keywords — all must be present (type: 'keyword') */
  keywords?: string[];
  /** Named event identifier (type: 'event' | 'webhook') */
  eventName?: string;
  /** Cron expression (type: 'cron') */
  cronExpr?: string;
  /** Target channel to restrict matching to (optional) */
  channel?: string;
}

export interface TriggerActionConfig {
  /** Prebuilt agent type to spawn (from PrebuiltAgentId) */
  agentType: string;
  /**
   * Override the agent's default system prompt.
   * Supports {{message}}, {{channel}}, {{chatId}} interpolations.
   */
  systemPromptOverride?: string;
  /**
   * Task template sent as the agent's input.
   * Supports {{message}}, {{channel}}, {{chatId}} interpolations.
   */
  taskTemplate?: string;
  /** Extra variables injected into the agent's working memory */
  variables?: Record<string, unknown>;
  /**
   * Where to publish the agent result.
   * 'originating' = same channel/chatId that fired the trigger
   * 'broadcast'   = emit as a named event on the EventTriggerService
   * 'none'        = fire and forget, no result routing
   */
  resultTarget?: "originating" | "broadcast" | "none";
  /** Max ms to wait for the agent result (default 120_000) */
  timeoutMs?: number;
  /** Run in background worker thread (non-blocking) */
  background?: boolean;
}

export interface TriggerRegistration {
  id: string;
  name: string;
  description?: string;
  type: TriggerType;
  match: TriggerMatchConfig;
  action: TriggerActionConfig;
  enabled: boolean;
  createdAt: number;
  lastFiredAt?: number;
  fireCount: number;
  tags?: string[];
}

export interface TriggerFireContext {
  triggerId: string;
  triggerName: string;
  message: string;
  channel: string;
  chatId: string;
  eventName?: string;
  metadata?: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────
// EventTriggerService
// ─────────────────────────────────────────────────────────────

export class EventTriggerService extends EventEmitter {
  private readonly triggers = new Map<string, TriggerRegistration>();
  private readonly storePath: string;
  private subAgentManager: SubAgentManager | null = null;

  constructor(storePath?: string) {
    super();
    this.storePath = storePath ?? path.join(getAutarkDir(), "triggers.json");
    this.load();
  }

  // ── Wiring ──────────────────────────────────────────────────

  setSubAgentManager(manager: SubAgentManager): void {
    this.subAgentManager = manager;
  }

  // ── Registration ───────────────────────────────────────────

  register(def: Omit<TriggerRegistration, "id" | "createdAt" | "fireCount">): TriggerRegistration {
    const id = `trigger_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const trigger: TriggerRegistration = {
      ...def,
      id,
      createdAt: Date.now(),
      fireCount: 0,
      enabled: def.enabled ?? true,
    };
    this.triggers.set(id, trigger);
    this.save();
    logger.agent(`[Triggers] Registered: "${trigger.name}" [${id}]`);
    this.emit("trigger:registered", trigger);
    return trigger;
  }

  unregister(id: string): void {
    const t = this.triggers.get(id);
    if (!t) return;
    this.triggers.delete(id);
    this.save();
    logger.agent(`[Triggers] Unregistered: "${t.name}" [${id}]`);
    this.emit("trigger:unregistered", { id });
  }

  update(id: string, patch: Partial<Omit<TriggerRegistration, "id" | "createdAt">>): TriggerRegistration {
    const t = this.triggers.get(id);
    if (!t) throw new Error(`Trigger "${id}" not found`);
    const updated = { ...t, ...patch };
    this.triggers.set(id, updated);
    this.save();
    return updated;
  }

  pause(id: string): void {
    this.update(id, { enabled: false });
    logger.agent(`[Triggers] Paused: ${id}`);
  }

  resume(id: string): void {
    this.update(id, { enabled: true });
    logger.agent(`[Triggers] Resumed: ${id}`);
  }

  list(): TriggerRegistration[] {
    return [...this.triggers.values()];
  }

  get(id: string): TriggerRegistration | undefined {
    return this.triggers.get(id);
  }

  // ── Matching ────────────────────────────────────────────────

  /**
   * Check all enabled triggers against an incoming user message.
   * Returns all matching triggers (sorted by creation order).
   */
  matchMessage(message: string, channel: string): TriggerRegistration[] {
    const lower = message.toLowerCase();
    return [...this.triggers.values()].filter((t) => {
      if (!t.enabled) return false;
      if (t.type === "cron" || t.type === "webhook") return false;
      if (t.match.channel && t.match.channel !== channel) return false;

      if (t.type === "pattern") {
        if (!t.match.pattern) return false;
        try {
          return new RegExp(t.match.pattern, "i").test(message);
        } catch {
          return false;
        }
      }

      if (t.type === "keyword") {
        if (!t.match.keywords?.length) return false;
        return t.match.keywords.every((kw) => lower.includes(kw.toLowerCase()));
      }

      return false;
    });
  }

  /**
   * Check all enabled triggers against a named event.
   */
  matchEvent(eventName: string): TriggerRegistration[] {
    return [...this.triggers.values()].filter(
      (t) => t.enabled && t.type === "event" && t.match.eventName === eventName,
    );
  }

  // ── Firing ──────────────────────────────────────────────────

  /**
   * Fire a specific trigger in the given context.
   * Spawns a sub-agent, routes the result back as configured.
   */
  async fire(trigger: TriggerRegistration, ctx: Omit<TriggerFireContext, "triggerId" | "triggerName">): Promise<void> {
    if (!this.subAgentManager) {
      logger.error("Triggers", "No SubAgentManager — cannot fire trigger");
      return;
    }

    const fullCtx: TriggerFireContext = { triggerId: trigger.id, triggerName: trigger.name, ...ctx };

    // Update fire metadata
    const updated = { ...trigger, lastFiredAt: Date.now(), fireCount: trigger.fireCount + 1 };
    this.triggers.set(trigger.id, updated);
    this.save();

    this.emit("trigger:fired", { trigger: updated, ctx: fullCtx });
    logger.agent(`[Triggers] Fired: "${trigger.name}" for msg: ${ctx.message.slice(0, 40)}`);

    const action = trigger.action;
    const task = this.interpolate(action.taskTemplate ?? "{{message}}", fullCtx);
    const systemPrompt = action.systemPromptOverride
      ? this.interpolate(action.systemPromptOverride, fullCtx)
      : undefined;

    // Announce to the user that an agent is being spawned
    if (ctx.chatId && action.resultTarget !== "none") {
      this.emit("trigger:progress", {
        trigger,
        ctx: fullCtx,
        content: `>| Spawning **${action.agentType}** agent for: "${trigger.name}"`,
      });
    }

    try {
      let instance: import("../agent/subagents/types.js").SubAgentInstance;
      if (systemPrompt) {
        instance = this.subAgentManager.spawnFromTemplate(action.agentType, {
          name: `${action.agentType}_trigger_${Date.now()}`,
          systemPrompt,
        });
      } else {
        instance = this.subAgentManager.spawnFromTemplate(action.agentType, {
          name: `${action.agentType}_trigger_${Date.now()}`,
        });
      }

      if (action.background) {
        const taskId = this.subAgentManager.delegateBackground(instance.id, task, {
          variables: action.variables,
        });

        // Listen for result and route it
        this.subAgentManager.once("task:completed", async (ev: any) => {
          if (ev.taskId !== taskId) return;
          await this.routeResult(ev.data?.result?.output ?? "", trigger, fullCtx);
          this.subAgentManager!.remove(instance.id);
        });
      } else {
        const timeoutMs = action.timeoutMs ?? 120_000;
        const resultP = this.subAgentManager.delegate(instance.id, task, { variables: action.variables });
        const timeoutP = new Promise<null>((_, rej) =>
          setTimeout(() => rej(new Error(`Trigger agent timed out after ${timeoutMs}ms`)), timeoutMs),
        );

        const result = await Promise.race([resultP, timeoutP]);
        this.subAgentManager.remove(instance.id);

        if (result) {
          await this.routeResult(result.output, trigger, fullCtx);
        }
      }
    } catch (err) {
      logger.error("Triggers", `Trigger "${trigger.name}" agent failed: ${err}`);
      this.emit("trigger:error", { trigger, ctx: fullCtx, error: String(err) });

      if (ctx.chatId && action.resultTarget === "originating") {
        this.emit("trigger:progress", {
          trigger,
          ctx: fullCtx,
          content: `**[Agent Error]** Trigger "${trigger.name}" failed: ${err}`,
        });
      }
    }
  }

  /**
   * Check an incoming message against all triggers and fire matching ones.
   * Call this from your channel's message handler.
   */
  async processMessage(message: string, channel: string, chatId: string): Promise<TriggerRegistration[]> {
    const matched = this.matchMessage(message, channel);
    for (const trigger of matched) {
      // Fire all matches concurrently
      void this.fire(trigger, { message, channel, chatId });
    }
    return matched;
  }

  /**
   * Fire all triggers matching a named event.
   */
  async processEvent(eventName: string, ctx: { message?: string; channel?: string; chatId?: string; metadata?: Record<string, unknown> }): Promise<TriggerRegistration[]> {
    const matched = this.matchEvent(eventName);
    const message = ctx.message ?? eventName;
    const channel = ctx.channel ?? "system";
    const chatId = ctx.chatId ?? "system";

    for (const trigger of matched) {
      void this.fire(trigger, { message, channel, chatId, eventName, metadata: ctx.metadata });
    }
    return matched;
  }

  // ── Result Routing ─────────────────────────────────────────

  private async routeResult(output: string, trigger: TriggerRegistration, ctx: TriggerFireContext): Promise<void> {
    const target = trigger.action.resultTarget ?? "originating";
    // Always emit the raw result — listeners decide how to route it
    this.emit("trigger:result", { trigger, ctx, output, target });

    if (target === "broadcast") {
      this.emit("trigger:broadcast", { trigger, ctx, output });
    }
    // 'originating' and 'none' handled by the trigger:result listener on the channel
  }

  // ── Interpolation ──────────────────────────────────────────

  private interpolate(template: string, ctx: TriggerFireContext): string {
    return template
      .replace(/\{\{message\}\}/g, ctx.message)
      .replace(/\{\{channel\}\}/g, ctx.channel)
      .replace(/\{\{chatId\}\}/g, ctx.chatId)
      .replace(/\{\{triggerName\}\}/g, ctx.triggerName)
      .replace(/\{\{eventName\}\}/g, ctx.eventName ?? "");
  }

  // ── Persistence ────────────────────────────────────────────

  save(): void {
    try {
      const dir = path.dirname(this.storePath);
      ensureDir(dir);
      const data = Object.fromEntries(this.triggers);
      fs.writeFileSync(this.storePath, JSON.stringify(data, null, 2), "utf-8");
    } catch (e) {
      logger.error("Triggers", `Failed to save: ${e}`);
    }
  }

  load(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.storePath, "utf-8"));
      for (const [id, trigger] of Object.entries(raw)) {
        this.triggers.set(id, trigger as TriggerRegistration);
      }
      logger.agent(`[Triggers] Loaded ${this.triggers.size} triggers`);
    } catch (e) {
      logger.error("Triggers", `Failed to load: ${e}`);
    }
  }
}
