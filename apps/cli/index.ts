#!/usr/bin/env node

import dotenv from "dotenv";
dotenv.config();

import { printHelp, printVersion } from "./help.js";
import { runGateway } from "./commands/gateway.js";
import { runServe } from "./commands/serve.js";
import { runOnboard } from "./commands/onboard.js";
import { runDoctor } from "./commands/doctor.js";
import { runBuild } from "./commands/build.js";
import { runSkill } from "./commands/skill.js";
import { showLauncher } from "./tui.js";

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  // No args → interactive TUI launcher
  if (!command) {
    await showLauncher();
    return;
  }

  // Help
  if (["help", "-h", "--help"].includes(command)) {
    printHelp();
    process.exit(0);
  }

  // Version
  if (command === "version" || command === "--version" || command === "-v") {
    printVersion();
    process.exit(0);
  }

  switch (command) {
    case "start":
    case "run":
      await runGateway();
      break;
    case "serve":
      await runServe();
      break;
    case "doctor":
      await runDoctor();
      break;
    case "build":
      await runBuild();
      break;
    case "skill":
      await runSkill(args[0] || "", args.slice(1));
      break;
    case "onboard":
      await runOnboard();
      break;
    default:
      console.error(`Unknown command: "${command}"`);
      console.error("Run 'autark help' for usage");
      process.exit(1);
  }
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
