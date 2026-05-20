export interface Skill {
  name: string;
  description: string;
  instructions: string;
}

export class SkillRegistry {
  private skills = new Map<string, Skill>();

  register(skill: Skill): void {
    this.skills.set(skill.name, skill);
  }

  get(name: string): Skill | undefined {
    return this.skills.get(name);
  }

  get all(): Skill[] {
    return Array.from(this.skills.values());
  }

  get names(): string[] {
    return Array.from(this.skills.keys());
  }
}

export function createSkillRegistry(): SkillRegistry {
  const registry = new SkillRegistry();
  
  registry.register({
    name: "long-goal",
    description: "Helps break down and track long-term goals across multiple turns",
    instructions: `When asked to help with long-term goals:
1. Create a clear plan with specific milestones
2. Track progress in a structured way
3. Provide regular check-ins and updates
4. Celebrate completed milestones`,
  });

  registry.register({
    name: "summarize",
    description: "Summarizes long conversations or documents",
    instructions: `When asked to summarize:
1. Identify key points and main themes
2. Provide concise but comprehensive summary
3. Highlight actionable items if present`,
  });

  return registry;
}