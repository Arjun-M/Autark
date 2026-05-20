import { readFileSync, writeFileSync, existsSync } from "fs";
import path from "path";
import { validateConfig, type Config } from "./schema.js";
import { ensureDir, expandHome, getProjectRoot, getAutarkDir } from "../utils/helpers.js";

let currentConfigPath: string | null = null;

export function setConfigPath(configPath: string): void {
  currentConfigPath = expandHome(configPath);
}

export function getConfigPath(): string {
  if (currentConfigPath) return currentConfigPath;
  return path.join(getAutarkDir(), "config.json");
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

export function getCronDir(): string {
  return path.join(getAutarkDir(), "cron");
}

export function getSessionDir(): string {
  return path.join(getAutarkDir(), "sessions");
}

export function getLogDir(): string {
  return path.join(getAutarkDir(), "logs");
}

export type { Config } from "./schema.js";