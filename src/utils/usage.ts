import fs from "fs";
import { getAutarkDir } from "./helpers.js";
import path from "path";

interface UsageEntry {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  model: string;
  channel: string;
  timestamp: number;
}

export class UsageTracker {
  private entries: UsageEntry[] = [];
  private filePath: string;

  constructor() {
    this.filePath = path.join(getAutarkDir(), "usage.json");
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        this.entries = JSON.parse(fs.readFileSync(this.filePath, "utf-8"));
      }
    } catch { this.entries = []; }
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.entries, null, 2), "utf-8");
  }

  addCall(usage: Record<string, number>, model: string, channel: string): void {
    const entry: UsageEntry = {
      promptTokens: usage.promptTokens || 0,
      completionTokens: usage.completionTokens || 0,
      cachedTokens: usage.cachedTokens || 0,
      model,
      channel,
      timestamp: Date.now(),
    };
    this.entries.push(entry);
    this.save();
  }

  getSummary(): { totalPrompt: number; totalCompletion: number; totalCached: number; totalCalls: number; model: string } {
    const totalPrompt = this.entries.reduce((s, e) => s + e.promptTokens, 0);
    const totalCompletion = this.entries.reduce((s, e) => s + e.completionTokens, 0);
    const totalCached = this.entries.reduce((s, e) => s + e.cachedTokens, 0);
    const totalCalls = this.entries.length;
    const model = this.entries.length > 0 ? this.entries[this.entries.length - 1].model : "none";
    return { totalPrompt, totalCompletion, totalCached, totalCalls, model };
  }

  getTotalCost(): string {
    const { totalPrompt, totalCompletion } = this.getSummary();
    const inputCost = (totalPrompt / 1000000) * 2.50;
    const outputCost = (totalCompletion / 1000000) * 10.00;
    return `$${(inputCost + outputCost).toFixed(6)}`;
  }
}