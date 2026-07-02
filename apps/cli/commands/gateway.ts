import http from "http";
import { loadConfig, bootstrapModelsFromEnv, saveModels, loadModels } from "../../../autark/config.js";
import { getWorkspacePath, ensureDir, initAutarkStructure } from "../../../autark/utils/helpers.js";
import { logger } from "../../../autark/utils/logger.js";
import { AIAgent } from "../../../autark/agent/agent.js";
import { createProviderFromEnv, resolveProviderInfo } from "../../../autark/providers/registry.js";
import { TelegramChannel } from "../../telegram/index.js";
import { WebUIChannel, getSecretKey } from "../../web/index.js";
import { LOGO, VERSION } from "../../../autark/version.js";
import type { Config } from "../../../autark/config.js";

export interface CoreSetup {
  config: Config;
  agent: AIAgent;
}

export async function prepareCore(): Promise<CoreSetup> {
  const config = loadConfig();
  initAutarkStructure();
  bootstrapModelsFromEnv();
  // Ensure default model from settings.json exists in models.json
  const modelsCfg = loadModels();
  const defaultModel = config.agents?.defaults?.model;
  if (defaultModel && !modelsCfg.models.some(m => m.id === defaultModel)) {
    modelsCfg.models.push({
      id: defaultModel,
      provider: config.agents?.defaults?.provider || "openai",
      base_url: config.providers?.openai?.apiBase || process.env.AI_BASE_URL || "https://api.openai.com/v1",
      key: config.providers?.openai?.apiKey || process.env.AI_API_KEY || process.env.AI_API_TOKEN || "",
      max_token: 8192,
      temperature: 0.1,
      enabled: true,
    });
    saveModels(modelsCfg);
  }
  const workspace = getWorkspacePath(config.agents.defaults.workspace);
  ensureDir(workspace);

  logger.info("CLI", "Starting Autark...");

  const providerInfo = resolveProviderInfo();
  logger.info("CLI", `Using ${providerInfo.name} provider, model: ${providerInfo.model || config.agents.defaults.model}`);

  const provider = createProviderFromEnv();
  provider.setModel(config.agents.defaults.model, config.agents.defaults.maxTokens);
  provider.setTemperature(config.agents.defaults.temperature);

  const agent = new AIAgent({ provider, config });

  return { config, agent };
}

export async function startWebUI(config: Config, agent: AIAgent, portOverride?: number, hostOverride?: string): Promise<WebUIChannel> {
  if (portOverride !== undefined) {
    config.gateway.port = portOverride;
  }
  if (hostOverride !== undefined) {
    config.gateway.host = hostOverride;
  }

  if (!process.env.AUTARK_SECRET_KEY) {
    console.log(`> AUTARK_SECRET_KEY (auto-generated): ${getSecretKey()}`);
    console.log(`> Set this as env var or remember it for future logins`);
  }

  const uiChannel = new WebUIChannel();
  await uiChannel.start(config, agent);
  console.log(`> Web UI:     http://${config.gateway.host}:${config.gateway.port}`);

  return uiChannel;
}

export async function startTelegram(config: Config, agent: AIAgent): Promise<TelegramChannel | null> {
  // Check config file + env var fallback
  let tgConfig = config.channels?.telegram;
  const envToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!tgConfig?.token && envToken) {
    config.channels.telegram = { ...config.channels.telegram, token: envToken, enabled: true };
    tgConfig = config.channels.telegram;
  }
  if (!tgConfig?.enabled || !tgConfig.token) {
    return null;
  }

  const tgChannel = new TelegramChannel();
  await tgChannel.start(config, agent);
  console.log("> Telegram:   bot started");

  return tgChannel;
}

export async function startAPIServer(config: Config, agent: AIAgent, portOverride?: number, hostOverride?: string): Promise<http.Server> {
  const host = hostOverride ?? config.api?.host ?? "127.0.0.1";
  const port = portOverride ?? config.api?.port ?? 8900;

  const server = http.createServer(async (req, res) => {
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

  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  console.log(`> API Server: http://${host}:${port}/v1/chat/completions`);

  return server;
}

export interface GatewayOptions {
  web?: boolean;
  telegram?: boolean;
  api?: boolean;
  webPort?: number;
  apiPort?: number;
  host?: string;
}

export async function runGateway(opts?: GatewayOptions): Promise<void> {
  const { config, agent } = await prepareCore();

  const options: GatewayOptions = {
    web: opts?.web ?? true,
    telegram: opts?.telegram ?? true,
    api: opts?.api ?? false,
    webPort: opts?.webPort,
    apiPort: opts?.apiPort,
    host: opts?.host,
  };

  console.log(`${LOGO}`);
  console.log(`Gateway v${VERSION}\n`);

  const servers: Array<{ stop: () => Promise<void> }> = [];

  if (options.web) {
    const ui = await startWebUI(config, agent, options.webPort, options.host);
    servers.push({ stop: () => ui.stop() });
  }

  if (options.telegram) {
    const tg = await startTelegram(config, agent);
    if (tg) servers.push({ stop: () => tg.stop() });
  }

  if (options.api) {
    const apiServer = await startAPIServer(config, agent, options.apiPort, options.host);
    servers.push({ stop: async () => { await new Promise<void>(r => apiServer.close(() => r())); } });
  }

  const started = [options.web && "Web UI", options.telegram && "Telegram", options.api && "API Server"].filter(Boolean);
  console.log(`\nRunning: ${started.join(", ")}`);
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
