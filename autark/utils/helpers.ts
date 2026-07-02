import fs from "fs";
import path from "path";
import os from "os";

export function getProjectRoot(): string {
  let dir = import.meta.dirname || process.cwd();
  for (let i = 0; i < 10; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dir;
}

export function getAutarkDir(): string {
  return path.join(getProjectRoot(), ".autark");
}

export function expandHome(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

export function getWorkspacePath(configWorkspace: string): string {
  if (!configWorkspace || configWorkspace === "~/.autark/workspace") return getDefaultWorkspace();
  return expandHome(configWorkspace);
}

export function getDefaultWorkspace(): string {
  return path.join(getProjectRoot(), "workspace");
}

export function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function initAutarkStructure(): void {
  const dirs = [
    getAutarkDir(),
    path.join(getAutarkDir(), "sessions"),
    getDefaultWorkspace(),
  ];
  for (const dir of dirs) {
    ensureDir(dir);
  }
}

export function resolveEnvVars(obj: unknown): unknown {
  if (typeof obj === "string") {
    return obj.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
      const value = process.env[name];
      if (value === undefined) {
        throw new Error(`Environment variable '${name}' is not set`);
      }
      return value;
    });
  }
  if (Array.isArray(obj)) return obj.map(item => resolveEnvVars(item));
  if (obj && typeof obj === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      result[k] = resolveEnvVars(v);
    }
    return result;
  }
  return obj;
}

export function truncateText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 3) + "...";
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function copyRecursive(src: string, dest: string): void {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  const items = fs.readdirSync(src);
  for (const item of items) {
    const s = path.join(src, item);
    const d = path.join(dest, item);
    const stat = fs.statSync(s);
    if (stat.isDirectory()) {
      copyRecursive(s, d);
    } else if (!fs.existsSync(d)) {
      fs.copyFileSync(s, d);
    }
  }
}

export function syncTemplates(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  ensureDir(dest);
  copyRecursive(src, dest);
}

export function syncWorkspaceTemplates(workspace: string): void {
  const src = path.join(import.meta.dirname, "../templates");
  syncTemplates(src, workspace);
}

export function readJsonFile<T>(filepath: string, fallback: T): T {
  if (!fs.existsSync(filepath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filepath, "utf-8"));
  } catch {
    return fallback;
  }
}

export function writeJsonFile(filepath: string, data: unknown): void {
  const dir = filepath.substring(0, filepath.lastIndexOf("/"));
  ensureDir(dir);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2), "utf-8");
}