export { LOGO, VERSION } from "./version.js";
export { loadConfig, saveConfig, setConfigPath, getConfigPath, getDataDir, getSessionDir } from "./config.js";
export { getWorkspacePath, getDefaultWorkspace, getAutarkDir, getProjectRoot } from "./utils/helpers.js";
export { AgentLoop, AIAgent, createAIAgent, createAgentLoop, ToolRegistry, registerFileTools, convertContentToText } from "./agent/index.js";
export type { ProcessMessageCallbacks, ProcessMessageInput, ProcessMessageOutput } from "./agent/index.js";
export { LLMProvider, createProvider, createProviderFromEnv } from "./providers/index.js";
// TelegramChannel and WebUIChannel have moved to apps/telegram and apps/webui
export { SessionManager, Session } from "./session/index.js";
export { SkillRegistry, createSkillRegistry } from "./skills/index.js";
export { EventTriggerService } from "./triggers/index.js";
export type { TriggerType, TriggerMatchConfig, TriggerActionConfig, TriggerRegistration, TriggerFireContext } from "./triggers/index.js";
export { SubAgentAggregator } from "./agent/subagents/index.js";
export type { AgentTask, AggregationOptions, AggregatedResult, AggregationStrategy } from "./agent/subagents/index.js";

// ── Backward-compat stubs ─────────────────────────────────────────────────────
// MessageBus is no longer used internally; exported as a no-op stub so external
// packages that import it still compile without updates.

/** @deprecated MessageBus is no longer used. Channels now use AIAgent callbacks directly. */
export class MessageBus {
  async publishInbound(_msg: unknown): Promise<string> { return ""; }
  async consumeInbound(): Promise<null> { return null; }
  async publishOutbound(_msg: unknown): Promise<void> {}
  async consumeOutboundForChat(_chatId: string): Promise<null> { return null; }
  clearOutboundQueue(_chatId: string): void {}
  async requestApproval(_chatId: string, _tool: string, _args: unknown): Promise<boolean> { return true; }
  consumeApprovalReq(_chatId: string): null { return null; }
  respondApproval(_chatId: string, _approved: boolean): void {}
  async setFollowUp(_chatId: string, _text: string): Promise<void> {}
  consumeFollowUp(_chatId: string): null { return null; }
  clearFollowUp(_chatId: string): void {}
  async requestInput(_chatId: string, _q: string): Promise<string> { return ""; }
  consumeInputReq(_chatId: string): null { return null; }
  respondInput(_chatId: string, _text: string): void {}
  hasPendingInput(_chatId: string): boolean { return false; }
  setAutoReject(_chatId: string, _ms?: number): void {}
  shouldAutoReject(_chatId: string): boolean { return false; }
  clearAutoReject(_chatId: string): void {}
  get inboundSize(): number { return 0; }
}

/** @deprecated Kept for external backward compat. Not used internally. */
export interface InboundMessage {
  channel: string;
  senderId: string;
  chatId: string;
  content: string;
  timestamp: number;
  messageId?: string;
  media: string[];
  metadata: Record<string, unknown>;
  history?: { role: string; content: string }[];
}

/** @deprecated Kept for external backward compat. Not used internally. */
export interface OutboundMessage {
  channel: string;
  chatId: string;
  content: string | null;
  media: string[];
  metadata: Record<string, unknown>;
  buttons: string[][];
}