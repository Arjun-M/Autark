#!/usr/bin/env node

import dotenv from "dotenv";
dotenv.config();

import { loadConfig, saveConfig } from "./config/loader.js";
import { getWorkspacePath, getAutarkDir, ensureDir } from "./utils/helpers.js";
import { logger } from "./utils/logger.js";
import path from "path";
import { MessageBus } from "./bus/queue.js";
import { AgentLoop } from "./agent/loop.js";
import { createProviderFromEnv, resolveProviderInfo } from "./providers/base.js";
import { TelegramChannel } from "./channels/telegram/index.js";
import { WebUIChannel } from "./channels/webui/index.js";
import { LOGO, VERSION } from "./version.js";

const [command, ...args] = process.argv.slice(2);

function printHelp(): void {
  console.log(`
${LOGO}
Autark v${VERSION} - Autonomous Unified Task Agent Runtime Kernel

Usage: autark <command> [options]

Commands:
  agent              Start interactive agent session
  agent -m <msg>     Send single message and exit
  gateway            Start gateway server (HTTP + Telegram)
  serve              Start OpenAI-compatible API server
  onboard            Initialize configuration
  help               Show this help message

Environment Variables:
  AI_PROVIDER        Provider: openai, cloudflare, openrouter, gemini, sarvamai
  AI_MODEL           Model name for your provider
  AI_API_KEY         API key (or provider-specific env var)
  AI_BASE_URL        Override base URL for any provider

Provider-specific:
  CF_API_TOKEN        Cloudflare Workers AI
  SARVAM_API_KEY      Sarvam AI
  OPENROUTER_API_KEY  OpenRouter
  GEMINI_API_KEY      Google Gemini
  OPENAI_API_KEY      OpenAI

Telegram:
  TELEGRAM_BOT_TOKEN Bot token from @BotFather
  Configure allowed users in .autark/config.json

Examples:
  autark onboard
  AI_PROVIDER=cloudflare AI_API_KEY=xxx autark agent -m "Hello"
  autark gateway
  autark serve
`);
}

async function runAgent(): Promise<void> {
  const config = loadConfig();
  const workspace = getWorkspacePath(config.agents.defaults.workspace);
  ensureDir(workspace);

  logger.info("CLI", "Starting agent...");

  const providerInfo = resolveProviderInfo();
  logger.info("CLI", `Using ${providerInfo.name} provider, model: ${providerInfo.model || config.agents.defaults.model}`);

  const provider = createProviderFromEnv();
  provider.setModel(config.agents.defaults.model, config.agents.defaults.maxTokens);
  provider.setTemperature(config.agents.defaults.temperature);

  const bus = new MessageBus();
  const agent = new AgentLoop(config, bus, provider);

  const messageIdx = args.indexOf("-m") + 1 || args.indexOf("--message") + 1;
  if (messageIdx) {
    logger.info("CLI", `Processing message: ${args[messageIdx].slice(0, 50)}`);
    const response = await agent.processDirect(args[messageIdx], "cli:direct");
    console.log(`\n${response.content || "(no response)"}`);
    return;
  }

  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log(`Autark v${VERSION} - Interactive Mode`);
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
  console.log("Type 'exit' or Ctrl+C to quit");
  console.log("Type 'help' for commands\n");

  const readline = await import("readline");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const prompt = (): Promise<string> => new Promise(resolve => rl.question("\nYou > ", resolve));

  while (true) {
    try {
      const input = await prompt();
      if (["exit", "quit", "q"].includes(input.toLowerCase())) {
        console.log("\nGoodbye!");
        break;
      }
      if (["help", "h", "?"].includes(input.toLowerCase())) {
        console.log("\nCommands:");
        console.log("  exit, quit, q  - Exit the agent");
        console.log("  clear, cls     - Clear screen");
        console.log("  help, h        - Show this help");
        console.log("  status         - Show current config");
        continue;
      }
      if (["clear", "cls"].includes(input.toLowerCase())) {
        console.clear();
        continue;
      }
      if (input.toLowerCase() === "status") {
        console.log(`\nProvider: ${providerInfo.name}`);
        console.log(`Model: ${providerInfo.model || config.agents.defaults.model}`);
        console.log(`Workspace: ${workspace}`);
        continue;
      }
      if (!input.trim()) continue;

      console.log("\nThinking...\n");
      const response = await agent.processDirect(input, "cli:interactive");
      console.log(`Autark > ${response.content || "(no response)"}\n`);
    } catch (e) {
      console.error(`\nError: ${e}\n`);
    }
  }
  rl.close();
}

async function runGateway(): Promise<void> {
  const config = loadConfig();
  const workspace = getWorkspacePath(config.agents.defaults.workspace);
  ensureDir(workspace);

  logger.info("CLI", "Starting gateway...");

  const providerInfo = resolveProviderInfo();
  logger.info("CLI", `Using ${providerInfo.name} provider, model: ${providerInfo.model || config.agents.defaults.model}`);

  const provider = createProviderFromEnv();
  provider.setModel(config.agents.defaults.model, config.agents.defaults.maxTokens);
  provider.setTemperature(config.agents.defaults.temperature);

  const bus = new MessageBus();
  const agent = new AgentLoop(config, bus, provider);

  const uiChannel = new WebUIChannel(bus, config);
  const tgChannel = new TelegramChannel(bus, config);

  const portArg = args.find((a, i) => ["-p", "--port"].includes(a));
  const port = portArg ? parseInt(args[args.indexOf(portArg) + 1]) : (config.gateway?.port || 18790);

  console.log(`${LOGO}`);
  console.log(`Gateway v${VERSION}\n`);

  await uiChannel.start(bus, config);
  await tgChannel.start(bus, config);

  console.log(`> HTTP Gateway: http://localhost:${port}`);
  console.log(`> API Status: http://localhost:${port}/api/status`);
  console.log(`> Press Ctrl+C to stop\n`);

  (async () => {
    try {
      await agent.run();
    } catch (e) {
      logger.error("CLI", `Agent loop error: ${e}`);
    }
  })();

  const shutdown = async () => {
    console.log("\nShutting down...");
    await uiChannel.stop();
    await tgChannel.stop();
    agent.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function runServe(): Promise<void> {
  const config = loadConfig();
  const workspace = getWorkspacePath(config.agents.defaults.workspace);
  ensureDir(workspace);

  logger.info("CLI", "Starting API server...");

  const providerInfo = resolveProviderInfo();
  logger.info("CLI", `Using ${providerInfo.name} provider, model: ${providerInfo.model || config.agents.defaults.model}`);

  const provider = createProviderFromEnv();
  provider.setModel(config.agents.defaults.model, config.agents.defaults.maxTokens);
  provider.setTemperature(config.agents.defaults.temperature);

  const bus = new MessageBus();
  const agent = new AgentLoop(config, bus, provider);

  const httpMod = await import("http");
  const host = config.api?.host || "127.0.0.1";
  const port = config.api?.port || 8900;

  const server = httpMod.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${host}:${port}`);
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", async () => {
      if (url.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }

      if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
        try {
          const request = JSON.parse(body);
          const messages = request.messages || [];
          const lastMsg = messages[messages.length - 1]?.content || "";
          const response = await agent.processDirect(lastMsg, "api:default");

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            id: `chatcmpl-${Date.now()}`,
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: request.model || config.agents.defaults.model,
            choices: [{
              index: 0,
              message: { role: "assistant", content: response.content },
              finish_reason: "stop",
            }],
          }));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: String(e) } }));
        }
        return;
      }

      if (url.pathname === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: config.agents.defaults.model, object: "model" }] }));
        return;
      }

      res.writeHead(404);
      res.end("Not Found");
    });
  });

  server.listen(port, host, () => {
    console.log(`${LOGO}`);
    console.log(`API Server v${VERSION}`);
    console.log(`Running at http://${host}:${port}/v1/chat/completions`);
  });
}

async function runOnboard(): Promise<void> {
  console.log(`${LOGO} Autark v${VERSION} Setup\n`);

  const autarkDir = getAutarkDir();
  ensureDir(autarkDir);

  const workspace = path.join(autarkDir, "workspace");
  ensureDir(workspace);

  const providerName = (
    process.env.AI_PROVIDER ||
    process.env.PROVIDER ||
    "openai"
  ).toLowerCase();

  const apiKey = (
    process.env.AI_API_KEY ||
    process.env.CF_API_TOKEN ||
    process.env.SARVAM_API_KEY ||
    process.env.OPENROUTER_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.OPENAI_API_KEY
  );

  const model = (
    process.env.AI_MODEL ||
    process.env.MODEL ||
    process.env[`${providerName.toUpperCase()}_MODEL`]
  );

  const telegramToken = process.env.TELEGRAM_BOT_TOKEN;

  console.log("> Checking environment...");
  console.log(`    AI_PROVIDER: ${providerName}`);
  if (model) console.log(`    AI_MODEL: ${model}`);
  if (apiKey) {
    const keyName = apiKey === process.env.CF_API_TOKEN ? "CF_API_TOKEN" :
                    apiKey === process.env.SARVAM_API_KEY ? "SARVAM_API_KEY" :
                    apiKey === process.env.OPENROUTER_API_KEY ? "OPENROUTER_API_KEY" :
                    apiKey === process.env.GEMINI_API_KEY ? "GEMINI_API_KEY" :
                    apiKey === process.env.OPENAI_API_KEY ? "OPENAI_API_KEY" :
                    `${providerName.toUpperCase()}_API_KEY`;
    console.log(`    API Key: ${keyName} (${"***" + apiKey.slice(-4)})`);
  } else {
    console.log(`    API Key: not set (required)`);
  }
  if (telegramToken) {
    console.log(`    Telegram: TELEGRAM_BOT_TOKEN (${"***" + telegramToken.slice(-4)})`);
  }

  const defaultConfig = {
    agents: {
      defaults: {
        workspace,
        model: model || "gpt-4o",
        provider: providerName,
        botName: "autark",
        botIcon: "🤖",
      },
    },
    channels: {
      telegram: {
        enabled: !!telegramToken,
        token: telegramToken || null,
        allowedUsers: [],
        botName: "autark",
        botIcon: "🤖",
      },
      webui: { enabled: true },
    },
    providers: {
      [providerName]: { apiKey: apiKey || null },
    },
    api: { host: "127.0.0.1", port: 8900 },
    gateway: { host: "127.0.0.1", port: 18790 },
    tools: {},
    modelPresets: {},
  };

  saveConfig(defaultConfig as never);
  console.log(`\n> Config saved to ${autarkDir}/config.json`);
  console.log(`> Workspace created at ${workspace}`);

  if (!apiKey) {
    console.log("\nAutark ready! (API key not set)\n");
    console.log("Configure environment:");
    console.log("  AI_PROVIDER=openai");
    console.log("  AI_API_KEY=sk-...");
    console.log("\nThen: autark agent -m 'Hello!'");
  } else {
    console.log("\nAutark ready!");
    console.log("Run: autark agent -m 'Hello!'");
  }
}

async function main(): Promise<void> {
  if (!command || ["help", "-h", "--help"].includes(command)) {
    printHelp();
    process.exit(0);
  }

  switch (command) {
    case "agent": await runAgent(); break;
    case "gateway": await runGateway(); break;
    case "serve": await runServe(); break;
    case "onboard": await runOnboard(); break;
    default:
      console.error(`Unknown command: ${command}`);
      console.error("Run 'autark help' for usage");
      process.exit(1);
  }
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});