import fs from "fs";
import path from "path";
import os from "os";
import { ToolRegistry } from "./registry.js";
import type { SubAgentManager } from "../subagents/index.js";
import { createIsolatedTerminalTool } from "../../isolate/IsolateToolAdapter.js";

function resolveSafePath(baseDir: string, userPath: string, restrictToBase: boolean): string {
  const resolved = path.resolve(baseDir, userPath);
  if (!restrictToBase) return resolved;
  const relative = path.relative(path.resolve(baseDir), resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Path escapes workspace: ${userPath}`);
  }
  return resolved;
}

function walkDir(dir: string, baseDir: string): string[] {
  const files: string[] = [];
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && entry.name !== "node_modules") files.push(...walkDir(full, baseDir));
      } else {
        files.push(path.relative(baseDir, full));
      }
    }
  } catch {}
  return files;
}

function matchGlob(file: string, pattern: string): boolean {
  const reStr = "^" + pattern
    .replace(/\./g, "\\.")
    .replace(/\*\*/g, "___GLOBSTAR___")
    .replace(/\*/g, "[^/]*")
    .replace(/___GLOBSTAR___/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(reStr).test(file);
}

function expandHome(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

function parseArgs(args: unknown): Record<string, unknown> {
  if (typeof args === "string") {
    try {
      return JSON.parse(args);
    } catch {
      return {};
    }
  }
  if (typeof args === "object" && args !== null) {
    return args as Record<string, unknown>;
  }
  return {};
}

export function registerFileTools(
  registry: ToolRegistry,
  workspace: string,
  subAgentManager?: SubAgentManager,
  useIsolatedVM?: boolean,
  restrictToWorkspace?: boolean,
  terminalEnabled?: boolean,
): void {
  const baseDir = path.resolve(expandHome(workspace));
  const restrict = restrictToWorkspace !== false;

  registry.register({
    name: "read_file",
    description: restrict
      ? "Read contents of a file from the workspace. Path is relative to workspace root."
      : "Read contents of a file. Path is relative to workspace root, or absolute for any accessible path.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path from workspace root" }
      },
      required: ["path"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const filePath = (parsed.path as string) || "";
      if (!filePath) return "Error: path is required";
      let fullPath: string;
      try { fullPath = resolveSafePath(baseDir, filePath, restrict); } catch (e) { return `Error: ${e}`; }
      if (!fs.existsSync(fullPath)) return `Error: File not found: ${filePath}`;
      try {
        const content = fs.readFileSync(fullPath, "utf-8");
        return content.slice(0, 10000);
      } catch (e) {
        return `Error: ${e}`;
      }
    },
  });

  registry.register({
    name: "write_file",
    description: "Write or overwrite a single file. Prefer create_files for writing multiple related files.",
    dangerous: true,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path from workspace root" },
        content: { type: "string", description: "Full content to write" },
        reason: { type: "string", description: "Why this file needs to be written" }
      },
      required: ["path", "content", "reason"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const filePath = (parsed.path as string) || "";
      const content = (parsed.content as string) || "";
      if (!filePath) return "Error: path is required";
      let fullPath: string;
      try { fullPath = resolveSafePath(baseDir, filePath, restrict); } catch (e) { return `Error: ${e}`; }
      const dir = path.dirname(fullPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      try {
        fs.writeFileSync(fullPath, content, "utf-8");
        return `File written: ${filePath}`;
      } catch (e) {
        return `Error: ${e}`;
      }
    },
  });

  if (terminalEnabled !== false) {
    if (useIsolatedVM) {
      const isolatedExec = createIsolatedTerminalTool({
        workspacePath: baseDir,
        timeoutMs: 120_000,
      });
      registry.register(isolatedExec as any);
    } else {
      registry.register({
        name: "terminal",
        description: "Execute a shell command in the workspace. Use for running scripts, installing packages, git operations, listing files, etc.",
        dangerous: true,
        parameters: {
          type: "object",
          properties: {
            command: { type: "string", description: "Shell command to execute" },
            timeout: { type: "number", description: "Timeout in seconds (default: 30, max: 120)" },
            reason: { type: "string", description: "Why this command needs to run" }
          },
          required: ["command", "reason"]
        },
        async execute(args) {
          const parsed = parseArgs(args);
          const command = (parsed.command as string) || "";
          if (!command) return "Error: command is required";
          const { execSync } = await import("child_process");
          try {
            const result = execSync(command, {
              cwd: baseDir,
              timeout: ((parsed.timeout as number) || 30) * 1000,
              encoding: "utf-8",
              maxBuffer: 5 * 1024 * 1024,
            });
            return String(result).slice(0, 5000);
          } catch (e: unknown) {
            return `Error: ${(e as { message?: string }).message || e}`;
          }
        },
      });
    }
  }

  registry.register({
    name: "create_files",
    description: "Create multiple files at once. Use this for batch file creation instead of calling write_file repeatedly (e.g. project scaffolding, multi-file scripts).",
    dangerous: true,
    parameters: {
      type: "object",
      properties: {
        files: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "Relative path from workspace root" },
              content: { type: "string", description: "Full content to write" },
              reason: { type: "string", description: "Why this file is needed" },
            },
            required: ["path", "content", "reason"],
          },
        },
        reason: { type: "string", description: "Overall reason for creating these files" },
      },
      required: ["files", "reason"],
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const files = (parsed.files || []) as { path?: string; content?: string }[];
      const results: string[] = [];
      for (const f of files) {
        const filePath = (f.path || "").replace(/^\/+/, "");
        const content = f.content || "";
        if (!filePath) { results.push("Error: path is required for a file"); continue; }
        let fullPath: string;
        try { fullPath = resolveSafePath(baseDir, filePath, restrict); } catch (e) {
          results.push(`Error: ${e}`); continue;
        }
        const dir = path.dirname(fullPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        try {
          fs.writeFileSync(fullPath, content, "utf-8");
          results.push("Created: " + filePath);
        } catch (e) {
          results.push("Error writing " + filePath + ": " + e);
        }
      }
      return results.join("\n");
    },
  });

  registry.register({
    name: "search_files",
    description: "Search the workspace for files. If the pattern contains glob characters like * or **, it finds files by name pattern. Otherwise, it searches file contents for the given text (case-insensitive regex). Use optional include to limit which files to search (e.g. *.ts, *.js).",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern to find files by name (e.g. **/*.ts), OR text/regex to search file contents" },
        include: { type: "string", description: "Optional glob filter to limit content search to certain file types (e.g. *.ts, *.js)" }
      },
      required: ["pattern"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const pattern = (parsed.pattern as string) || "";
      if (!pattern) return "Error: pattern is required";
      const includePattern = (parsed.include as string) || "";

      // If pattern contains glob characters, do filename matching
      if (/[\*\?]/.test(pattern)) {
        try {
          const all = walkDir(baseDir, baseDir);
          const matches = all.filter(f => matchGlob(f, pattern));
          if (matches.length === 0) return "No files found matching: " + pattern;
          if (matches.length > 50) return `Found ${matches.length} files (showing first 50):\n` + matches.slice(0, 50).join("\n");
          return `Found ${matches.length} files:\n` + matches.join("\n");
        } catch (e) {
          return `Error: ${e}`;
        }
      }

      // Otherwise, search file contents
      try {
        const all = walkDir(baseDir, baseDir);
        const filtered = includePattern ? all.filter(f => matchGlob(f, includePattern)) : all;
        const regex = new RegExp(pattern, "gi");
        const results: string[] = [];
        for (const file of filtered.slice(0, 200)) {
          try {
            const content = fs.readFileSync(path.join(baseDir, file), "utf-8");
            const lines = content.split("\n");
            for (let i = 0; i < lines.length; i++) {
              if (regex.test(lines[i])) {
                const line = lines[i].trim().slice(0, 200);
                results.push(`${file}:${i + 1}: ${line}`);
              }
            }
          } catch {}
        }
        if (results.length === 0) return "No matches found.";
        if (results.length > 50) return `Found ${results.length} matches (showing first 50):\n` + results.slice(0, 50).join("\n");
        return `Found ${results.length} matches:\n` + results.join("\n");
      } catch (e) {
        return `Error: ${e}`;
      }
    },
  });

  registry.register({
    name: "read_multiple",
    description: "Read multiple files at once. Use this to read several related files in a single call instead of calling read_file repeatedly.",
    parameters: {
      type: "object",
      properties: {
        paths: {
          type: "array",
          items: { type: "string", description: "Relative path from workspace root" },
          description: "Array of file paths to read"
        }
      },
      required: ["paths"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const paths = (parsed.paths || []) as string[];
      if (!paths.length) return "Error: paths array is required";
      const results: string[] = [];
      for (const filePath of paths) {
        if (!filePath) { results.push(`${filePath}: Error: invalid path`); continue; }
        let fullPath: string;
        try { fullPath = resolveSafePath(baseDir, filePath, restrict); } catch (e) { results.push(`${filePath}: Error: ${e}`); continue; }
        if (!fs.existsSync(fullPath)) { results.push(`${filePath}: Error: file not found`); continue; }
        try {
          const content = fs.readFileSync(fullPath, "utf-8");
          results.push(`=== ${filePath} ===\n${content.slice(0, 5000)}`);
        } catch (e) {
          results.push(`${filePath}: Error: ${e}`);
        }
      }
      return results.join("\n\n");
    },
  });

  registry.register({
    name: "edit_file",
    description: "Edit a file by searching for a string and replacing it. Use this for targeted edits instead of rewriting the entire file with write_file.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path from workspace root" },
        old: { type: "string", description: "The exact text to search for (must match exactly)" },
        new: { type: "string", description: "The replacement text" },
        reason: { type: "string", description: "Why this edit is needed" }
      },
      required: ["path", "old", "new", "reason"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const filePath = (parsed.path as string) || "";
      const oldStr = (parsed.old as string) || "";
      const newStr = (parsed.new as string) || "";
      if (!filePath) return "Error: path is required";
      if (!oldStr) return "Error: old text is required";
      let fullPath: string;
      try { fullPath = resolveSafePath(baseDir, filePath, restrict); } catch (e) { return `Error: ${e}`; }
      if (!fs.existsSync(fullPath)) return `Error: File not found: ${filePath}`;
      try {
        const content = fs.readFileSync(fullPath, "utf-8");
        if (!content.includes(oldStr)) return `Error: Could not find the specified text in ${filePath}`;
        const updated = content.replace(oldStr, newStr);
        fs.writeFileSync(fullPath, updated, "utf-8");
        return `Edited ${filePath}: replaced "${oldStr.slice(0, 50)}" with "${newStr.slice(0, 50)}"${oldStr.length > 50 || newStr.length > 50 ? "..." : ""}`;
      } catch (e) {
        return `Error: ${e}`;
      }
    },
  });
}

export { ToolRegistry, type Tool } from "./registry.js";
