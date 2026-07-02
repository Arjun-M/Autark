import type OpenAI from "openai";
import type { ToolRegistry } from "../tools/index.js";

export interface PromptContext {
  botName: string;
  workspace: string;
  tools: ToolRegistry;
  platform?: string;
  channel?: string;
  extra?: Record<string, unknown>;
}

export type SectionFn = (ctx: PromptContext) => string;

interface Section {
  name: string;
  fn: SectionFn;
}

export class PromptBuilder {
  private sections: Section[] = [];

  add(name: string, fn: SectionFn, after?: string): this {
    if (!after) {
      this.sections.push({ name, fn });
      return this;
    }
    const idx = this.sections.findIndex(s => s.name === after);
    if (idx === -1) {
      this.sections.push({ name, fn });
    } else {
      this.sections.splice(idx + 1, 0, { name, fn });
    }
    return this;
  }

  remove(name: string): this {
    this.sections = this.sections.filter(s => s.name !== name);
    return this;
  }

  replace(name: string, fn: SectionFn): this {
    const s = this.sections.find(s => s.name === name);
    if (s) s.fn = fn;
    return this;
  }

  build(ctx: PromptContext): string {
    return this.sections.map(s => s.fn(ctx)).filter(Boolean).join("\n\n");
  }

  getToolDefinitions(): OpenAI.Chat.ChatCompletionTool[] {
    return [];
  }
}
