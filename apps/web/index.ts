import Fastify, { type FastifyRequest, type FastifyReply } from "fastify";
import fastifyStatic from "@fastify/static";
import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";
import crypto from "crypto";
import * as cron from "node-cron";
import type { Config } from "../../autark/config.js";
import { loadConfig, saveConfig, loadModels, saveModels, bootstrapModelsFromEnv } from "../../autark/config.js";
import { getAutarkDir, getDefaultWorkspace, getWorkspacePath } from "../../autark/utils/helpers.js";
import { SessionManager } from "../../autark/session/manager.js";
import { EventTriggerService } from "../../autark/triggers/index.js";
import { convertContentToText, type AIAgent } from "../../autark/agent/agent.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = (() => {
  // Check relative to compiled output (dist/apps/web/dist)
  const compiled = path.resolve(__dirname, "dist");
  if (fs.existsSync(compiled)) return compiled;
  // Check relative to project root for built Vite output (apps/web/dist)
  const projectDist = path.resolve(__dirname, "..", "..", "..", "apps", "web", "dist");
  if (fs.existsSync(projectDist)) return projectDist;
  return compiled;
})();
const USAGE_PATH = path.resolve(getAutarkDir(), "usage.json");
const CRON_PATH = path.resolve(getAutarkDir(), "cron.json");
const SOUL_PATH = path.resolve(getAutarkDir(), "SOUL.md");
const DEFAULT_SOUL = `# SOUL — Agent Identity & Persona\n\nYou are an autonomous AI agent. Define your persona here.\n`;

// ── Pending approvals per session (in-memory only) ──────────
// Each entry is a resolve function from a Promise created in the onApproval callback.
const pendingApprovalResolvers = new Map<string, (approved: boolean) => void>();
const activeApprovals = new Map<string, { toolName: string; args: Record<string, unknown> }>();

// ── Pending question resolvers per session ───────────────────
const pendingQuestionResolvers = new Map<string, (answer: string) => void>();

// ── SSE client registry ──────────────────────────────────────
// Maps sessionId → Set of response objects to fan-out events
const sseClients = new Map<string, Set<FastifyReply>>();

// ── Per-session partial stream state for SSE reconnects (edge 3.5) ──────────
// Tracks the in-flight token buffer and accumulated thinking steps so that a
// new SSE connection opened mid-stream can send a meaningful init event.
const streamState = new Map<string, {
  buffer: string;
  thinkingSteps: Array<{ step: string; timestamp: number; details?: Record<string, unknown> }>;
  toolStatuses: any[];
  active: boolean;
}>();

function sseEmit(sessionId: string, event: string, data: unknown): void {
  const clients = sseClients.get(sessionId);
  if (!clients) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const reply of clients) {
    // Edge case 1.4: wrap each write in try/catch for disconnected clients
    try { (reply.raw as any).write(payload); } catch { /* client disconnected */ }
  }
}

// ── System info helpers ──────────────────────────────────────
function getCPUPercent(): number {
  const cpus = os.cpus();
  let idle = 0, total = 0;
  for (const cpu of cpus) {
    for (const type in cpu.times) {
      total += (cpu.times as Record<string, number>)[type] || 0;
    }
    idle += cpu.times.idle || 0;
  }
  const percent = 100 - Math.round((idle / total) * 100);
  return isNaN(percent) ? 0 : percent;
}

// Track CPU over time for delta calculation
let lastCPUInfo = os.cpus().map(c => ({ idle: c.times.idle, total: Object.values(c.times).reduce((a, b) => a + b, 0) }));
let lastCPUCheck = Date.now();

// ── In-memory heartbeat history (graph data) ────────────────
const MAX_HEARTBEAT_HISTORY = 30;
const heartbeatHistory: { timestamp: number; cpu: number; memory: number; disk: number }[] = [];

function recordHeartbeat(cpu: number, memory: number, disk: number): void {
  heartbeatHistory.push({ timestamp: Date.now(), cpu, memory, disk });
  if (heartbeatHistory.length > MAX_HEARTBEAT_HISTORY) heartbeatHistory.shift();
}

function getCPUUsage(): number {
  const cpus = os.cpus();
  let idleDelta = 0, totalDelta = 0;
  for (let i = 0; i < cpus.length; i++) {
    const total = Object.values(cpus[i].times).reduce((a, b) => a + b, 0);
    const idle = cpus[i].times.idle || 0;
    if (lastCPUInfo[i]) {
      idleDelta += idle - lastCPUInfo[i].idle;
      totalDelta += total - lastCPUInfo[i].total;
    }
    lastCPUInfo[i] = { idle, total };
  }
  const percent = totalDelta > 0 ? Math.round((1 - idleDelta / totalDelta) * 100) : 0;
  lastCPUCheck = Date.now();
  return Math.min(100, Math.max(0, percent));
}

function getUsageSummary(): { totalPrompt: number; totalCompletion: number; totalCached: number; totalCalls: number } {
  try {
    if (fs.existsSync(USAGE_PATH)) {
      const entries = JSON.parse(fs.readFileSync(USAGE_PATH, "utf-8"));
      const totalPrompt = entries.reduce((s: number, e: { promptTokens?: number }) => s + (e.promptTokens || 0), 0);
      const totalCompletion = entries.reduce((s: number, e: { completionTokens?: number }) => s + (e.completionTokens || 0), 0);
      const totalCached = entries.reduce((s: number, e: { cachedTokens?: number }) => s + (e.cachedTokens || 0), 0);
      const totalCalls = entries.length;
      return { totalPrompt, totalCompletion, totalCached, totalCalls };
    }
  } catch {}
  return { totalPrompt: 0, totalCompletion: 0, totalCached: 0, totalCalls: 0 };
}

function getDiskInfo(): { total: number; free: number; used: number; usagePercent: number } {
  try {
    const drive = process.cwd().split(path.sep)[0] || "C:";
    const stats = fs.statfsSync(drive + path.sep);
    const total = stats.blocks * stats.bsize;
    const free = stats.bfree * stats.bsize;
    const used = total - free;
    const usagePercent = total > 0 ? Math.round((used / total) * 100) : 0;
    return { total, free, used, usagePercent };
  } catch {
    return { total: 0, free: 0, used: 0, usagePercent: 0 };
  }
}

// ── In-memory log ring buffer ────────────────────────────────
const MAX_LOGS = 500;
const logBuffer: { timestamp: string; level: string; message: string }[] = [];

function captureLog(level: string, message: string): void {
  const ts = new Date().toISOString().slice(11, 19);
  logBuffer.push({ timestamp: ts, level, message });
  if (logBuffer.length > MAX_LOGS) logBuffer.shift();
}

// Patch console.log/warn/error to capture logs
const origLog = console.log;
const origWarn = console.warn;
const origError = console.error;
console.log = (...args: unknown[]) => { captureLog("INFO", args.join(" ")); origLog(...args); };
console.warn = (...args: unknown[]) => { captureLog("WARN", args.join(" ")); origWarn(...args); };
console.error = (...args: unknown[]) => { captureLog("ERROR", args.join(" ")); origError(...args); };

// ── Auth session store (persisted in settings.json) ──────────
function validateToken(token: string): boolean {
  if (!token) return false;
  const cfg = loadConfig();
  const ttlMs = (cfg.agents?.defaults?.sessionTtlMinutes || 0) * 60000 || 86400000;
  const now = Date.now();
  const toDelete: string[] = [];
  const valid = cfg.sessions.some(s => {
    if (s.token === token) {
      if (now - s.createdAt > ttlMs) {
        toDelete.push(s.token);
        return false;
      }
      return true;
    }
    return false;
  });
  if (toDelete.length > 0) {
    cfg.sessions = cfg.sessions.filter(s => !toDelete.includes(s.token));
    saveConfig(cfg);
  }
  return valid;
}

export let _secretKey = "";
export function getSecretKey(): string {
  if (!_secretKey) _secretKey = process.env.AUTARK_SECRET_KEY || crypto.randomUUID();
  return _secretKey;
}

// ── WebUI Channel ────────────────────────────────────────────
export class WebUIChannel {
  name = "webui";
  secretKey = "";
  private app!: ReturnType<typeof Fastify>;
  private sessions = new SessionManager();
  private started = false;
  private running = false;
  private agent?: AIAgent;
  private config?: Config;
  private scheduledTasks = new Map<string, cron.ScheduledTask>();
  private triggerService: EventTriggerService = new EventTriggerService();

  public loadTasksInternal(): any[] {
    try {
      if (fs.existsSync(CRON_PATH)) {
        return JSON.parse(fs.readFileSync(CRON_PATH, "utf-8"));
      }
    } catch { /* ignore */ }
    return [];
  }

  public saveTasksInternal(tasks: any[]): void {
    const dir = path.dirname(CRON_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CRON_PATH, JSON.stringify(tasks, null, 2), "utf-8");
  }

  public scheduleAllTasks(): void {
    // Stop all currently scheduled tasks
    for (const task of this.scheduledTasks.values()) {
      task.stop();
    }
    this.scheduledTasks.clear();

    const tasks = this.loadTasksInternal();
    for (const task of tasks) {
      if (!task.enabled) continue;
      if (!cron.validate(task.schedule)) {
        console.warn(`[Cron Service] Invalid schedule format for task ${task.name}: ${task.schedule}`);
        continue;
      }

      try {
        const scheduled = cron.schedule(task.schedule, async () => {
          console.log(`[Cron Service] Running scheduled task: ${task.name}`);

          // Update lastRun in CRON_PATH
          const updatedTasks = this.loadTasksInternal();
          const tIdx = updatedTasks.findIndex((t: any) => t.id === task.id);
          if (tIdx !== -1) {
            updatedTasks[tIdx].lastRun = Date.now();
            this.saveTasksInternal(updatedTasks);
          }

          if (this.agent) {
            try {
              const sessionId = `cron-${task.id}`;
              const session = this.sessions.getOrCreate(sessionId);
              session.metadata = { ...session.metadata, title: `Cron: ${task.name}`, isCron: true };

              // Clear previous history for clean execution
              session.clear();
              session.addMessage("user", [{ type: "text", value: task.systemPrompt }]);
              this.sessions.save(session);

              const chatId = `webui:${sessionId}`;
              const result = await this.agent.processMessage({
                channel: "webui",
                chatId,
                content: task.systemPrompt,
                useMessageTool: false,
                history: [{ role: "user", content: task.systemPrompt }],
                callbacks: {
                  onDelta: (token) => { sseEmit(sessionId, "token", { delta: token }); },
                },
              });

              // Edge 2.1: save session after processMessage returns
              if (result.content != null) {
                let parts: any[];
                try { parts = JSON.parse(result.content); } catch { parts = [{ type: "text", value: result.content }]; }
                session.addMessage("assistant", Array.isArray(parts) ? parts : [{ type: "text", value: result.content }]);
                this.sessions.save(session);
              }
            } catch (err) {
              console.error(`[Cron Service] Error running task ${task.name}:`, err);
            }
          }
        });
        this.scheduledTasks.set(task.id, scheduled);
      } catch (err) {
        console.error(`[Cron Service] Failed to schedule task ${task.name}:`, err);
      }
    }
  }

  /** Wire in a pre-configured EventTriggerService (optional — one is created by default) */
  setTriggerService(service: EventTriggerService): void {
    this.triggerService = service;
  }

  async start(
    config: Config,
    agent: AIAgent,
  ): Promise<void> {
    this.secretKey = getSecretKey();
    this.config = config;
    this.agent = agent;
    bootstrapModelsFromEnv();
    // Clean up expired chat sessions
    const ttl = config.agents?.defaults?.sessionTtlMinutes || 0;
    if (ttl > 0) {
      const cleaned = this.sessions.cleanupExpired(ttl);
      if (cleaned > 0) console.log(`[WebUI] Cleaned up ${cleaned} expired sessions`);
    }

    // Listen for trigger events and forward them via SSE to the matching session
    const getSessionIdFromChatId = (chatId: string): string => {
      if (chatId.startsWith("webui:")) {
        return chatId.slice("webui:".length);
      }
      return chatId;
    };

    this.triggerService.on("trigger:progress", (ev: { ctx: { chatId: string }; content: string }) => {
      const sessionId = getSessionIdFromChatId(ev.ctx.chatId);
      sseEmit(sessionId, "thinking_step", { step: ev.content, timestamp: Date.now() });
    });

    this.triggerService.on("trigger:result", (ev: { trigger: any; ctx: { chatId: string; channel: string }; output: string; target: string }) => {
      const sessionId = getSessionIdFromChatId(ev.ctx.chatId);
      if (ev.target === "originating") {
        const content = `**[${ev.trigger.action.agentType} Agent]** ${ev.output}`;
        const parts = [{ type: "text", value: content }];
        
        const session = this.sessions.getOrCreate(sessionId);
        session.addMessage("assistant", parts);
        this.sessions.save(session);

        sseEmit(sessionId, "message", {
          role: "assistant",
          content: parts,
          timestamp: Date.now(),
        });
        sseEmit(sessionId, "thinking", { active: false });
        sseEmit(sessionId, "done", {});
      }
    });

    this.triggerService.on("trigger:error", (ev: { trigger: any; ctx: { chatId: string }; error: string }) => {
      const sessionId = getSessionIdFromChatId(ev.ctx.chatId);
      sseEmit(sessionId, "thinking", { active: false });
      sseEmit(sessionId, "done", {});
    });

    const port = config.gateway?.port || 18790;
    const host = config.gateway?.host || "127.0.0.1";

    this.app = Fastify({ logger: false });

    // Handle empty JSON bodies gracefully to prevent FST_ERR_CTP_EMPTY_JSON_BODY
    this.app.addContentTypeParser("application/json", { parseAs: "string" }, (req: any, body: string, done: any) => {
      try {
        const json = JSON.parse(body || "{}");
        done(null, json);
      } catch (err: any) {
        err.statusCode = 400;
        done(err);
      }
    });

    // ── API plugin (scoped, with auth) ───────────────────────
    const self = this;
    await this.app.register(async function apiPlugin(fastify: any) {
      // Auth endpoints (no auth required)
      fastify.get("/api/auth/status", async () => {
        return { enabled: true };
      });

      fastify.post("/api/auth/login", async (req: FastifyRequest, reply: FastifyReply) => {
        const body = req.body as Record<string, unknown> || {};
        const secret = String(body.secret || "").trim();
        if (secret !== self.secretKey) {
          reply.status(401).send({ error: "Invalid secret" });
          return;
        }
        const token = crypto.randomUUID();
        const cfg = loadConfig();
        cfg.sessions.push({ token, createdAt: Date.now() });
        saveConfig(cfg);
        return { token };
      });

      // Auth hook for all other /api/* routes in this plugin
      fastify.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
        if (req.url.startsWith("/api/auth/")) return;
        const auth = req.headers.authorization || "";
        let token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
        if (!token && req.url.startsWith("/api/stream/")) {
          const query = req.query as Record<string, string>;
          token = query.token || "";
        }
        if (!token || !validateToken(token)) {
          reply.status(401).send({ error: "Unauthorized" });
        }
      });

      // REST API endpoints
      fastify.get("/api/heartbeat", async () => {
        const memTotal = os.totalmem();
        const memFree = os.freemem();
        const memUsed = memTotal - memFree;
        const memPercent = memTotal > 0 ? Math.round((memUsed / memTotal) * 100) : 0;
        const disk = getDiskInfo();
        const cpu = getCPUUsage();
        recordHeartbeat(cpu, memPercent, disk.usagePercent);
        const usage = getUsageSummary();
        return {
          status: "ok",
          uptime: os.uptime(),
          cpu,
          memory: { total: memTotal, free: memFree, used: memUsed, usagePercent: memPercent },
          disk,
          platform: os.platform(),
          hostname: os.hostname(),
          arch: os.arch(),
          cores: os.cpus().length,
          loadAvg: os.loadavg(),
          activeAgents: self.agent?.activeTasks ?? 0,
          sessions: self.sessions.size,
          provider: process.env.AI_PROVIDER || "openai",
          model: self.config?.agents?.defaults?.model || null,
          graph: heartbeatHistory,
          logs: logBuffer.slice(-100),
          usage,
        };
      });

      fastify.get("/api/settings", async () => {
        const cfg = loadConfig();
        return {
          timezone: cfg.ui?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          theme: cfg.ui?.theme || "dark",
          provider: cfg.agents?.defaults?.provider || process.env.AI_PROVIDER || "openai",
          model: cfg.agents?.defaults?.model || null,
          workspace: cfg.agents?.defaults?.workspace || getDefaultWorkspace(),
          gatewayPort: cfg.gateway?.port || 18790,
          apiPort: 8900,
          apiKey: cfg.providers?.openai?.apiKey || null,
          apiBase: cfg.providers?.openai?.apiBase || null,
          modelPreset: cfg.agents?.defaults?.modelPreset || null,
        };
      });

      fastify.put("/api/settings", async (req: FastifyRequest) => {
        const body = req.body as Record<string, unknown> || {};
        const cfg = loadConfig();
        
        cfg.ui = { 
          timezone: String(body.timezone || cfg.ui?.timezone || "UTC"), 
          theme: String(body.theme || cfg.ui?.theme || "dark") 
        };

        if (body.modelPreset !== undefined) {
          cfg.agents.defaults.modelPreset = body.modelPreset ? String(body.modelPreset) : null;
        }

        if (body.model !== undefined) {
          cfg.agents.defaults.model = String(body.model);
        }

        if (body.provider !== undefined) {
          cfg.agents.defaults.provider = String(body.provider);
        }

        if (body.apiKey !== undefined) {
          cfg.providers.openai.apiKey = body.apiKey ? String(body.apiKey) : null;
        }
        if (body.apiBase !== undefined) {
          cfg.providers.openai.apiBase = body.apiBase ? String(body.apiBase) : null;
        }

        saveConfig(cfg);

        // Sync model/provider/apiKey/apiBase to models.json
        const modelsCfg = loadModels();
        const defaultModel = cfg.agents?.defaults?.model;
        if (defaultModel) {
          let entry = modelsCfg.models.find(m => m.id === defaultModel);
          if (!entry) {
            entry = {
              id: defaultModel,
              provider: cfg.agents?.defaults?.provider || "openai",
              base_url: cfg.providers?.openai?.apiBase || "https://api.openai.com/v1",
              key: cfg.providers?.openai?.apiKey || "",
              max_token: 8192,
              temperature: 0.1,
              enabled: true,
            };
            modelsCfg.models.push(entry);
          }
          if (body.provider !== undefined) {
            entry.provider = cfg.agents?.defaults?.provider || "openai";
          }
          if (body.apiKey !== undefined) {
            entry.key = cfg.providers?.openai?.apiKey || "";
          }
          if (body.apiBase !== undefined) {
            entry.base_url = cfg.providers?.openai?.apiBase || "https://api.openai.com/v1";
          }
          saveModels(modelsCfg);
        }

        return { ok: true };
      });

      fastify.get("/api/models", async () => {
        return loadModels();
      });

      fastify.put("/api/models", async (req: FastifyRequest) => {
        const body = req.body as { models: any[] };
        if (body && Array.isArray(body.models)) {
          saveModels({ models: body.models });
          // Sync default model's fields back to settings.json
          const cfg = loadConfig();
          const defaultModel = cfg.agents?.defaults?.model;
          if (defaultModel) {
            const match = body.models.find(m => m.id === defaultModel);
            if (match) {
              if (match.key !== undefined) cfg.providers.openai.apiKey = match.key || null;
              if (match.base_url !== undefined) cfg.providers.openai.apiBase = match.base_url || null;
              if (match.provider !== undefined) cfg.agents.defaults.provider = String(match.provider);
            }
          }
          saveConfig(cfg);
        }
        return { ok: true };
      });

      // ── Workspace file browser ──────────────────────────────
      function buildFileTree(dir: string, baseDir: string): { name: string; path: string; isDirectory: boolean; size?: number; children?: unknown[] }[] {
        const entries: { name: string; path: string; isDirectory: boolean; size?: number; children?: unknown[] }[] = [];
        try {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              const children = buildFileTree(fullPath, baseDir);
              entries.push({ name: entry.name, path: fullPath, isDirectory: true, children });
            } else {
              const stat = fs.statSync(fullPath);
              entries.push({ name: entry.name, path: fullPath, isDirectory: false, size: stat.size });
            }
          }
        } catch {}
        return entries;
      }

      fastify.get("/api/workspace/files", async () => {
        const cfg = loadConfig();
        const ws = getWorkspacePath(cfg.agents?.defaults?.workspace || "");
        if (!fs.existsSync(ws)) return { files: [], path: ws };
        return { files: buildFileTree(ws, ws), path: ws };
      });

      fastify.get("/api/workspace/file", async (req: FastifyRequest, reply: FastifyReply) => {
        const { path: filePath } = req.query as { path?: string };
        if (!filePath) { reply.status(400).send({ error: "path is required" }); return; }
        const cfg = loadConfig();
        const ws = getWorkspacePath(cfg.agents?.defaults?.workspace || "");
        const fullPath = path.resolve(ws, filePath);
        const relative = path.relative(ws, fullPath);
        if (relative.startsWith("..") || path.isAbsolute(relative)) {
          reply.status(403).send({ error: "path escapes workspace" }); return;
        }
        if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
          reply.status(404).send({ error: "file not found" }); return;
        }
        const ext = path.extname(filePath).toLowerCase();
        const isImage = [".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp"].includes(ext);
        try {
          const content = isImage
            ? `data:image/${ext === ".svg" ? "svg+xml" : ext.slice(1)};base64,${fs.readFileSync(fullPath).toString("base64")}`
            : fs.readFileSync(fullPath, "utf-8");
          return { content, isImage };
        } catch (e) {
          reply.status(500).send({ error: String(e) });
        }
      });

      // ── SOUL.md endpoints ───────────────────────────────────
      fastify.get("/api/soul", async () => {
        try {
          if (fs.existsSync(SOUL_PATH)) {
            return { content: fs.readFileSync(SOUL_PATH, "utf-8") };
          }
          // Create default if missing
          if (!fs.existsSync(path.dirname(SOUL_PATH))) {
            fs.mkdirSync(path.dirname(SOUL_PATH), { recursive: true });
          }
          fs.writeFileSync(SOUL_PATH, DEFAULT_SOUL, "utf-8");
          return { content: DEFAULT_SOUL };
        } catch (e) {
          return { content: DEFAULT_SOUL };
        }
      });

      fastify.put("/api/soul", async (req: FastifyRequest, reply: FastifyReply) => {
        const body = req.body as Record<string, unknown> || {};
        const content = body.content;
        if (typeof content !== "string") {
          reply.status(400).send({ error: "content must be a string" });
          return;
        }
        try {
          if (!fs.existsSync(path.dirname(SOUL_PATH))) {
            fs.mkdirSync(path.dirname(SOUL_PATH), { recursive: true });
          }
          fs.writeFileSync(SOUL_PATH, content, "utf-8");
          return { ok: true };
        } catch (e) {
          reply.status(500).send({ error: String(e) });
        }
      });

      // ── Raw usage data for rich frontend charting ───────────
      fastify.get("/api/usage/raw", async () => {
        try {
          if (fs.existsSync(USAGE_PATH)) {
            const entries = JSON.parse(fs.readFileSync(USAGE_PATH, "utf-8"));
            return { entries: Array.isArray(entries) ? entries : [] };
          }
        } catch {}
        return { entries: [] };
      });

      fastify.post("/api/chat", async (req: FastifyRequest, reply: FastifyReply) => {
        const body = req.body as Record<string, unknown> || {};
        const content = String(body.content || "").trim();
        const sessionId = String(body.sessionId || "");
        const userHistory = body.history as { role: string; content: string }[] | undefined;

        if (!content) {
          reply.status(400).send({ error: "Message content is required" });
          return;
        }

        // Auto-create session if it doesn't exist
        const session = self.sessions.getOrCreate(sessionId);
        const chatId = (session.metadata.chatId as string) || `webui:${sessionId}`;
        if (!session.metadata.chatId) {
          session.metadata.chatId = chatId;
          self.sessions.save(session);
        }

        if (userHistory) {
          session.clear();
          for (const entry of userHistory) {
            session.addMessage(
              entry.role,
              Array.isArray(entry.content) ? entry.content : [{ type: "text", value: entry.content }]
            );
          }
        }
        session.addMessage("user", [{ type: "text", value: content }]);
        
        // Clear any old pending approval on new message
        activeApprovals.delete(sessionId);
        pendingApprovalResolvers.delete(sessionId);
        if (session.metadata.approval) {
          delete session.metadata.approval;
        }
        self.sessions.save(session);

        if (!self.agent) {
          reply.status(503).send({ error: "Agent not available" });
          return;
        }

        // ── Fire-and-forget: respond 202 immediately, agent runs async ──
        // Edge 1.1: SSE connection exists before this POST fires — callbacks write to open connections.
        reply.status(202).send({ ok: true, chatId });

        // Emit user message to all SSE clients for this session (edge 3.3)
        sseEmit(sessionId, "message", {
          role: "user",
          content: [{ type: "text", value: content }],
          timestamp: Date.now(),
        });

        // Initialise per-session stream state (edge 3.5)
        streamState.set(sessionId, { buffer: "", thinkingSteps: [], toolStatuses: [], active: true });
        sseEmit(sessionId, "thinking", { active: true });

        // ── Check and fire any matching triggers (non-blocking) ──
        const matchedTriggers = await self.triggerService.processMessage(content, "webui", chatId);
        if (matchedTriggers.length > 0) {
          sseEmit(sessionId, "trigger_fired", {
            triggers: matchedTriggers.map(t => ({ id: t.id, name: t.name, agentType: t.action.agentType })),
          });
        }

        // ── Detect first message — agent must name the conversation ──────
        const isFirstMessage = !session.metadata.title || session.messages.length <= 1;

        // ── Run agent async — callbacks fire into SSE directly ──────────────
        (async () => {
          try {
            const result = await self.agent!.processMessage({
              channel: "webui",
              chatId,
              content,
              useMessageTool: false,  // Web UI: LLM streams plain text via onDelta
              firstMessage: isFirstMessage || undefined,
              history: session.getHistory(20).map((h: any) => ({
                role: h.role === "intermediate" ? "assistant" : h.role,
                content: convertContentToText(h.content),
              })),
              callbacks: {
                // onDelta: stream each raw token to all SSE clients (edge 3.3)
                onDelta: (token) => {
                  const state = streamState.get(sessionId);
                  if (state) state.buffer += token;  // track for reconnects (edge 3.5)
                  sseEmit(sessionId, "token", { delta: token });
                },

                // onApproval: suspend agent, wait for POST /api/approve (edge 3.4 handled by outer try/catch)
                onApproval: async ({ toolName, args }) => {
                  activeApprovals.set(sessionId, { toolName, args });
                  
                  // Persist approval to session JSON
                  session.metadata.approval = { toolName, args };
                  self.sessions.save(session);

                  // Edge 3.3: fan-out to all tabs
                  sseEmit(sessionId, "approval", { toolName, args });
                  return new Promise<boolean>((resolve) => {
                    pendingApprovalResolvers.set(sessionId, resolve);
                  });
                },

                // onQuestion: suspend agent, wait for POST /api/answer
                onQuestion: async (question) => {
                  sseEmit(sessionId, "question", { question });
                  return new Promise<string>((resolve) => {
                    pendingQuestionResolvers.set(sessionId, resolve);
                  });
                },

                // onThinkingStep: forward to SSE and track for reconnects (edge 3.5)
                onThinkingStep: (step) => {
                  const state = streamState.get(sessionId);
                  if (state) state.thinkingSteps.push(step);
                  sseEmit(sessionId, "thinking_step", step);
                },

                // onToolStatus: forward tool lifecycle events to SSE
                onToolStatus: (status) => {
                  const state = streamState.get(sessionId);
                  if (state) {
                    if (!state.toolStatuses) state.toolStatuses = [];
                    state.toolStatuses.push(status);
                  }
                  sseEmit(sessionId, "tool_status", status);
                },

                // onSessionName: persist conversation title and notify frontend
                onSessionName: (name) => {
                  session.metadata.title = name;
                  self.sessions.save(session);
                  sseEmit(sessionId, "session_name", { name });
                },
              },
            });

            // ── Stream finished — save session and notify clients ────────────
            // Edge 2.1: save session after processMessage returns, not inside callbacks
            if (result.content != null) {
              let parts: any[];
              try { parts = JSON.parse(result.content); } catch { parts = [{ type: "text", value: result.content }]; }
              const state = streamState.get(sessionId);
              const thinkingParts = state ? state.thinkingSteps.map(step => ({ type: "thinking", value: step })) : [];
              const msgContent = [
                ...thinkingParts,
                ...(Array.isArray(parts) ? parts : [{ type: "text", value: result.content }])
              ];
              // Only save non-empty plain-text assistant messages (useMessageTool:false path)
              const textOnly = msgContent.filter((p: any) => p.type === "text" || p.type === "thinking");
              if (textOnly.length > 0) {
                session.addMessage("assistant", msgContent);
                self.sessions.save(session);
                // Emit assistant message event to frontend (edge 3.1: shape matches expected)
                sseEmit(sessionId, "message", {
                  role: "assistant",
                  content: msgContent,
                  timestamp: Date.now(),
                });
              }
            }

            // Clear stream state and signal done (edge 3.2: clears blinking cursor)
            streamState.delete(sessionId);
            sseEmit(sessionId, "thinking", { active: false });
            sseEmit(sessionId, "done", { ok: true });   // edge 3.1: preserved shape
          } catch (err: any) {
            // Save whatever the agent produced before it crashed
            const accumulated = err.accumulatedContent;
            if (accumulated) {
              let parts: any[];
              try { parts = JSON.parse(accumulated); } catch { parts = [{ type: "text", value: accumulated }]; }
              const state = streamState.get(sessionId);
              const thinkingParts = state ? state.thinkingSteps.map(step => ({ type: "thinking", value: step })) : [];
              const msgContent = [
                ...thinkingParts,
                ...(Array.isArray(parts) ? parts : [{ type: "text", value: accumulated }])
              ];
              const textOnly = msgContent.filter((p: any) => p.type === "text" || p.type === "thinking");
              if (textOnly.length > 0) {
                session.addMessage("assistant", msgContent);
                self.sessions.save(session);
              }
            }

            // Edge 3.4: communicate errors to frontend
            streamState.delete(sessionId);
            sseEmit(sessionId, "error", { message: String(err.message || err) });
            sseEmit(sessionId, "thinking", { active: false });
            sseEmit(sessionId, "done", { ok: false, error: String(err.message || err) });
          }
        })();

        return;
      });

      // ── SSE stream endpoint ──────────────────────────────────
      fastify.get("/api/stream/:sessionId", async (req: FastifyRequest, reply: FastifyReply) => {
        const { sessionId } = req.params as Record<string, string>;

        // Ensure session exists
        self.sessions.getOrCreate(sessionId);

        // Set SSE headers
        reply.raw.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no", // disable nginx buffering
        });

        // Register client
        if (!sseClients.has(sessionId)) sseClients.set(sessionId, new Set());
        sseClients.get(sessionId)!.add(reply);

        // Edge 3.5: Send initial state including partial stream for reconnecting tabs.
        // If a stream is active, include the accumulated buffer + thinking steps so the
        // newly-connected tab can catch up without missing earlier content.
        const session = self.sessions.getOrCreate(sessionId);
        let currentApproval = activeApprovals.get(sessionId) || null;
        if (!currentApproval && session.metadata.approval) {
          const loaded = session.metadata.approval as any;
          if (loaded) {
            currentApproval = loaded;
            activeApprovals.set(sessionId, loaded);
          }
        }
        const currentStreamState = streamState.get(sessionId);
        const initPayload = JSON.stringify({
          messages: session.getHistory(500),
          approval: currentApproval,
          // Provide partial stream state so reconnecting tab can resume display
          thinking: currentStreamState?.thinkingSteps ?? [],
          toolStatuses: currentStreamState?.toolStatuses ?? [],
          streaming: currentStreamState?.active ?? false,
          buffer: currentStreamState?.buffer ?? "",
        });
        try { reply.raw.write(`event: init\ndata: ${initPayload}\n\n`); } catch { /* edge 1.4 */ }

        // Heartbeat every 15 seconds to prevent proxy timeouts
        const heartbeat = setInterval(() => {
          try { reply.raw.write(`:heartbeat\n\n`); } catch { /* client gone */ }
        }, 15000);

        // Clean up on disconnect
        req.socket.on("close", () => {
          clearInterval(heartbeat);
          sseClients.get(sessionId)?.delete(reply);
          if (sseClients.get(sessionId)?.size === 0) sseClients.delete(sessionId);
        });

        // Keep connection open (Fastify must not send a response)
        await new Promise<void>((resolve) => {
          req.socket.on("close", resolve);
          req.socket.on("error", resolve);
        });
      });

      fastify.get("/api/config", async () => {
        return loadConfig();
      });

      function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
        const result: Record<string, unknown> = { ...target };
        for (const key of Object.keys(source)) {
          if (
            source[key] && typeof source[key] === "object" && !Array.isArray(source[key]) &&
            result[key] && typeof result[key] === "object" && !Array.isArray(result[key])
          ) {
            result[key] = deepMerge(result[key] as Record<string, unknown>, source[key] as Record<string, unknown>);
          } else {
            result[key] = source[key];
          }
        }
        return result;
      }

      fastify.put("/api/config", async (req: FastifyRequest, reply: FastifyReply) => {
        try {
          const body = req.body as Record<string, unknown> || {};
          const current = loadConfig();
          const merged = deepMerge({ ...current } as Record<string, unknown>, body);
          saveConfig(merged as unknown as Config);
          if (self.agent) self.agent.reloadToolsConfig();
          return { ok: true }
        } catch (e) {
          reply.status(400).send({ error: String(e) });
        }
      });

      // ── Task (cron) management ──────────────────────────────
      fastify.get("/api/tasks", async () => self.loadTasksInternal());

      fastify.post("/api/tasks", async (req: FastifyRequest, reply: FastifyReply) => {
        const body = req.body as Record<string, unknown> || {};
        const name = String(body.name || "").trim();
        const schedule = String(body.schedule || "").trim();
        const systemPrompt = String(body.systemPrompt || "").trim();

        if (!name) { reply.status(400).send({ error: "name is required" }); return; }
        if (!schedule) { reply.status(400).send({ error: "schedule is required" }); return; }
        if (!cron.validate(schedule)) { reply.status(400).send({ error: "Invalid cron schedule expression format" }); return; }
        if (!systemPrompt) { reply.status(400).send({ error: "systemPrompt is required" }); return; }

        const tasks = self.loadTasksInternal();
        const id = crypto.randomUUID().slice(0, 8);
        tasks.push({ id, name, schedule, systemPrompt, payload: {}, lastRun: null, enabled: true, createdAt: Date.now() });
        self.saveTasksInternal(tasks);
        self.scheduleAllTasks();
        return { ok: true, id };
      });

      fastify.put("/api/tasks/:id", async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        const body = req.body as Record<string, unknown> || {};
        const tasks = self.loadTasksInternal();
        const idx = tasks.findIndex((t: any) => t.id === id);
        if (idx === -1) { reply.status(404).send({ error: "Task not found" }); return; }

        if (body.name !== undefined) {
          const name = String(body.name).trim();
          if (!name) { reply.status(400).send({ error: "name cannot be empty" }); return; }
        }

        if (body.schedule !== undefined) {
          const schedule = String(body.schedule).trim();
          if (!schedule) { reply.status(400).send({ error: "schedule cannot be empty" }); return; }
          if (!cron.validate(schedule)) { reply.status(400).send({ error: "Invalid cron schedule expression format" }); return; }
        }

        if (body.systemPrompt !== undefined) {
          const systemPrompt = String(body.systemPrompt).trim();
          if (!systemPrompt) { reply.status(400).send({ error: "systemPrompt cannot be empty" }); return; }
        }

        tasks[idx] = { ...tasks[idx], ...body };
        self.saveTasksInternal(tasks);
        self.scheduleAllTasks();
        return { ok: true };
      });

      fastify.delete("/api/tasks/:id", async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        const tasks = self.loadTasksInternal();
        const idx = tasks.findIndex((t: any) => t.id === id);
        if (idx === -1) { reply.status(404).send({ error: "Task not found" }); return; }
        tasks.splice(idx, 1);
        self.saveTasksInternal(tasks);
        self.scheduleAllTasks();
        return { ok: true };
      });

      fastify.get("/api/sessions", async () => {
        const list = self.sessions.listSessions();
        return list.map(s => {
          const session = self.sessions.getOrCreate(s.key);
          const firstUserMsg = session?.messages.find(m => m.role === "user");
          const title = (session?.metadata?.title as string) || (firstUserMsg ? convertContentToText(firstUserMsg.content) : "");
          return {
            key: s.key,
            title: title || s.key,
            lastUpdated: s.lastUpdated,
            messageCount: session?.messages.length || 0,
            pinned: !!session?.metadata?.pinned,
            tags: (session?.metadata?.tags as string[]) || [],
          };
        });
      });

      fastify.get("/api/sessions/:key", async (req: FastifyRequest, reply: FastifyReply) => {
        const { key } = req.params as Record<string, string>;
        const session = self.sessions.getOrCreate(key);
        let approval = activeApprovals.get(key) || null;
        if (!approval && session.metadata.approval) {
          const loaded = session.metadata.approval as any;
          if (loaded) {
            approval = loaded;
            activeApprovals.set(key, loaded);
          }
        }
        const currentStreamState = streamState.get(key);
        return {
          key: session.key,
          messages: session.getHistory(500),
          lastUpdated: session.lastUpdated,
          metadata: session.metadata || {},
          approval,
          streaming: currentStreamState?.active ?? false,
          buffer: currentStreamState?.buffer ?? "",
          thinking: currentStreamState?.thinkingSteps ?? [],
          toolStatuses: currentStreamState?.toolStatuses ?? [],
        };
      });

      fastify.post("/api/approve", async (req: FastifyRequest, reply: FastifyReply) => {
        const body = req.body as Record<string, unknown> || {};
        const sessionId = String(body.sessionId || "");
        const approved = body.approved === true;

        if (!sessionId || !self.sessions.has(sessionId)) {
          reply.status(400).send({ error: "Invalid or missing sessionId" });
          return;
        }

        // Resolve the Promise that the onApproval callback is awaiting
        const resolver = pendingApprovalResolvers.get(sessionId);
        if (resolver) {
          resolver(approved);
          pendingApprovalResolvers.delete(sessionId);
        }
        activeApprovals.delete(sessionId);

        // Clear approval from session metadata
        const session = self.sessions.getOrCreate(sessionId);
        if (session.metadata.approval) {
          delete session.metadata.approval;
          self.sessions.save(session);
        }

        // Signal to SSE clients that approval dialog is dismissed
        sseEmit(sessionId, "approval", null);
        return { ok: true };
      });

      // ── Answer endpoint (for ask_question() tool) ─────────────
      fastify.post("/api/answer", async (req: FastifyRequest, reply: FastifyReply) => {
        const body = req.body as Record<string, unknown> || {};
        const sessionId = String(body.sessionId || "");
        const answer = String(body.answer || "");

        if (!sessionId || !self.sessions.has(sessionId)) {
          reply.status(400).send({ error: "Invalid or missing sessionId" });
          return;
        }

        // Resolve the Promise that the onQuestion callback is awaiting
        const resolver = pendingQuestionResolvers.get(sessionId);
        if (resolver) {
          resolver(answer);
          pendingQuestionResolvers.delete(sessionId);
        }
        sseEmit(sessionId, "question", null);
        return { ok: true };
      });

      fastify.put("/api/sessions/:key", async (req: FastifyRequest, reply: FastifyReply) => {
        const { key } = req.params as Record<string, string>;
        const body = req.body as Record<string, unknown> || {};
        const session = self.sessions.getOrCreate(key);
        session.metadata = { ...session.metadata, ...body };
        self.sessions.save(session);
        return { ok: true };
      });

      fastify.delete("/api/sessions/:key", async (req: FastifyRequest, reply: FastifyReply) => {
        const { key } = req.params as Record<string, string>;
        self.sessions.delete(key);
        return { ok: true };
      });

      // ── EventTrigger management API ─────────────────────────
      fastify.get("/api/triggers", async () => {
        return { triggers: self.triggerService.list() };
      });

      fastify.post("/api/triggers", async (req: FastifyRequest, reply: FastifyReply) => {
        const body = req.body as Record<string, unknown> || {};
        if (!body.name || !body.type || !body.match || !body.action) {
          reply.status(400).send({ error: "name, type, match, and action are required" });
          return;
        }
        const trigger = self.triggerService.register({
          name: String(body.name),
          description: body.description ? String(body.description) : undefined,
          type: body.type as any,
          match: body.match as any,
          action: body.action as any,
          enabled: body.enabled !== false,
          tags: (body.tags as string[]) || [],
        });
        return { ok: true, trigger };
      });

      fastify.put("/api/triggers/:id", async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        const body = req.body as Record<string, unknown> || {};
        try {
          const updated = self.triggerService.update(id, body as any);
          return { ok: true, trigger: updated };
        } catch (e) {
          reply.status(404).send({ error: String(e) });
        }
      });

      fastify.delete("/api/triggers/:id", async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        self.triggerService.unregister(id);
        return { ok: true };
      });

      fastify.post("/api/triggers/:id/pause", async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        try { self.triggerService.pause(id); return { ok: true }; }
        catch (e) { reply.status(404).send({ error: String(e) }); }
      });

      fastify.post("/api/triggers/:id/resume", async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        try { self.triggerService.resume(id); return { ok: true }; }
        catch (e) { reply.status(404).send({ error: String(e) }); }
      });

      // Fire a trigger manually (useful for testing)
      fastify.post("/api/triggers/:id/fire", async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        const body = req.body as Record<string, unknown> || {};
        const trigger = self.triggerService.get(id);
        if (!trigger) { reply.status(404).send({ error: "Trigger not found" }); return; }
        const chatId = String(body.chatId || "system");
        const channel = String(body.channel || "webui");
        const message = String(body.message || trigger.name);
        void self.triggerService.fire(trigger, { message, channel, chatId });
        return { ok: true, message: `Trigger "${trigger.name}" fired` };
      });

      // ── Sub-agent status API ─────────────────────────────────
      fastify.get("/api/agents", async () => {
        // If a subAgentManager is available via processMessage's parent, expose status
        // (This endpoint can be enriched by wiring the manager in future)
        return { message: "Sub-agent management available via agent delegation" };
      });
    });

    // ── Serve static frontend ───────────────────────────────
    if (fs.existsSync(DIST_DIR)) {
      await this.app.register(fastifyStatic, {
        root: DIST_DIR,
        prefix: "/",
        wildcard: false,
      });
      // SPA fallback: serve index.html for all non-API routes
      this.app.setNotFoundHandler((_req: FastifyRequest, reply: FastifyReply) => {
        const indexPath = path.join(DIST_DIR, "index.html");
        if (fs.existsSync(indexPath)) {
          reply.type("text/html").send(fs.readFileSync(indexPath));
        } else {
          reply.status(404).send("Not Found");
        }
      });
    } else {
      // No built frontend — show dev hint
      this.app.setNotFoundHandler((_req: FastifyRequest, reply: FastifyReply) => {
        reply.type("text/html").send(`
          <html><body style="background:#0a0d1a;color:#d0d6e8;font-family:monospace;padding:40px;">
            <h1>AUTARK WebUI</h1>
            <p>Frontend not built yet. Run:</p>
            <pre style="background:#0f1322;padding:12px;border:1px solid #222a40;">
  cd apps/web
  npx vite build
            </pre>
            <p>Or start the Vite dev server for hot-reload:</p>
            <pre style="background:#090c16;padding:12px;border:1px solid #1a2032;">
  cd apps/web
  npx vite
            </pre>
            <p>API is running — <a href="/api/heartbeat" style="color:#9089ff;">/api/heartbeat</a></p>
          </body></html>
        `);
      });
    }

    // ── Start server ────────────────────────────────────────
    await this.app.listen({ port, host });
    console.log(`WebUI gateway running at http://${host}:${port}`);
    this.running = true;
    this.started = true;

    // Load and schedule initial tasks
    this.scheduleAllTasks();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.started = false;
    for (const task of this.scheduledTasks.values()) {
      task.stop();
    }
    this.scheduledTasks.clear();
    try { await this.app.close(); } catch { /* ignore */ }
  }

}

export function createWebUIChannel(config: Config): WebUIChannel {
  return new WebUIChannel();
}
