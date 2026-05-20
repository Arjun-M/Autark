import fs from "fs";
import path from "path";
import os from "os";
import { ToolRegistry } from "./registry.js";
import { summarizeSearchResults } from "../subagents/search-summarizer.js";
import type { LLMProvider } from "../../providers/base.js";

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

function parseArgs(args: Record<string, unknown> | string): Record<string, unknown> {
  if (typeof args === "string") {
    try {
      return JSON.parse(args);
    } catch {
      return {};
    }
  }
  return args;
}

export function registerFileTools(registry: ToolRegistry, workspace: string, provider?: LLMProvider): void {
  const baseDir = expandHome(workspace);

  registry.register({
    name: "read_file",
    description: "Read contents of a file from the workspace. Path is relative to workspace root.",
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
      const fullPath = path.join(baseDir, filePath);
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
      const fullPath = path.join(baseDir, filePath);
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

  registry.register({
    name: "exec",
    description: "Execute a shell command in the workspace. Use for running scripts, installing packages, git operations, listing files, etc.",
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

  registry.register({
    name: "create_files",
    description: "Create multiple files at once. Use this for batch file creation instead of calling write_file repeatedly (e.g. project scaffolding, multi-file scripts).",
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
        const fullPath = path.join(baseDir, filePath);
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
    name: "web_fetch",
    description: "Fetch content from a URL. Use when the user asks you to browse, fetch, or look up something online.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full URL to fetch (including https://)" }
      },
      required: ["url"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const url = (parsed.url as string) || "";
      if (!url) return "Error: url is required";
      try {
        const { default: axios } = await import("axios");
        const res = await axios.get(url, { timeout: 15000, headers: { "User-Agent": "Mozilla/5.0" } });
        return String(res.data).slice(0, 10000);
      } catch (e) {
        return `Error: ${e}`;
      }
    },
  });

  registry.register({
    name: "search_web",
    description: "Search the web using DuckDuckGo. Returns summaries, related topics, and links. Use this when the user asks you to search, look up, or find information online.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" }
      },
      required: ["query"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const query = (parsed.query as string) || "";
      if (!query) return "Error: query is required";
      try {
        const { default: axios } = await import("axios");
        const res = await axios.get("https://api.duckduckgo.com/", {
          params: { q: query, format: "json", no_html: 1, skip_disambig: 1 },
          timeout: 10000,
        });
        const data = res.data;
        const parts: string[] = [];
        if (data.Abstract) {
          parts.push(`Summary: ${data.Abstract.slice(0, 2000)}`);
          if (data.AbstractURL) parts.push(`Source: ${data.AbstractURL}`);
        }
        if (data.Answer) parts.push(`Answer: ${data.Answer}`);
        if (data.RelatedTopics?.length) {
          const topics = data.RelatedTopics.slice(0, 10);
          parts.push("Related:");
          for (const t of topics) {
            if (t.Text) parts.push(`  - ${t.Text.slice(0, 300)}`);
            if (t.FirstURL) parts.push(`    ${t.FirstURL}`);
          }
        }
        if (data.Results?.length) {
          const results = data.Results.slice(0, 5);
          parts.push("Results:");
          for (const r of results) {
            if (r.Text) parts.push(`  - ${r.Text.slice(0, 300)}`);
            if (r.FirstURL) parts.push(`    ${r.FirstURL}`);
          }
        }
        const rawText = parts.length ? parts.join("\n") : "No results found.";
        if (provider) {
          return await summarizeSearchResults(provider, query, rawText);
        }
        return rawText;
      } catch (e) {
        return `Error: ${e}`;
      }
    },
  });

  registry.register({
    name: "glob_search",
    description: "Find files by glob pattern (e.g. **/*.ts, src/**/*.js). Searches the workspace recursively. Use this to locate files matching a pattern.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern to search (e.g. **/*.ts, src/**/*.css, *test*)" }
      },
      required: ["pattern"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const pattern = (parsed.pattern as string) || "";
      if (!pattern) return "Error: pattern is required";
      try {
        const all = walkDir(baseDir, baseDir);
        const matches = all.filter(f => matchGlob(f, pattern));
        if (matches.length === 0) return "No files found matching: " + pattern;
        if (matches.length > 50) return `Found ${matches.length} files (showing first 50):\n` + matches.slice(0, 50).join("\n");
        return `Found ${matches.length} files:\n` + matches.join("\n");
      } catch (e) {
        return `Error: ${e}`;
      }
    },
  });

  registry.register({
    name: "grep_search",
    description: "Search file contents for a case-insensitive regex pattern. Returns matching file paths and line numbers. Use this to find code, text, or patterns across the workspace.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regex or text to search for (case-insensitive)" },
        include: { type: "string", description: "Optional glob filter (e.g. *.ts, *.js) to limit which files to search" }
      },
      required: ["pattern"]
    },
    async execute(args) {
      const parsed = parseArgs(args);
      const pattern = (parsed.pattern as string) || "";
      if (!pattern) return "Error: pattern is required";
      const includePattern = (parsed.include as string) || "";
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
        const fullPath = path.join(baseDir, filePath);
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
      const fullPath = path.join(baseDir, filePath);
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