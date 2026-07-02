import { BaseProvider, type ProviderConfig } from "./base.js";
import { OpenaiProvider } from "./openai.js";

import { loadConfig } from "../config.js";

export function resolveProvider(): {
  apiKey?: string;
  apiBase?: string;
  model?: string;
} {
  const envKey = process.env.AI_API_KEY || process.env.AI_API_TOKEN || undefined;
  const envBase = process.env.AI_BASE_URL || undefined;
  const envModel = process.env.AI_MODEL || undefined;

  try {
    const config = loadConfig();
    const defaults = config.agents?.defaults;
    const presetName = defaults?.modelPreset;

    if (presetName && config.modelPresets?.[presetName]) {
      const preset = config.modelPresets[presetName];
      return {
        apiKey: envKey || preset.apiKey || config.providers?.openai?.apiKey || undefined,
        apiBase: envBase || preset.apiBase || config.providers?.openai?.apiBase || undefined,
        model: envModel || preset.model || defaults?.model || "gpt-4o",
      };
    }

    return {
      apiKey: envKey || config.providers?.openai?.apiKey || undefined,
      apiBase: envBase || config.providers?.openai?.apiBase || undefined,
      model: envModel || defaults?.model || "gpt-4o",
    };
  } catch {
    return {
      apiKey: envKey,
      apiBase: envBase,
      model: envModel || "gpt-4o",
    };
  }
}

export function createProviderFromEnv(): BaseProvider {
  const { apiKey, apiBase, model } = resolveProvider();
  const provider = new OpenaiProvider({ apiKey, apiBase, model });
  if (model) provider.setModel(model);
  return provider;
}

export function createProvider(
  apiKey?: string,
  apiBase?: string,
): BaseProvider {
  return new OpenaiProvider({ apiKey, apiBase });
}

export function resolveProviderInfo(): {
  name: string;
  apiKey?: string;
  apiBase?: string;
  model?: string;
} {
  return { name: "openai", ...resolveProvider() };
}
