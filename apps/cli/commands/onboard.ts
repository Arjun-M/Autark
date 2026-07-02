import { saveConfig, saveModels, loadModels } from "../../../autark/config.js";
import { getAutarkDir, getDefaultWorkspace, initAutarkStructure } from "../../../autark/utils/helpers.js";
import { LOGO, VERSION } from "../../../autark/version.js";

export async function runOnboard(): Promise<void> {
  console.log(`${LOGO} Autark v${VERSION} Setup\n`);

  initAutarkStructure();
  const workspace = getDefaultWorkspace();

  const apiKey = process.env.AI_API_KEY || process.env.AI_API_TOKEN;
  const model = process.env.AI_MODEL;
  const telegramToken = process.env.TELEGRAM_BOT_TOKEN;

  console.log("> Checking environment...");
  if (model) console.log(`    AI_MODEL: ${model}`);
  if (apiKey) {
    console.log(`    API Key: AI_API_KEY (${"***" + apiKey.slice(-4)})`);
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
        provider: "openai",
        botName: "autark",
      },
    },
    channels: {
      telegram: {
        enabled: !!telegramToken,
        token: telegramToken || null,
        allowedUsers: [],
        botName: "autark",
      },
      webui: { enabled: true },
    },
    providers: {
      openai: { apiKey: apiKey || null },
    },
    api: { host: "127.0.0.1", port: 8900 },
    gateway: { host: "127.0.0.1", port: 18790 },
    tools: {},
    modelPresets: {},
  };

  saveConfig(defaultConfig as never);
  // Sync default model to models.json
  const modelsCfg = loadModels();
  const modelId = model || "gpt-4o";
  const exists = modelsCfg.models.some(m => m.id === modelId);
  if (!exists) {
    modelsCfg.models.push({
      id: modelId,
      provider: "openai",
      base_url: process.env.AI_BASE_URL || "https://api.openai.com/v1",
      key: apiKey || "",
      max_token: 8192,
      temperature: 0.1,
      enabled: true,
    });
    saveModels(modelsCfg);
  }
  console.log(`\n> Config saved to ${getAutarkDir()}/settings.json`);
  console.log(`> Workspace created at ${workspace}`);

  if (!apiKey) {
    console.log("\nAutark ready! (API key not set)\n");
    console.log("Configure environment:");
    console.log("  AI_API_KEY=sk-...");
    console.log("  AI_BASE_URL=https://api.openai.com/v1");
    console.log("  AI_MODEL=gpt-4o");
    console.log("\nThen: autark start -m 'Hello!'");
  } else {
    console.log("\nAutark ready!");
    console.log("Run: autark start -m 'Hello!'");
  }
}
