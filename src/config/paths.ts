import path from "path";
import os from "os";

function expandHome(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

export function getProjectRoot(): string {
  return path.resolve(import.meta.dirname, "..");
}

export function getAutarkDir(): string {
  return path.join(getProjectRoot(), ".autark");
}

export function getConfigDir(): string {
  return expandHome("~/.autark");
}

export function getWorkspacePath(configWorkspace: string): string {
  return expandHome(configWorkspace);
}

export function getDefaultWorkspace(): string {
  return path.join(getAutarkDir(), "workspace");
}

export function getSessionDirPath(): string {
  return path.join(getAutarkDir(), "sessions");
}

export function getLogDirPath(): string {
  return path.join(getAutarkDir(), "logs");
}

export function getCronDirPath(): string {
  return path.join(getAutarkDir(), "cron");
}

export function getCliHistoryPath(): string {
  return path.join(getAutarkDir(), "cli_history");
}

export function isDefaultWorkspace(workspace: string): boolean {
  return expandHome(workspace) === expandHome("~/.autark/workspace");
}