/**
 * @deprecated AgentLoop is a backward-compatibility shim over AIAgent.
 *
 * Phase 4 — this file is now a thin wrapper. The real implementation lives in
 * src/agent/agent.ts (AIAgent). New code should import AIAgent directly.
 *
 * AgentLoop's public surface that external code may still depend on:
 *   - new AgentLoop(config, provider)   ← bus arg dropped (ignored if passed)
 *   - .processDirect(content, sessionId)
 *   - .runAutonomous(opts)
 *   - .stop()
 *   - convertContentToText (re-exported)
 */

import type { Config } from "../config.js";
import type { BaseProvider } from "../providers/base.js";
import { AIAgent } from "./agent.js";
import { UsageTracker } from "../utils/usage.js";

// ─── Re-export: convertContentToText lives in agent.ts, kept here for compat ──
export { convertContentToText } from "./agent.js";

/** @deprecated Use `AIAgent` from `./agent.js` directly. */
export function createAgentLoop(
  config: Config,
  _busOrProvider: unknown,
  providerOrUndefined?: BaseProvider,
): AgentLoop {
  // Support old 3-arg form: (config, bus, provider) and new 2-arg: (config, provider)
  const provider = providerOrUndefined ?? (_busOrProvider as BaseProvider);
  return new AgentLoop(config, provider);
}

/**
 * @deprecated Use `AIAgent` from `./agent.js` instead.
 *
 * Thin shim: delegates to `AIAgent.processMessage()`.
 * The bus argument in the constructor is accepted but ignored.
 */
export class AgentLoop {
  /** Public so callers that used agent.usage still compile. */
  readonly usage: UsageTracker;
  private agent: AIAgent;

  /**
   * @param config   Agent configuration
   * @param _bus     IGNORED — accepted for backward compat only
   * @param provider LLM provider (or second arg when called with 2 args)
   */
  constructor(config: Config, _busOrProvider: unknown, providerOrUndefined?: BaseProvider) {
    const provider = providerOrUndefined ?? (_busOrProvider as BaseProvider);
    this.agent = new AIAgent({ config, provider });
    this.usage = this.agent.usage;
  }

  /** @deprecated Use `AIAgent.processMessage()` directly. */
  async processMessage(msg: {
    channel: string;
    chatId: string;
    content: string;
    history?: { role: string; content: string }[];
  }): Promise<{ content: string | null }> {
    const result = await this.agent.processMessage({
      channel: msg.channel,
      chatId: msg.chatId,
      content: msg.content,
      history: msg.history,
      useMessageTool: false,
    });
    return { content: result.content };
  }

  /** @deprecated Use `AIAgent.processDirect()` directly. */
  async processDirect(
    content: string,
    sessionId: string,
  ): Promise<{ content: string | null }> {
    return this.agent.processDirect(content, sessionId);
  }

  /** @deprecated Use `AIAgent.runAutonomous()` directly. */
  async runAutonomous(opts: {
    content: string;
    channel: string;
    chatId: string;
    systemPromptOverride?: string;
    agentType?: string;
    variables?: Record<string, unknown>;
  }): Promise<{ content: string | null }> {
    return this.agent.runAutonomous(opts);
  }

  /**
   * @deprecated No-op — the bus loop is gone.
   * Kept so callers that did `agent.run()` in fire-and-forget still compile.
   */
  async run(): Promise<void> {
    // No-op: callback-based AIAgent does not need a polling loop.
  }

  /** Shut down the underlying AIAgent. */
  stop(): void {
    this.agent.stop();
  }
}
