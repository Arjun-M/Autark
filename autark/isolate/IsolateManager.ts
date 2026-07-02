import { exec as execCallback } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";

const execAsync = promisify(execCallback);

export interface IsolateManagerConfig {
  memoryLimitMb?: number;
  defaultTimeoutMs?: number;
  workspacePath?: string;
  allowedHosts?: string[];
  auditLog?: boolean;
  runtime?: "isolated-vm" | "vm2" | "subprocess";
}

export interface ExecOptions {
  timeoutMs?: number;
  env?: Record<string, string>;
  cwd?: string;
  stdin?: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  killed: boolean;
  killReason?: "timeout" | "oom" | "signal";
}

export interface EvalResult {
  value: unknown;
  logs: string[];
  error?: string;
  durationMs: number;
}

export class IsolateManager {
  private readonly workspacePath: string;
  private readonly defaultTimeoutMs: number;
  private readonly allowedHosts: string[];

  constructor(config: IsolateManagerConfig = {}) {
    this.workspacePath = path.resolve(config.workspacePath ?? path.join(os.tmpdir(), "autark-isolate"));
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? 10_000;
    this.allowedHosts = config.allowedHosts ?? [];
  }

  async exec(command: string, options: ExecOptions = {}): Promise<ExecResult> {
    const startedAt = Date.now();
    const cwd = this.resolveInsideWorkspace(options.cwd ?? ".");
    await fs.mkdir(cwd, { recursive: true });

    if (this.allowedHosts.length === 0 && this.looksLikeNetworkCommand(command)) {
      return {
        stdout: "",
        stderr: "Network blocked by IsolateManager policy",
        exitCode: 1,
        durationMs: Date.now() - startedAt,
        killed: false,
      };
    }

    try {
      const result = await execAsync(command, {
        cwd,
        timeout: options.timeoutMs ?? this.defaultTimeoutMs,
        env: { ...process.env, ...(options.env ?? {}) },
        encoding: "utf8",
        maxBuffer: 5 * 1024 * 1024,
      });

      return {
        stdout: String(result.stdout ?? ""),
        stderr: String(result.stderr ?? ""),
        exitCode: 0,
        durationMs: Date.now() - startedAt,
        killed: false,
      };
    } catch (error: unknown) {
      const err = error as {
        stdout?: string;
        stderr?: string;
        code?: number;
        killed?: boolean;
        signal?: string;
        message?: string;
      };
      return {
        stdout: String(err.stdout ?? ""),
        stderr: String(err.stderr ?? err.message ?? error),
        exitCode: typeof err.code === "number" ? err.code : 1,
        durationMs: Date.now() - startedAt,
        killed: Boolean(err.killed),
        killReason: err.killed ? "timeout" : err.signal ? "signal" : undefined,
      };
    }
  }

  async evalJS(code: string, options: { timeoutMs?: number; context?: Record<string, unknown> } = {}): Promise<EvalResult> {
    const startedAt = Date.now();
    const context = JSON.stringify(options.context ?? {});
    const safeCode = code.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    const wrapped = `const context = ${context};
Object.assign(globalThis, context);
try {
  const _v = await eval(\`${safeCode}\`);
  console.log(JSON.stringify({ value: _v }));
} catch (e) {
  console.error(JSON.stringify({ error: String(e?.message || e) }));
}
`;
    const tmpFile = path.join(os.tmpdir(), `autark-eval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mjs`);
    await fs.writeFile(tmpFile, wrapped, "utf8");
    const result = await this.exec(`node ${tmpFile}`, { timeoutMs: options.timeoutMs });
    await fs.unlink(tmpFile).catch(() => {});

    try {
      const parsed = JSON.parse((result.stdout || result.stderr).trim());
      return {
        value: parsed.value,
        logs: result.stdout ? [result.stdout] : [],
        error: parsed.error,
        durationMs: Date.now() - startedAt,
      };
    } catch {
      return {
        value: undefined,
        logs: result.stdout ? [result.stdout] : [],
        error: result.stderr || undefined,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  async writeFile(relativePath: string, content: string): Promise<void> {
    const target = this.resolveInsideWorkspace(relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf8");
  }

  async readFile(relativePath: string): Promise<string> {
    return fs.readFile(this.resolveInsideWorkspace(relativePath), "utf8");
  }

  mount(_hostPath: string, _sandboxPath?: string): void {
    throw new Error("Mounting host paths is not supported by the built-in subprocess isolate fallback.");
  }

  async destroy(): Promise<void> {
    return;
  }

  private resolveInsideWorkspace(targetPath: string): string {
    const resolved = path.resolve(this.workspacePath, targetPath);
    const relative = path.relative(this.workspacePath, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error(`Path escapes isolate workspace: ${targetPath}`);
    }
    return resolved;
  }

  private looksLikeNetworkCommand(command: string): boolean {
    return /\b(curl|wget|ssh|scp|sftp|ftp|nc|netcat|telnet|ping|nslookup|dig)\b/i.test(command);
  }
}
