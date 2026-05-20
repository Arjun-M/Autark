import { z } from "zod";

export const ChannelsConfigSchema = z.object({
  sendProgress: z.boolean().default(true),
  sendToolHints: z.boolean().default(false),
  showReasoning: z.boolean().default(true),
  sendMaxRetries: z.number().int().min(0).max(10).default(3),
}).passthrough();

export type ChannelsConfig = z.infer<typeof ChannelsConfigSchema>;

export const DreamConfigSchema = z.object({
  intervalH: z.number().int().min(1).default(2),
  modelOverride: z.string().nullable().optional(),
  maxBatchSize: z.number().int().min(1).default(20),
  maxIterations: z.number().int().min(1).default(15),
});

export type DreamConfig = z.infer<typeof DreamConfigSchema>;

export const AgentDefaultsSchema = z.object({
  workspace: z.string().default("~/.autark/workspace"),
  modelPreset: z.string().nullable().optional(),
  model: z.string().default("gpt-4o"),
  provider: z.string().default("openai"),
  maxTokens: z.number().default(8192),
  contextWindowTokens: z.number().default(128000),
  temperature: z.number().default(0.1),
  fallbackModels: z.array(z.string()).default([]),
  maxToolIterations: z.number().default(200),
  maxToolResultChars: z.number().default(16000),
  toolHintMaxLength: z.number().min(20).max(500).default(40),
  reasoningEffort: z.string().nullable().optional(),
  timezone: z.string().default("UTC"),
  botName: z.string().default("autark"),
  botIcon: z.string().default("🔥"),
  unifiedSession: z.boolean().default(false),
  disabledSkills: z.array(z.string()).default([]),
  sessionTtlMinutes: z.number().int().min(0).default(0),
  maxMessages: z.number().int().min(0).default(120),
  consolidationRatio: z.number().min(0.1).max(0.95).default(0.5),
  dream: DreamConfigSchema.default({}),
});

export type AgentDefaults = z.infer<typeof AgentDefaultsSchema>;

export const ProvidersConfigSchema = z.object({
  openai: z.object({ apiKey: z.string().nullable().optional(), apiBase: z.string().nullable().optional() }).default({}),
  openrouter: z.object({ apiKey: z.string().nullable().optional(), apiBase: z.string().nullable().optional() }).default({}),
  ollama: z.object({ apiKey: z.string().nullable().optional(), apiBase: z.string().nullable().optional() }).default({}),
}).passthrough();

export type ProvidersConfig = z.infer<typeof ProvidersConfigSchema>;

export const ApiConfigSchema = z.object({
  host: z.string().default("127.0.0.1"),
  port: z.number().default(8900),
  timeout: z.number().default(120.0),
});

export type ApiConfig = z.infer<typeof ApiConfigSchema>;

export const GatewayConfigSchema = z.object({
  host: z.string().default("127.0.0.1"),
  port: z.number().default(18790),
  heartbeat: z.object({
    enabled: z.boolean().default(true),
    intervalS: z.number().default(1800),
  }).default({}),
});

export type GatewayConfig = z.infer<typeof GatewayConfigSchema>;

export const TelegramConfigSchema = z.object({
  enabled: z.boolean().default(false),
  token: z.string().nullable().optional(),
  allowedUsers: z.array(z.string()).default([]),
  botName: z.string().default("autark"),
  botIcon: z.string().default("🤖"),
});

export type TelegramConfig = z.infer<typeof TelegramConfigSchema>;

export const WebuiConfigSchema = z.object({
  enabled: z.boolean().default(true),
  secret: z.string().nullable().optional(),
});

export type WebuiConfig = z.infer<typeof WebuiConfigSchema>;

export const ToolsConfigSchema = z.object({
  execEnabled: z.boolean().default(true),
  webSearchEnabled: z.boolean().default(true),
  webFetchEnabled: z.boolean().default(true),
  timeout: z.number().default(300),
  restrictToWorkspace: z.boolean().default(false),
}).passthrough();

export type ToolsConfig = z.infer<typeof ToolsConfigSchema>;

export const ConfigSchema = z.object({
  agents: z.object({ defaults: AgentDefaultsSchema.default({}) }).default({}),
  channels: z.object({
    telegram: TelegramConfigSchema.default({}),
    webui: WebuiConfigSchema.default({}),
  }).default({}),
  providers: ProvidersConfigSchema.default({}),
  api: ApiConfigSchema.default({}),
  gateway: GatewayConfigSchema.default({}),
  tools: ToolsConfigSchema.default({}),
  modelPresets: z.record(z.object({
    model: z.string(),
    provider: z.string().default("auto"),
    maxTokens: z.number().default(8192),
    temperature: z.number().default(0.1),
  })).default({}),
});

export type Config = z.infer<typeof ConfigSchema>;

export function validateConfig(data: unknown): Config {
  const result = ConfigSchema.safeParse(data);
  if (!result.success) {
    const errors = result.error.errors.map(e => `${e.path.join(".")}: ${e.message}`);
    throw new Error(`Config validation failed:\n${errors.join("\n")}`);
  }
  return result.data;
}