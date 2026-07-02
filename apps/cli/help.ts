import { LOGO, VERSION } from "../../autark/version.js";

export function printHelp(): void {
  console.log(`
${LOGO}
Autark v${VERSION} — Autonomous Unified Task Agent Runtime Kernel

Usage: autark [command] [options]

Commands:
  (no command)      Interactive launcher (select components to start)
  start             Start all components (Web UI + Telegram)
  serve             Start OpenAI-compatible API server only
  doctor            Check your setup and diagnose issues
  build             Compile TypeScript + build frontend
  onboard           First-time setup wizard
  skill             Manage skills (list, view, create, edit, delete)
  help              Show this help message
  version           Show version

Environment:
  AUTARK_SECRET_KEY    Secret key to unlock the WebUI (auto-generated if unset)
  AI_API_KEY           API key (required)
  AI_API_TOKEN         Alternative name for API key
  AI_MODEL             Model name (default: gpt-4o)
  AI_BASE_URL          API base URL (default: https://api.openai.com/v1)
  TELEGRAM_BOT_TOKEN   Telegram bot token (optional)

Examples:
  autark                    Interactive launcher
  autark start              Start everything
  autark serve              API server only
  autark doctor             Check everything works
  autark build              Build from source
  autark onboard            First-time setup
`);
}

export function printVersion(): void {
  console.log(`Autark v${VERSION}`);
}
