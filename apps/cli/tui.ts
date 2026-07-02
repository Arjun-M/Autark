import { confirm, input } from "@inquirer/prompts";
import { LOGO, VERSION } from "../../autark/version.js";
import { prepareCore, startWebUI, startTelegram } from "./commands/gateway.js";

export async function showLauncher(): Promise<void> {
  console.clear();
  console.log(LOGO);
  console.log(`  Autark v${VERSION}\n`);

  const startWeb = await confirm({ message: "Start Web UI?", default: true });
  const startTg = await confirm({ message: "Start Telegram?", default: false });

  if (!startWeb && !startTg) {
    console.log("\nNothing selected. Use 'autark <command>' for other commands.");
    process.exit(0);
  }

  let webPort: number | undefined;
  let host: string | undefined;

  if (startWeb) {
    const p = await input({ message: "Web UI port:", default: "18790" });
    webPort = parseInt(p, 10) || 18790;
  }

  const h = await input({ message: "Bind host:", default: "127.0.0.1" });
  host = h || "127.0.0.1";

  console.clear();
  console.log(LOGO);
  console.log(`  Autark v${VERSION}\n`);

  const { config, agent } = await prepareCore();

  const servers: Array<{ stop: () => Promise<void> }> = [];

  if (startWeb) {
    const ui = await startWebUI(config, agent, webPort, host);
    servers.push({ stop: () => ui.stop() });
  }

  if (startTg) {
    const tg = await startTelegram(config, agent);
    if (tg) {
      servers.push({ stop: () => tg.stop() });
    } else {
      console.log("> Telegram:   skipped (set TELEGRAM_BOT_TOKEN and run 'autark onboard')");
    }
  }

  const running = [startWeb && "Web UI", startTg && "Telegram"].filter(Boolean);
  console.log(`\nRunning: ${running.join(", ")}`);
  console.log("Press Ctrl+C to stop\n");

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) {
      console.log("\nForcing exit...");
      process.exit(1);
    }
    shuttingDown = true;
    console.log("\nShutting down gracefully... Press Ctrl+C again to force exit.");
    
    setTimeout(() => {
      console.log("\nGraceful shutdown timed out. Forcing exit...");
      process.exit(1);
    }, 3000).unref();

    try {
      for (const s of servers) {
        try {
          await s.stop();
        } catch (e) {
          console.error(`Error stopping server:`, e);
        }
      }
      agent.stop();
    } catch (e) {
      console.error(`Error during shutdown:`, e);
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
