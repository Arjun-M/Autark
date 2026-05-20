import fs from "fs";
import path from "path";
import { readJsonFile, writeJsonFile, getAutarkDir } from "../utils/helpers.js";

export interface SessionData {
  key: string;
  messages: Array<{
    role: string;
    content: string;
    timestamp: number;
  }>;
  metadata: Record<string, unknown>;
  lastUpdated: number;
}

export class Session {
  key: string;
  messages: SessionData["messages"] = [];
  metadata: Record<string, unknown> = {};
  lastUpdated = Date.now();

  constructor(key: string) {
    this.key = key;
  }

  addMessage(role: string, content: string, extras: Record<string, unknown> = {}): void {
    this.messages.push({ role, content, timestamp: Date.now(), ...extras });
    this.lastUpdated = Date.now();
  }

  getHistory(maxMessages = 100): SessionData["messages"] {
    return this.messages.slice(-maxMessages);
  }

  clear(): void {
    this.messages = [];
    this.lastUpdated = Date.now();
  }
}

export class SessionManager {
  private sessions = new Map<string, Session>();
  private sessionDir: string;

  constructor(sessionDir?: string) {
    this.sessionDir = sessionDir || getAutarkDir() + "/sessions";
    this.ensureDir();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.sessionDir)) {
      fs.mkdirSync(this.sessionDir, { recursive: true });
    }
  }

  private getFilePath(key: string): string {
    const safeKey = key.replace(/[^a-zA-Z0-9_]/g, "_");
    return path.join(this.sessionDir, `${safeKey}.json`);
  }

  getOrCreate(key: string): Session {
    if (this.sessions.has(key)) {
      return this.sessions.get(key)!;
    }

    const session = this.load(key) || new Session(key);
    this.sessions.set(key, session);
    return session;
  }

  save(session: Session): void {
    const data: SessionData = {
      key: session.key,
      messages: session.messages,
      metadata: session.metadata,
      lastUpdated: session.lastUpdated,
    };
    writeJsonFile(this.getFilePath(session.key), data);
  }

  load(key: string): Session | null {
    const fp = this.getFilePath(key);
    const data = readJsonFile<SessionData | null>(fp, null);
    if (!data) return null;

    const session = new Session(data.key);
    session.messages = data.messages || [];
    session.metadata = data.metadata || {};
    session.lastUpdated = data.lastUpdated || Date.now();
    return session;
  }

  listSessions(): Array<{ key: string; lastUpdated: number }> {
    if (!fs.existsSync(this.sessionDir)) return [];
    
    const items = fs.readdirSync(this.sessionDir);
    return items
      .filter((f: string) => f.endsWith(".json"))
      .map((f: string) => {
        const data = readJsonFile<SessionData>(path.join(this.sessionDir, f), { key: f, messages: [], metadata: {}, lastUpdated: 0 } as SessionData);
        return { key: data.key, lastUpdated: data.lastUpdated };
      });
  }

  delete(key: string): void {
    this.sessions.delete(key);
    const fp = this.getFilePath(key);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  }
}