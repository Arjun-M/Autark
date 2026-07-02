import fs from "fs";
import path from "path";
import os from "os";
import { execSync } from "child_process";
import { loadConfig, getSessionDir } from "../../../autark/config.js";
import { getAutarkDir, getProjectRoot, getWorkspacePath, getDefaultWorkspace } from "../../../autark/utils/helpers.js";

export async function runDoctor(): Promise<void> {
  console.log("\n═══ AUTARK DOCTOR ═══\n");

  let allGood = true;

  // Node.js version
  const nodeVersion = process.version;
  const nodeMajor = parseInt(nodeVersion.slice(1).split(".")[0]);
  console.log(`Node.js:    ${nodeVersion}${nodeMajor >= 18 ? " ✓" : " ✗ (need >=18)"}`);
  if (nodeMajor < 18) allGood = false;

  // Platform
  console.log(`Platform:   ${os.platform()} ${os.arch()}`);
  console.log(`Home:       ${os.homedir()}`);

  // Project root
  const projectRoot = getProjectRoot();
  console.log(`Project:    ${projectRoot}`);
  const packageJsonPath = path.join(projectRoot, "package.json");
  if (fs.existsSync(packageJsonPath)) {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf-8"));
    console.log(`Version:    ${pkg.version || "?"}`);
  }

  // Environment variables
  console.log("");
  console.log("── Env Vars ──");
  const apiKey = process.env.AI_API_KEY || process.env.AI_API_TOKEN || "";
  const apiBase = process.env.AI_BASE_URL || "";
  const model = process.env.AI_MODEL || "";
  const telegramToken = process.env.TELEGRAM_BOT_TOKEN || "";

  if (apiKey) {
    console.log(`  AI_API_KEY    ${"***" + apiKey.slice(-4)} ✓`);
  } else {
    console.log(`  AI_API_KEY    not set ✗`);
    allGood = false;
  }
  console.log(`  AI_MODEL      ${model || "gpt-4o (default)"}`);
  console.log(`  AI_BASE_URL   ${apiBase || "https://api.openai.com/v1 (default)"}`);
  if (telegramToken) {
    console.log(`  TELEGRAM_BOT  ${"***" + telegramToken.slice(-4)} (configured)`);
  }

  // Config file
  console.log("");
  console.log("── Config ──");
  const autarkDir = getAutarkDir();
  const configPath = path.join(autarkDir, "settings.json");
  let config: ReturnType<typeof loadConfig> | null = null;
  if (fs.existsSync(configPath)) {
    console.log(`  Config:   ${configPath} ✓`);
    try {
      config = loadConfig();
      const ws = getWorkspacePath(config.agents?.defaults?.workspace || "");
      console.log(`  Workspace: ${ws}`);
      console.log(`  Model:     ${config.agents?.defaults?.model || "gpt-4o"}`);
      console.log(`  Provider:  ${config.agents?.defaults?.provider || "openai"}`);
    } catch (e) {
      console.log(`  Config:   invalid — ${e} ✗`);
      allGood = false;
    }
  } else {
    console.log(`  Config:   not found (run 'autark onboard') ✗`);
    allGood = false;
  }

  // Check directories
  console.log("");
  console.log("── Directories ──");
  const sessionDir = path.join(autarkDir, "sessions");
  console.log(`  sessions: ${fs.existsSync(sessionDir) ? "exists" : "missing"}`);
  const ws = config ? getWorkspacePath(config.agents?.defaults?.workspace || "") : getDefaultWorkspace();
  console.log(`  workspace: ${fs.existsSync(ws) ? "exists" : "missing"} (${ws})`);

  // Check build status
  console.log("");
  console.log("── Build ──");
  const distDir = path.join(projectRoot, "dist");
  if (fs.existsSync(distDir)) {
    const files = fs.readdirSync(distDir);
    const jsFiles = files.filter(f => f.endsWith(".js"));
    console.log(`  dist/: ${jsFiles.length} JS files (${files.length} total)`);
  } else {
    console.log(`  dist/: not built (run 'autark build') ✗`);
    allGood = false;
  }

  const webuiDist = path.join(projectRoot, "apps", "web", "dist");
  if (fs.existsSync(webuiDist)) {
    console.log(`  webui/: ${fs.readdirSync(webuiDist).length} assets`);
  } else {
    console.log(`  webui/: not built (run 'autark build')`);
  }

  // TypeScript check
  try {
    execSync("npx tsc --noEmit 2>&1", { cwd: projectRoot, stdio: "pipe", timeout: 30000 });
    console.log(`  TypeScript:  no errors ✓`);
  } catch {
    console.log(`  TypeScript:  has errors (run 'npm run typecheck') ✗`);
    allGood = false;
  }

  // API connectivity test
  console.log("");
  console.log("── API Test ──");
  if (apiKey) {
    const baseUrl = apiBase || "https://api.openai.com/v1";
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = await res.json() as { data?: unknown[] };
        const count = data?.data?.length || 0;
        console.log(`  ${baseUrl}: connected ✓ (${count} models available)`);
      } else {
        const text = await res.text().catch(() => "unknown");
        console.log(`  ${baseUrl}: ${res.status} ${text.slice(0, 80)} ✗`);
        allGood = false;
      }
    } catch (e) {
      console.log(`  ${baseUrl}: connection failed — ${e} ✗`);
      allGood = false;
    }
  } else {
    console.log(`  SKIP: AI_API_KEY not set`);
  }

  // Summary
  console.log("");
  if (allGood) {
    console.log("═══ EVERYTHING LOOKS GOOD ═══\n");
  } else {
    console.log("═══ SOME ISSUES FOUND ═══\n");
  }
}
