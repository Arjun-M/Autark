import fs from "fs";
import path from "path";
import { loadConfig } from "../../../autark/config.js";
import { createSkillRegistry, getSkillsDir } from "../../../autark/skills/index.js";

export async function runSkill(subcommand: string, args: string[]): Promise<void> {
  const config = loadConfig();
  const registry = createSkillRegistry(config.agents.defaults.disabledSkills);
  const skillsDir = getSkillsDir();

  switch (subcommand) {
    case "list": {
      const all = registry.all;
      if (all.length === 0) {
        console.log("No skills installed.");
        return;
      }
      console.log("Installed skills:");
      for (const s of all) {
        console.log(`  - ${s.name}: ${s.description}`);
      }
      break;
    }

    case "view": {
      const name = args[0];
      if (!name) {
        console.error("Usage: autark skill view <name>");
        process.exit(1);
      }
      const skill = registry.get(name);
      if (!skill) {
        console.error(`Skill "${name}" not found.`);
        process.exit(1);
      }
      console.log(`### ${skill.name}`);
      console.log(skill.description);
      console.log("");
      console.log(skill.instructions);
      break;
    }

    case "create": {
      const name = args[0];
      const description = args[1];
      const instructions = args.slice(2).join(" ");
      if (!name || !description || !instructions) {
        console.error("Usage: autark skill create <name> <description> <instructions>");
        process.exit(1);
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
        console.error("Error: name must only contain letters, numbers, hyphens, and underscores");
        process.exit(1);
      }
      if (registry.get(name)) {
        console.error(`Error: Skill "${name}" already exists.`);
        process.exit(1);
      }
      const skillDir = path.join(skillsDir, name);
      const skillFile = path.join(skillDir, "SKILL.md");
      if (fs.existsSync(skillFile)) {
        console.error(`Error: Skill file already exists at ${skillFile}`);
        process.exit(1);
      }
      fs.mkdirSync(skillDir, { recursive: true });
      const content = `---\nname: ${name}\ndescription: ${description}\n---\n\n${instructions}`;
      fs.writeFileSync(skillFile, content, "utf-8");
      console.log(`Skill "${name}" created.`);
      break;
    }

    case "edit": {
      const name = args[0];
      if (!name) {
        console.error("Usage: autark skill edit <name> [description] [instructions]");
        process.exit(1);
      }
      const existing = registry.get(name);
      if (!existing) {
        console.error(`Error: Skill "${name}" not found.`);
        process.exit(1);
      }
      const skillFile = path.join(skillsDir, name, "SKILL.md");
      if (!fs.existsSync(skillFile)) {
        console.error(`Error: Skill file not found at ${skillFile}`);
        process.exit(1);
      }
      const newDesc = args[1] ?? existing.description;
      const newInstr = args.slice(2).join(" ") || existing.instructions;
      const content = `---\nname: ${name}\ndescription: ${newDesc}\n---\n\n${newInstr}`;
      fs.writeFileSync(skillFile, content, "utf-8");
      console.log(`Skill "${name}" updated.`);
      break;
    }

    case "delete": {
      const name = args[0];
      if (!name) {
        console.error("Usage: autark skill delete <name>");
        process.exit(1);
      }
      if (!registry.get(name)) {
        console.error(`Error: Skill "${name}" not found.`);
        process.exit(1);
      }
      const skillDir = path.join(skillsDir, name);
      if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });
      console.log(`Skill "${name}" deleted.`);
      break;
    }

    default:
      console.error(`Unknown skill subcommand: "${subcommand}"`);
      console.error("Usage: autark skill <list|view|create|edit|delete> [args...]");
      process.exit(1);
  }
}
