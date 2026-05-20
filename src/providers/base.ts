import OpenAI from "openai";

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
}

const DEFAULT_PROVIDERS: Record<string, { baseUrl: string; defaultModel: string }> = {
  openai: { baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", defaultModel: "openai/gpt-4o" },
  cloudflare: { baseUrl: "", defaultModel: "@cf/meta/llama-3.1-8b-instruct-fp8-fast" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", defaultModel: "gemini-2.5-flash-lite" },
  sarvamai: { baseUrl: "https://api.sarvam.ai/v1", defaultModel: "sarvam-30b" },
  ollama: { baseUrl: "http://localhost:11434/v1", defaultModel: "llama3" },
};

function getEnv(key: string): string | undefined {
  const val = process.env[key];
  return val === "" ? undefined : val;
}

function resolveProvider(): { name: string; apiKey?: string; apiBase?: string; model?: string } {
  const providerName = (
    getEnv("AI_PROVIDER") ||
    getEnv("PROVIDER") ||
    "openai"
  ).toLowerCase();

  const apiKey = (
    getEnv("AI_API_KEY") ||
    getEnv("CF_API_TOKEN") ||
    getEnv("SARVAM_API_KEY") ||
    getEnv("OPENROUTER_API_KEY") ||
    getEnv("GEMINI_API_KEY") ||
    getEnv(`${providerName.toUpperCase()}_API_KEY`) ||
    getEnv("OPENAI_API_KEY")
  );

  let apiBase = getEnv("AI_BASE_URL");

  if (!apiBase) {
    switch (providerName) {
      case "cloudflare": {
        const accountId = getEnv("CLOUDFLARE_ACCOUNT_ID");
        const gatewayId = getEnv("CLOUDFLARE_GATEWAY_ID");
        if (accountId && gatewayId) {
          apiBase = `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayId}/compat`;
        } else if (getEnv("CLOUDFLARE_BASE_URL")) {
          apiBase = getEnv("CLOUDFLARE_BASE_URL");
        }
        break;
      }
      case "gemini":
        if (!apiBase) apiBase = "https://generativelanguage.googleapis.com/v1beta/openai/";
        break;
      case "sarvamai":
        if (!apiBase) apiBase = "https://api.sarvam.ai/v1";
        break;
    }
  }

  const model = (
    getEnv("AI_MODEL") ||
    getEnv("MODEL") ||
    getEnv(`${providerName.toUpperCase()}_MODEL`) ||
    DEFAULT_PROVIDERS[providerName]?.defaultModel
  );

  return { name: providerName, apiKey, apiBase, model };
}

export class LLMProvider {
  protected client: OpenAI;
  model: string;
  protected maxTokens: number;
  protected temperature: number;

  constructor(apiKey: string | undefined, apiBase: string | undefined, model = "gpt-4o") {
    this.client = new OpenAI({ apiKey: apiKey || process.env.OPENAI_API_KEY, baseURL: apiBase });
    this.model = model;
    this.maxTokens = 4096;
    this.temperature = 0.7;
  }

  async chat(
    messages: OpenAI.Chat.ChatCompletionMessageParam[],
    tools?: OpenAI.Chat.ChatCompletionTool[],
  ): Promise<LLMResponse> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages,
      tools,
      max_tokens: this.maxTokens,
      temperature: this.temperature,
    });

    const choice = response.choices[0];
    const msg = choice.message;

    return {
      content: msg.content,
      toolCalls: (msg.tool_calls || []).map((tc, i) => ({
        id: tc.id || `call_${Date.now()}_${i}`,
        name: tc.function.name,
        arguments: JSON.parse(tc.function.arguments || "{}"),
      })),
      finishReason: choice.finish_reason || "stop",
      usage: {
        promptTokens: response.usage?.prompt_tokens || 0,
        completionTokens: response.usage?.completion_tokens || 0,
      },
    };
  }

  async chatStream(
    messages: OpenAI.Chat.ChatCompletionMessageParam[],
    tools: OpenAI.Chat.ChatCompletionTool[] | undefined,
    onDelta: (delta: string) => void,
  ): Promise<LLMResponse> {
    const stream = await this.client.chat.completions.create({
      model: this.model,
      messages,
      tools,
      max_tokens: this.maxTokens,
      temperature: this.temperature,
      stream: true,
    });

    let content = "";

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (delta?.content) {
        content += delta.content;
        onDelta(delta.content);
      }
    }

    return { content, toolCalls: [], finishReason: "stop", usage: {} };
  }

  setModel(model: string, maxTokens?: number): void {
    this.model = model;
    if (maxTokens) this.maxTokens = maxTokens;
  }

  setTemperature(temperature: number): void {
    this.temperature = temperature;
  }
}

export function createProvider(name?: string, apiKey?: string, apiBase?: string): LLMProvider {
  if (!name || name === "auto") {
    const resolved = resolveProvider();
    return createProvider(resolved.name, resolved.apiKey, resolved.apiBase);
  }

  const defaults = DEFAULT_PROVIDERS[name.toLowerCase()];
  const baseUrl = apiBase || defaults?.baseUrl;

  return new LLMProvider(apiKey, baseUrl);
}

export function createProviderFromEnv(): LLMProvider {
  const { name, apiKey, apiBase, model } = resolveProvider();
  const provider = createProvider(name, apiKey, apiBase);
  if (model) provider.setModel(model);
  return provider;
}

export function resolveProviderInfo(): { name: string; apiKey?: string; apiBase?: string; model?: string } {
  return resolveProvider();
}