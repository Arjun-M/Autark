import fs from "fs";
import path from "path";
import { getProjectRoot, ensureDir } from "./helpers.js";

export enum LogLevel {
  DEBUG = "DEBUG",
  INFO = "INFO",
  WARN = "WARN",
  ERROR = "ERROR",
}

interface LogEntry {
  timestamp: string;
  level: LogLevel;
  source: string;
  message: string;
  data?: unknown;
}

class Logger {
  private logsDir: string;
  private currentDate: string;
  private stream: fs.WriteStream | null = null;

  constructor() {
    const root = getProjectRoot();
    this.logsDir = path.join(root, "logs");
    this.currentDate = this.getDate();
    ensureDir(this.logsDir);
  }

  private getDate(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  private getLogFilePath(): string {
    return path.join(this.logsDir, `${this.currentDate}.log`);
  }

  private getStream(): fs.WriteStream {
    const today = this.getDate();
    if (today !== this.currentDate || !this.stream) {
      if (this.stream) {
        this.stream.end();
      }
      this.currentDate = today;
      const filePath = this.getLogFilePath();
      this.stream = fs.createWriteStream(filePath, { flags: "a" });
    }
    return this.stream;
  }

  private formatEntry(entry: LogEntry): string {
    const { timestamp, level, source, message, data } = entry;
    let line = `[${timestamp}] [${level}] [${source}] ${message}`;
    if (data !== undefined) {
      line += ` | ${JSON.stringify(data)}`;
    }
    return line;
  }

  private write(entry: LogEntry): void {
    const stream = this.getStream();
    const line = this.formatEntry(entry) + "\n";
    stream.write(line);
  }

  log(level: LogLevel, source: string, message: string, data?: unknown): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      source,
      message,
      data,
    };
    this.write(entry);
    
    const prefix = `[${level}] [${source}]`;
    if (level === LogLevel.ERROR) {
      console.error(`${prefix} ${message}`, data || "");
    } else if (level === LogLevel.WARN) {
      console.warn(`${prefix} ${message}`, data || "");
    } else {
      console.log(`${prefix} ${message}`, data || "");
    }
  }

  debug(source: string, message: string, data?: unknown): void {
    this.log(LogLevel.DEBUG, source, message, data);
  }

  info(source: string, message: string, data?: unknown): void {
    this.log(LogLevel.INFO, source, message, data);
  }

  warn(source: string, message: string, data?: unknown): void {
    this.log(LogLevel.WARN, source, message, data);
  }

  error(source: string, message: string, data?: unknown): void {
    this.log(LogLevel.ERROR, source, message, data);
  }

  agent(message: string, data?: unknown): void {
    this.info("AGENT", message, data);
  }

  channel(source: string, message: string, data?: unknown): void {
    this.info(`CHANNEL:${source.toUpperCase()}`, message, data);
  }

  provider(message: string, data?: unknown): void {
    this.info("PROVIDER", message, data);
  }

  tool(name: string, message: string, data?: unknown): void {
    this.info(`TOOL:${name.toUpperCase()}`, message, data);
  }

  telegram(message: string, data?: unknown): void {
    this.info("TELEGRAM", message, data);
  }

  http(method: string, path: string, status: number, duration?: number): void {
    this.info("HTTP", `${method} ${path} → ${status}${duration ? ` (${duration}ms)` : ""}`);
  }

  close(): void {
    if (this.stream) {
      this.stream.end();
      this.stream = null;
    }
  }
}

export const logger = new Logger();

export function createLogger(source: string): Pick<Logger, "debug" | "info" | "warn" | "error"> {
  return {
    debug: (msg: string, data?: unknown) => logger.debug(source, msg, data),
    info: (msg: string, data?: unknown) => logger.info(source, msg, data),
    warn: (msg: string, data?: unknown) => logger.warn(source, msg, data),
    error: (msg: string, data?: unknown) => logger.error(source, msg, data),
  };
}