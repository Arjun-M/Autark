import { execSync } from "child_process";
import path from "path";
import { getProjectRoot } from "../../../autark/utils/helpers.js";

export async function runBuild(): Promise<void> {
  const root = getProjectRoot();

  console.log("Building Autark...\n");

  // Step 1: TypeScript
  console.log("▸ Compiling TypeScript...");
  try {
    execSync("npx tsc", { cwd: root, stdio: "inherit", timeout: 60000 });
    console.log("  TypeScript compiled ✓\n");
  } catch {
    console.error("  TypeScript compilation failed ✗\n");
    process.exit(1);
  }

  // Step 2: Vite frontend
  console.log("▸ Building WebUI frontend...");
  try {
    execSync("npx vite build", {
      cwd: path.join(root, "apps", "web"),
      stdio: "inherit",
      timeout: 60000,
    });
    console.log("  WebUI built ✓\n");
  } catch {
    console.error("  WebUI build failed (non-fatal, skip with --skip-webui) ✗\n");
  }

  console.log("Build complete. Run: autark start\n");
}
