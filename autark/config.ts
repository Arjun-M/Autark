import { readFileSync, writeFileSync, existsSync } from "fs";
import path from "path";
import os from "os";
import { z } from "zod";
import { ensureDir, expandHome, getProjectRoot, getAutarkDir, getDefaultWorkspace } from "./utils/helpers.js";

// ════════════════════════════════════════════════════════════════════════════
// Schema
// ════════════════════════════════════════════════════════════════════════════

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
  workspace: z.string().default(""),
  modelPreset: z.string().nullable().optional(),
  model: z.string().default(() => process.env.AI_MODEL || "gpt-4o"),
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
});

export type TelegramConfig = z.infer<typeof TelegramConfigSchema>;

export const WebuiConfigSchema = z.object({
  enabled: z.boolean().default(true),
  secret: z.string().nullable().optional(),
});

export type WebuiConfig = z.infer<typeof WebuiConfigSchema>;

export const ToolsConfigSchema = z.object({
  terminalEnabled: z.boolean().default(true),
  webSearchEnabled: z.boolean().default(true),
  webFetchEnabled: z.boolean().default(true),
  timeout: z.number().default(300),
  restrictToWorkspace: z.boolean().default(false),
  useIsolatedVM: z.boolean().default(true),
}).passthrough();

export type ToolsConfig = z.infer<typeof ToolsConfigSchema>;

export const UIConfigSchema = z.object({
  timezone: z.string().default("UTC"),
  theme: z.string().default("dark"),
});

export type UIConfig = z.infer<typeof UIConfigSchema>;

export const ConfigSchema = z.object({
  sessions: z.array(z.object({
    token: z.string(),
    createdAt: z.number(),
  })).default([]),
  agents: z.object({ defaults: AgentDefaultsSchema.default({}) }).default({}),
  channels: z.object({
    telegram: TelegramConfigSchema.default({}),
    webui: WebuiConfigSchema.default({}),
  }).default({}),
  providers: ProvidersConfigSchema.default({}),
  api: ApiConfigSchema.default({}),
  gateway: GatewayConfigSchema.default({}),
  tools: ToolsConfigSchema.default({}),
  ui: UIConfigSchema.default({}),
  modelPresets: z.record(z.object({
    model: z.string(),
    provider: z.string().default("auto"),
    apiKey: z.string().nullable().optional(),
    apiBase: z.string().nullable().optional(),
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

// ════════════════════════════════════════════════════════════════════════════
// Config-specific path utilities
// ════════════════════════════════════════════════════════════════════════════

export function getSessionDirPath(): string {
  return path.join(getAutarkDir(), "sessions");
}

export function isDefaultWorkspace(workspace: string): boolean {
  return expandHome(workspace) === getDefaultWorkspace();
}

// ════════════════════════════════════════════════════════════════════════════
// Config loader
// ════════════════════════════════════════════════════════════════════════════

let currentConfigPath: string | null = null;

export function setConfigPath(configPath: string): void {
  currentConfigPath = expandHome(configPath);
}

export function getConfigPath(): string {
  if (currentConfigPath) return currentConfigPath;
  return path.join(getAutarkDir(), "settings.json");
}

export function loadConfig(configPath?: string): Config {
  const fp = configPath || getConfigPath();
  let data: Record<string, unknown> = {};

  if (existsSync(fp)) {
    try {
      const raw = readFileSync(fp, "utf-8");
      data = JSON.parse(raw);
    } catch (e) {
      console.warn(`Failed to load config from ${fp}: ${e}`);
    }
  } else {
    const legacyPath = path.join(getAutarkDir(), "config.json");
    if (existsSync(legacyPath)) {
      try {
        data = JSON.parse(readFileSync(legacyPath, "utf-8"));
        const uiPath = path.join(getAutarkDir(), "webui-settings.json");
        if (existsSync(uiPath)) {
          const uiData = JSON.parse(readFileSync(uiPath, "utf-8"));
          data.ui = { timezone: uiData.timezone || "UTC", theme: uiData.theme || "dark" };
        }
        saveConfig(validateConfig(data), fp);
      } catch { /* ignore */ }
    }
  }

  const rawDefaults = (data.agents as Record<string, any>)?.defaults;
  if (process.env.AI_MODEL && (!rawDefaults || rawDefaults.model === undefined)) {
    if (!data.agents) data.agents = {};
    if (!(data.agents as Record<string, any>).defaults) (data.agents as Record<string, any>).defaults = {};
    (data.agents as Record<string, any>).defaults.model = process.env.AI_MODEL;
  }
  if (process.env.AI_PROVIDER && (!rawDefaults || rawDefaults.provider === undefined)) {
    if (!data.agents) data.agents = {};
    if (!(data.agents as Record<string, any>).defaults) (data.agents as Record<string, any>).defaults = {};
    (data.agents as Record<string, any>).defaults.provider = process.env.AI_PROVIDER;
  }

  return validateConfig(data);
}

export function saveConfig(config: Config, configPath?: string): void {
  const fp = configPath || getConfigPath();
  const dir = fp.substring(0, fp.lastIndexOf("/"));
  ensureDir(dir);
  writeFileSync(fp, JSON.stringify(config, null, 2), "utf-8");
}

export function getDataDir(): string {
  return getAutarkDir();
}

export function getSessionDir(): string {
  return path.join(getAutarkDir(), "sessions");
}

export interface ModelEntry {
  id: string;
  provider: string;
  base_url: string;
  key: string;
  max_token: number;
  temperature: number;
  enabled: boolean;
}

export interface ModelsConfig {
  models: ModelEntry[];
}

export function getModelsPath(): string {
  return path.join(getAutarkDir(), "models.json");
}

export function loadModels(): ModelsConfig {
  const fp = getModelsPath();
  if (existsSync(fp)) {
    try {
      const raw = readFileSync(fp, "utf-8");
      return JSON.parse(raw);
    } catch {
      return { models: [] };
    }
  }
  return { models: [] };
}

export function saveModels(config: ModelsConfig): void {
  const fp = getModelsPath();
  const dir = fp.substring(0, fp.lastIndexOf("/"));
  ensureDir(dir);
  writeFileSync(fp, JSON.stringify(config, null, 2), "utf-8");
}

export function bootstrapModelsFromEnv(): void {
  const envModel = process.env.AI_MODEL;
  if (!envModel) return;

  const envProvider = process.env.AI_PROVIDER || "openai";
  const envBase = process.env.AI_BASE_URL || "https://api.openai.com/v1";
  const envKey = process.env.AI_API_KEY || process.env.AI_API_TOKEN || "";

  const config = loadModels();

  const exists = config.models.some(m => m.id === envModel && m.base_url === envBase);
  if (!exists) {
    config.models.push({
      id: envModel,
      provider: envProvider,
      base_url: envBase,
      key: envKey,
      max_token: 8192,
      temperature: 0.1,
      enabled: true
    });
    saveModels(config);
  }
}
