import http from "http";
import fs from "fs";
import path from "path";
import { WebSocketServer, WebSocket } from "ws";
import { BaseChannel } from "../base.js";
import type { MessageBus } from "../../bus/queue.js";
import type { Config } from "../../config/schema.js";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_DIR = path.resolve(__dirname, "public");
const LOGO_PATH = path.resolve("images/Autark.png");

interface ChatEntry { role: string; content: string }

interface ClientState {
  ws: WebSocket;
  sessionId: string;
  chatId: string;
  history: ChatEntry[];
  pendingApproval: boolean;
}

export class WebUIChannel extends BaseChannel {
  name = "webui";
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private clients = new Map<string, ClientState>();
  private secret: string | undefined;

  async start(bus: MessageBus, config: Config): Promise<void> {
    this.bus = bus;
    this.config = config;

    const uiConfig = config.channels?.webui;
    this.secret = uiConfig?.secret || process.env.WEBUI_SECRET || crypto.randomBytes(32).toString("hex");

    const port = config.gateway?.port || 18790;
    const host = config.gateway?.host || "127.0.0.1";

    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res);
    });

    this.wss = new WebSocketServer({ server: this.server });

    this.wss.on("connection", (ws, req) => {
      const params = new URL(req.url || "/", `http://${req.headers.host}`).searchParams;
      const sessionId = params.get("sessionId") || crypto.randomUUID().slice(0, 8);
      const chatId = `webui:${sessionId}`;
      let state = this.clients.get(sessionId);
      if (state) {
        state.ws = ws;
      } else {
        state = { ws, sessionId, chatId, history: [], pendingApproval: false };
        this.clients.set(sessionId, state);
      }

      ws.on("message", (raw) => {
        try {
          const data = JSON.parse(raw.toString());
          this.handleWSMessage(state, data);
        } catch {}
      });

      ws.on("close", () => {
        this.clients.delete(sessionId);
      });

      ws.send(JSON.stringify({ type: "history", entries: state.history }));
    });

    this.server.listen(port, host, () => {
      console.log(`WebUI gateway running at http://${host}:${port}`);
    });

    this.running = true;
    this.startConsumer();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.wss?.close();
    this.server?.close();
    this.server = null;
  }

  private sendJson(res: http.ServerResponse, data: unknown, status = 200): void {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  }

  private async parseBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let body = "";
      req.on("data", chunk => body += chunk);
      req.on("end", () => resolve(body));
      req.on("error", reject);
    });
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);
    const pathname = url.pathname;

    if (pathname === "/") {
      const htmlPath = path.join(UI_DIR, "index.html");
      fs.readFile(htmlPath, (err, data) => {
        if (err) {
          res.writeHead(500);
          res.end("Internal Server Error");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(data);
      });
      return;
    }

    if (pathname === "/static/logo.png") {
      try {
        const img = fs.readFileSync(LOGO_PATH);
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
        res.end(img);
      } catch {
        res.writeHead(404);
        res.end();
      }
      return;
    }

    if (pathname.startsWith("/static/")) {
      const filePath = path.join(UI_DIR, pathname.slice(8));
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        const ext = path.extname(filePath);
        const mimeTypes: Record<string, string> = {
          ".css": "text/css",
          ".js": "application/javascript",
          ".html": "text/html",
        };
        res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
        res.end(data);
      });
      return;
    }

    if (pathname === "/health") {
      this.sendJson(res, { status: "ok" });
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  }

  private handleWSMessage(state: ClientState, data: Record<string, unknown>): void {
    if (data.type === "approve") {
      const approved = data.approved === true;
      state.pendingApproval = false;
      this.bus.respondApproval(state.chatId, approved);
      return;
    }

    if (data.type === "message") {
      const content = String(data.content || "");
      if (!content) return;

      const userHistory = data.history as ChatEntry[] | undefined;
      if (userHistory) state.history = userHistory;

      state.history.push({ role: "user", content });

      this.bus.publishInbound({
        channel: "webui",
        senderId: "webui",
        chatId: state.chatId,
        content,
        timestamp: Date.now(),
        media: [],
        metadata: {},
        history: state.history.slice(-20).map(h => ({ role: h.role === "intermediate" ? "assistant" : h.role, content: h.content })),
      });
      return;
    }
  }

  private startConsumer(): void {
    (async () => {
      while (this.running) {
        try {
          for (const [sessionId, state] of this.clients) {
            if (state.ws.readyState !== WebSocket.OPEN) {
              this.clients.delete(sessionId);
              continue;
            }

            if (!state.pendingApproval) {
              const appReq = this.bus.consumeApprovalReq(state.chatId);
              if (appReq) {
                state.pendingApproval = true;
                state.ws.send(JSON.stringify({
                  type: "approval",
                  toolName: appReq.toolName,
                  args: appReq.args,
                }));
                continue;
              }
            }

            const msg = await this.bus.consumeOutboundForChat(state.chatId);
            if (msg) {
              const isFinal = msg.metadata?.final === true;
              const isIntermediate = msg.metadata?.intermediate === true;

              state.ws.send(JSON.stringify({
                type: "reply",
                content: msg.content || "",
                metadata: msg.metadata || {},
              }));

              if (isFinal || isIntermediate) {
                if (isFinal) {
                  state.history.push({ role: "assistant", content: msg.content || "" });
                } else if (isIntermediate) {
                  state.history.push({ role: "intermediate", content: msg.content || "" });
                }
              }
            }
          }
        } catch {}
        await new Promise(r => setTimeout(r, 200));
      }
    })();
  }
}

export function createWebUIChannel(bus: MessageBus, config: Config): WebUIChannel {
  return new WebUIChannel(bus, config);
}