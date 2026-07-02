import fs from "fs";
import path from "path";
import { readJsonFile, writeJsonFile, getAutarkDir } from "../utils/helpers.js";

export interface SessionData {
  key: string;
  messages: Array<{
    role: string;
    content: string | Array<any>;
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

  addMessage(role: string, content: string | Array<any>, extras: Record<string, unknown> = {}): void {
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
    if (!key) {
      key = "w-" + Math.random().toString(36).slice(2, 10);
    }
    if (this.sessions.has(key)) {
      return this.sessions.get(key)!;
    }

    const session = this.load(key) || new Session(key);
    this.sessions.set(key, session);
    return session;
  }

  save(session: Session): void {
    if (!session || !session.key) return;
    const data: any = {
      sessionId: session.key,
      key: session.key,
      messages: session.messages,
      metadata: session.metadata,
      lastUpdated: session.lastUpdated,
    };
    writeJsonFile(this.getFilePath(session.key), data);
  }

  load(key: string): Session | null {
    if (!key) return null;
    const fp = this.getFilePath(key);
    const data = readJsonFile<any | null>(fp, null);
    if (!data) return null;

    const sessionKey = data.sessionId || data.key || key;
    const session = new Session(sessionKey);
    session.messages = data.messages || [];
    session.metadata = data.metadata || {};
    session.lastUpdated = data.lastUpdated || Date.now();
    return session;
  }

  listSessions(): Array<{ key: string; lastUpdated: number }> {
    if (!fs.existsSync(this.sessionDir)) return [];
    
    const items = fs.readdirSync(this.sessionDir);
    const result: Array<{ key: string; lastUpdated: number }> = [];
    
    for (const f of items) {
      if (!f.endsWith(".json")) continue;
      try {
        const filenameKey = f.replace(".json", "");
        const data = readJsonFile<any | null>(path.join(this.sessionDir, f), null);
        const key = data?.key || data?.sessionId || filenameKey;
        const lastUpdated = data?.lastUpdated || fs.statSync(path.join(this.sessionDir, f)).mtimeMs || Date.now();
        result.push({ key, lastUpdated });
      } catch (err) {
        console.error(`Error reading session file ${f}:`, err);
      }
    }
    return result;
  }

  delete(key: string): void {
    if (!key) return;
    this.sessions.delete(key);
    const fp = this.getFilePath(key);
    if (fs.existsSync(fp)) {
      try {
        fs.unlinkSync(fp);
      } catch (err) {
        console.error(`Error deleting session file ${fp}:`, err);
      }
    }
  }

  get(key: string): Session | undefined {
    if (!key) return undefined;
    return this.sessions.get(key);
  }

  has(key: string): boolean {
    if (!key) return false;
    return this.sessions.has(key);
  }

  get size(): number {
    return this.sessions.size;
  }

  cleanupExpired(ttlMinutes: number): number {
    if (ttlMinutes <= 0) return 0;
    const cutoff = Date.now() - ttlMinutes * 60000;
    let count = 0;

    // Clean in-memory sessions
    for (const [key, session] of this.sessions) {
      if (session.lastUpdated < cutoff) {
        this.delete(key);
        count++;
      }
    }

    // Clean files not in memory
    if (fs.existsSync(this.sessionDir)) {
      const items = fs.readdirSync(this.sessionDir);
      for (const f of items) {
        if (!f.endsWith(".json")) continue;
        try {
          const fp = path.join(this.sessionDir, f);
          const data = readJsonFile<any | null>(fp, null);
          if (data && data.lastUpdated && data.lastUpdated < cutoff) {
            this.sessions.delete(data.key || data.sessionId);
            fs.unlinkSync(fp);
            count++;
          }
        } catch { /* skip unreadable files */ }
      }
    }
    return count;
  }
}