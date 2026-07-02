import type {
  ChatMessage,
  LLMCompletionParams,
  LLMCompletionResult,
} from "../agent/subagents/types.js";

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LLMResponse {
  content: string | null;
  toolCalls: ToolCall[];
  finishReason: string;
  usage: Record<string, number>;
}

export interface ProviderConfig {
  apiKey?: string;
  apiBase?: string;
  model?: string;
  [key: string]: unknown;
}

export abstract class BaseProvider {
  abstract model: string;
  abstract maxTokens: number;
  abstract temperature: number;

  abstract chat(
    messages: any[],
    tools?: any[],
  ): Promise<LLMResponse>;

  abstract complete(params: LLMCompletionParams): Promise<LLMCompletionResult>;

  abstract chatStream(
    messages: any[],
    tools: any[] | undefined,
    onDelta: (delta: string) => void,
  ): Promise<LLMResponse>;

  abstract setModel(model: string, maxTokens?: number): void;
  abstract setTemperature(temperature: number): void;
}
