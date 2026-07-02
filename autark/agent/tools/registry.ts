export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  dangerous?: boolean;
  channels?: string[];
  execute(args: unknown): Promise<unknown>;
}

export class ToolRegistry {
  private tools = new Map<string, Tool>();
  private definitions: Map<string, object> = new Map();

  clear(): void {
    this.tools.clear();
    this.definitions.clear();
  }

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

  getAll(): Tool[] {
    return Array.from(this.tools.values());
  }

  get toolNames(): string[] {
    return Array.from(this.tools.keys());
  }

  getDefinitions(): object[] {
    return Array.from(this.definitions.values());
  }

  getDefinitionsForChannel(channel: string): object[] {
    return Array.from(this.definitions.entries())
      .filter(([name]) => {
        const tool = this.tools.get(name);
        return !tool?.channels || tool.channels.includes(channel);
      })
      .map(([_, def]) => def);
  }

  getToolsForChannel(channel: string): Tool[] {
    return Array.from(this.tools.values())
      .filter(t => !t.channels || t.channels.includes(channel));
  }

  async execute(name: string, args: unknown): Promise<unknown> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Tool '${name}' not found`);
    return tool.execute(args);
  }
}
