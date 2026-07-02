import type { IToolSpec } from "../agent/subagents/types.js";
import { IsolateManager } from "./IsolateManager.js";

export function createIsolatedTerminalTool(config: {
  workspacePath: string;
  memoryLimitMb?: number;
  timeoutMs?: number;
}): IToolSpec {
  const isolate = new IsolateManager({
    workspacePath: config.workspacePath,
    memoryLimitMb: config.memoryLimitMb ?? 128,
    defaultTimeoutMs: config.timeoutMs ?? 30_000,
    auditLog: true,
    runtime: "subprocess",
  });

  return {
    name: "terminal",
    description: "Execute a shell command in an isolated workspace sandbox.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell command to run" },
        timeout: { type: "number", description: "Timeout in seconds" },
        reason: { type: "string", description: "Why this command needs to run" },
      },
      required: ["command", "reason"],
    },
    dangerous: false,
    async execute(args: unknown) {
      let parsed: Record<string, unknown> = {};
      if (typeof args === "string") {
        try {
          parsed = JSON.parse(args || "{}");
        } catch {
          parsed = {};
        }
      } else if (typeof args === "object" && args !== null) {
        parsed = args as Record<string, unknown>;
      }
      const command = String(parsed.command || "");
      if (!command) return "Error: command is required";

      const timeoutSeconds = typeof parsed.timeout === "number" ? parsed.timeout : undefined;
      const result = await isolate.exec(command, {
        timeoutMs: timeoutSeconds ? timeoutSeconds * 1000 : undefined,
      });

      if (result.killed) {
        return `Command killed (${result.killReason ?? "unknown"}): ${result.stderr}`;
      }

      return result.stdout + (result.stderr ? `\n[stderr] ${result.stderr}` : "");
    },
  };
}
