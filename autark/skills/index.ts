import fs from "fs";
import path from "path";
import { getProjectRoot } from "../utils/helpers.js";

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

  remove(name: string): boolean {
    return this.skills.delete(name);
  }

  get(name: string): Skill | undefined {
    return this.skills.get(name);
  }

  getSkill(id: string): { name: string; content: string } | undefined {
    const skill = this.get(id);
    if (!skill) return undefined;
    return { name: skill.name, content: skill.instructions };
  }

  get all(): Skill[] {
    return Array.from(this.skills.values());
  }

  get names(): string[] {
    return Array.from(this.skills.keys());
  }
}

function parseFrontMatter(raw: string): { attrs: Record<string, string>; body: string } {
  const match = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
  if (!match) return { attrs: {}, body: raw };

  const attrs: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const sep = line.indexOf(":");
    if (sep !== -1) {
      const key = line.slice(0, sep).trim();
      const val = line.slice(sep + 1).trim();
      if (key) attrs[key] = val;
    }
  }
  return { attrs, body: match[2].trim() };
}

function loadSkillsFromDirectory(skillsDir: string): Skill[] {
  const skills: Skill[] = [];
  try {
    const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(skillsDir, entry.name, "SKILL.md");
      if (!fs.existsSync(skillFile)) continue;

      const content = fs.readFileSync(skillFile, "utf-8");
      const { attrs, body } = parseFrontMatter(content);
      const name = attrs.name || entry.name;
      const description = attrs.description || "";
      skills.push({ name, description, instructions: body });
    }
  } catch {
    // skills directory doesn't exist or can't be read
  }
  return skills;
}

export function createSkillRegistry(disabledSkills: string[] = []): SkillRegistry {
  const registry = new SkillRegistry();
  const disabledSet = new Set(disabledSkills);

  const skillsDir = path.join(getProjectRoot(), "skills");
  for (const skill of loadSkillsFromDirectory(skillsDir)) {
    if (!disabledSet.has(skill.name)) {
      registry.register(skill);
    }
  }

  return registry;
}

export function getSkillsDir(): string {
  return path.join(getProjectRoot(), "skills");
}
