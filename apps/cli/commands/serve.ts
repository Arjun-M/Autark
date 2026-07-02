import http from "http";
import { loadConfig, bootstrapModelsFromEnv, saveModels, loadModels } from "../../../autark/config.js";
import { getWorkspacePath, ensureDir, initAutarkStructure } from "../../../autark/utils/helpers.js";
import { logger } from "../../../autark/utils/logger.js";
import { AIAgent } from "../../../autark/agent/agent.js";
import { createProviderFromEnv, resolveProviderInfo } from "../../../autark/providers/registry.js";
import { LOGO, VERSION } from "../../../autark/version.js";

export async function runServe(portArg?: number): Promise<void> {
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

  logger.info("CLI", "Starting API server...");

  const providerInfo = resolveProviderInfo();
  logger.info("CLI", `Using ${providerInfo.name} provider, model: ${providerInfo.model || config.agents.defaults.model}`);

  const provider = createProviderFromEnv();
  provider.setModel(config.agents.defaults.model, config.agents.defaults.maxTokens);
  provider.setTemperature(config.agents.defaults.temperature);

  const agent = new AIAgent({ provider, config });

  const host = config.api?.host || "127.0.0.1";
  const port = portArg ?? config.api?.port ?? 8900;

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

  server.listen(port, host, () => {
    console.log(`${LOGO}`);
    console.log(`API Server v${VERSION}`);
    console.log(`Running at http://${host}:${port}/v1/chat/completions`);
  });
}
