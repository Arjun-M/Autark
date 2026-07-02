import OpenAI from "openai";
import type {
  ChatMessage,
  LLMCompletionParams,
  LLMCompletionResult,
} from "../agent/subagents/types.js";
import { BaseProvider, type ProviderConfig } from "./base.js";
import type { LLMResponse, ToolCall } from "./base.js";
import { loadConfig, loadModels } from "../config.js";

export class OpenaiProvider extends BaseProvider {
  protected client: OpenAI;
  model: string;
  maxTokens: number;
  temperature: number;

  private lastResolvedKey?: string;
  private lastResolvedBase?: string;
  private activePresetId: string | null = null;

  constructor(config: ProviderConfig) {
    super();
    this.client = new OpenAI({
      apiKey: config.apiKey || "dummy-key",
      baseURL: config.apiBase,
    });
    this.model = config.model || "gpt-4o";
    this.maxTokens = 4096;
    this.temperature = 0.7;
    this.ensureUpdatedConfig();
  }

  private ensureUpdatedConfig(targetPresetId?: string | null, modelNameOverride?: string): void {
    const envKey = process.env.AI_API_KEY || process.env.AI_API_TOKEN;
    const envBase = process.env.AI_BASE_URL;
    const envModel = process.env.AI_MODEL;

    let apiKey = envKey;
    let apiBase = envBase;
    let model = envModel;
    let maxTokens = 8192;
    let temperature = 0.1;

    try {
      const config = loadConfig();
      const defaults = config.agents?.defaults;
      
      const resolvedModelId = modelNameOverride || model || defaults?.model || "gpt-4o";

      const modelsData = loadModels();
      const matchedModel = modelsData.models.find(m => m.id === resolvedModelId);

      if (matchedModel) {
        apiKey = matchedModel.key || apiKey || undefined;
        apiBase = matchedModel.base_url || apiBase || undefined;
        model = matchedModel.id;
        maxTokens = matchedModel.max_token || 8192;
        temperature = matchedModel.temperature ?? 0.1;
      } else {
        let presetName = targetPresetId !== undefined ? targetPresetId : (defaults?.modelPreset || null);
        this.activePresetId = defaults?.modelPreset || null;

        if (presetName && config.modelPresets?.[presetName]) {
          const preset = config.modelPresets[presetName];
          apiKey = apiKey || preset.apiKey || config.providers?.openai?.apiKey || undefined;
          apiBase = apiBase || preset.apiBase || config.providers?.openai?.apiBase || undefined;
          model = model || preset.model || defaults?.model || "gpt-4o";
          maxTokens = preset.maxTokens || 8192;
          temperature = preset.temperature ?? 0.1;
        } else {
          apiKey = apiKey || config.providers?.openai?.apiKey || undefined;
          apiBase = apiBase || config.providers?.openai?.apiBase || undefined;
          model = model || defaults?.model || "gpt-4o";
          maxTokens = defaults?.maxTokens || 8192;
          temperature = defaults?.temperature ?? 0.1;
        }
      }
    } catch {
      model = model || "gpt-4o";
    }

    if (modelNameOverride && !model) {
      model = modelNameOverride;
    }

    // Normalize baseURL
    let baseURL = apiBase;
    if (baseURL && baseURL.endsWith("/chat/completions")) {
      baseURL = baseURL.slice(0, -"/chat/completions".length);
    } else if (baseURL && baseURL.endsWith("/chat/completions/")) {
      baseURL = baseURL.slice(0, -"/chat/completions/".length);
    }

    if (apiKey !== this.lastResolvedKey || baseURL !== this.lastResolvedBase) {
      this.client = new OpenAI({
        apiKey: apiKey || "dummy-key",
        baseURL: baseURL,
      });
      this.lastResolvedKey = apiKey;
      this.lastResolvedBase = baseURL;
    }

    this.model = model;
    this.maxTokens = maxTokens;
    this.temperature = temperature;
  }

  private async executeWithFailover<T>(
    fn: (provider: OpenaiProvider) => Promise<T>
  ): Promise<T> {
    // Collect all configurations to try
    const configsToTry: Array<{ presetId: string | null; modelName?: string }> = [];

    try {
      const modelsData = loadModels();
      const enabledModels = (modelsData.models || []).filter(m => m.enabled !== false);
      for (const m of enabledModels) {
        configsToTry.push({ presetId: null, modelName: m.id });
      }
    } catch {
      // models.json not available — skip failover list
    }

    // Always also try the current config as a fallback (with preset + fallbackModels)
    configsToTry.push({ presetId: this.activePresetId });
    try {
      const config = loadConfig();
      const fallbacks = config.agents?.defaults?.fallbackModels || [];
      for (const fallback of fallbacks) {
        if (config.modelPresets?.[fallback]) {
          configsToTry.push({ presetId: fallback });
        } else {
          configsToTry.push({ presetId: null, modelName: fallback });
        }
      }
    } catch {
      // ignore
    }

    let lastError: any = null;
    let attempted = 0;
    for (const conf of configsToTry) {
      try {
        attempted++;
        console.warn(`[Model] attempt ${attempted}/${configsToTry.length} model: ${conf.modelName || conf.presetId || 'default'}`);
        this.ensureUpdatedConfig(conf.presetId, conf.modelName);
        return await fn(this);
      } catch (err: any) {
        console.warn(`[Model] ${this.model || conf.modelName || 'default'} failed: ${err.message || err}`);
        lastError = err;
      }
    }
    throw new Error(`All models in harness exhausted. Last error: ${lastError?.message || lastError}`);
  }

  async chat(
    messages: any[],
    tools?: any[],
  ): Promise<LLMResponse> {
    return this.executeWithFailover(async (provider) => {
      const response = await provider.client.chat.completions.create({
        model: provider.model,
        messages,
        tools,
        max_tokens: provider.maxTokens,
        temperature: provider.temperature,
      });

      const choice = response.choices[0];
      const msg = choice.message;

      return {
        content: msg.content,
        toolCalls: (msg.tool_calls || []).map((tc, i) => ({
          id: tc.id || `call_${Date.now()}_${i}`,
          name: tc.function.name,
          arguments: JSON.parse(tc.function.arguments || "{}"),
        }) as ToolCall),
        finishReason: choice.finish_reason || "stop",
        usage: {
          promptTokens: response.usage?.prompt_tokens || 0,
          completionTokens: response.usage?.completion_tokens || 0,
        },
      };
    });
  }

  async complete(params: LLMCompletionParams): Promise<LLMCompletionResult> {
    return this.executeWithFailover(async (provider) => {
      const response = await provider.client.chat.completions.create({
        model: params.model ?? provider.model,
        messages: params.messages as any,
        tools: params.tools as any,
        max_tokens: params.max_tokens ?? provider.maxTokens,
        temperature: params.temperature ?? provider.temperature,
        top_p: params.top_p,
      });

      const choice = response.choices[0];
      const msg = choice.message;

      return {
        message: {
          role: "assistant",
          content: msg.content ?? null,
          tool_calls: (msg.tool_calls || []).map((tc, i) => ({
            id: tc.id || `call_${Date.now()}_${i}`,
            type: "function" as const,
            function: {
              name: tc.function.name,
              arguments: tc.function.arguments || "{}",
            },
          })),
        } satisfies ChatMessage,
        usage: {
          prompt_tokens: response.usage?.prompt_tokens || 0,
          completion_tokens: response.usage?.completion_tokens || 0,
        },
        finish_reason: (choice.finish_reason || "stop") as LLMCompletionResult["finish_reason"],
      };
    });
  }

  async chatStream(
    messages: any[],
    tools: any[] | undefined,
    onDelta: (delta: string) => void,
  ): Promise<LLMResponse> {
    return this.executeWithFailover(async (provider) => {
      const stream = await provider.client.chat.completions.create({
        model: provider.model,
        messages,
        tools,
        max_tokens: provider.maxTokens,
        temperature: provider.temperature,
        stream: true,
        stream_options: { include_usage: true },
      });

      let content = "";
      const toolCallsAcc: any[] = [];
      let lastExtractedContent = "";
      let usageStats = { promptTokens: 0, completionTokens: 0 };

      const extractContentFromJson = (json: string): string => {
        const match = json.match(/"(?:content|question)"\s*:\s*"([\s\S]*?)$/);
        if (!match) return "";
        let val = match[1];
        let endIdx = -1;
        for (let i = 0; i < val.length; i++) {
          if (val[i] === '"' && (i === 0 || val[i-1] !== '\\')) {
            endIdx = i;
            break;
          }
        }
        if (endIdx !== -1) {
          val = val.substring(0, endIdx);
        }
        return val
          .replace(/\\"/g, '"')
          .replace(/\\n/g, "\n")
          .replace(/\\t/g, "\t")
          .replace(/\\\\/g, "\\");
      };

      for await (const chunk of stream) {
        if (chunk.usage) {
          usageStats = {
            promptTokens: chunk.usage.prompt_tokens || 0,
            completionTokens: chunk.usage.completion_tokens || 0,
          };
        }
        const choice = chunk.choices[0];
        if (!choice) continue;
        const delta = choice.delta;
        if (!delta) continue;

        if (delta.content) {
          content += delta.content;
          onDelta(delta.content);
        }

        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const index = tc.index;
            if (toolCallsAcc[index] === undefined) {
              toolCallsAcc[index] = {
                id: tc.id || "",
                name: tc.function?.name || "",
                arguments: tc.function?.arguments || "",
              };
            } else {
              if (tc.id) toolCallsAcc[index].id = tc.id;
              if (tc.function?.name) toolCallsAcc[index].name = tc.function.name;
              if (tc.function?.arguments) toolCallsAcc[index].arguments += tc.function.arguments;
            }

            if (toolCallsAcc[index].name === "message" || toolCallsAcc[index].name === "ask_question") {
              const currentArgs = toolCallsAcc[index].arguments;
              const extracted = extractContentFromJson(currentArgs);
              if (extracted.length > lastExtractedContent.length) {
                const deltaText = extracted.substring(lastExtractedContent.length);
                onDelta(deltaText);
                lastExtractedContent = extracted;
              }
            }
          }
        }
      }

      const parsedToolCalls: ToolCall[] = toolCallsAcc.map(tc => {
        let argsObj = {};
        try {
          argsObj = JSON.parse(tc.arguments || "{}");
        } catch {
          argsObj = { content: extractContentFromJson(tc.arguments) };
        }
        return {
          id: tc.id || `call_${Date.now()}`,
          name: tc.name,
          arguments: argsObj,
        };
      });

      return {
        content: content || null,
        toolCalls: parsedToolCalls,
        finishReason: "stop",
        usage: usageStats,
      };
    });
  }

  setModel(model: string, maxTokens?: number): void {
    this.model = model;
    if (maxTokens) this.maxTokens = maxTokens;
  }

  setTemperature(temperature: number): void {
    this.temperature = temperature;
  }
}
