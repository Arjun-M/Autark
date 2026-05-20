import type { ToolCall } from "../../providers/base.js";

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>): Promise<unknown>;
}

export class ToolRegistry {
  private tools = new Map<string, Tool>();
  private definitions: Map<string, object> = new Map();

  register(tool: Tool): void {
    this.tools.set(tool.name, tool);
    this.definitions.set(tool.name, {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    });
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  get toolNames(): string[] {
    return Array.from(this.tools.keys());
  }

  getDefinitions(): object[] {
    return Array.from(this.definitions.values());
  }

  async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Tool '${name}' not found`);
    return tool.execute(args);
  }
}