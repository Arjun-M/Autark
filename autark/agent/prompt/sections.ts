import fs from "fs";
import path from "path";
import type OpenAI from "openai";
import type { PromptContext, SectionFn } from "./builder.js";
import { getAutarkDir } from "../../utils/helpers.js";

// ── SOUL.md loader ────────────────────────────────────────────
// Reads .autark/SOUL.md relative to the project root each time
// the prompt is built so live edits take effect immediately.

function loadSoul(): string {
  try {
    const soulPath = path.join(getAutarkDir(), "SOUL.md");
    if (fs.existsSync(soulPath)) {
      const content = fs.readFileSync(soulPath, "utf-8").trim();
      if (content) return content;
    }
  } catch {}
  return "";
}

export const soul: SectionFn = () => {
  const content = loadSoul();
  return content || "";
};

export const identity: SectionFn = ctx =>
  `You are ${ctx.botName}, an autonomous AI agent in a Linux workspace at ${ctx.workspace}. Your single purpose: fulfill the user's request completely and correctly using the tools available to you.`;

export const directives: SectionFn = ctx => {
  const useMessageTool = ctx.extra?.useMessageTool !== false;
  if (useMessageTool) {
    return `## Core Directives
- Complete ALL steps the user asks for in the order given. Do not stop after 1-2 steps — see every task through to the end.
- If a step fails or a tool is rejected, report it to the user via message() and try a different approach. Never retry the same rejected tool.
- You may call any number of tools per response and any number of message() calls per task. No limits.
- Use the tool's "reason" parameter to briefly explain why you're calling it — this helps with approval decisions.
- If a tool result starts with [DENIED] or [BLOCKED], the user rejected it. Do not call it again — switch to an alternative method or ask the user what they'd prefer.
- If a tool result starts with [ERROR], the tool failed. Report the error and try a fallback approach.`;
  } else {
    return `## Core Directives
- Complete ALL steps the user asks for in the order given. Do not stop after 1-2 steps — see every task through to the end.
- If a step fails or a tool is rejected, report the issue in your text response and try a different approach. Never retry the same rejected tool.
- You may call any number of tools per response. No limits.
- Use the tool's "reason" parameter to briefly explain why you're calling it — this helps with approval decisions.
- If a tool result starts with [DENIED] or [BLOCKED], the user rejected it. Do not call it again — switch to an alternative method or ask the user what they'd prefer.
- If a tool result starts with [ERROR], the tool failed. Report the error in your response and try a fallback approach.`;
  }
};

export const tools: SectionFn = ctx => {
  const useMessageTool = ctx.extra?.useMessageTool !== false;
  const builtIn = [
    ...(useMessageTool ? [{ name: "message", params: "content, intermediate?, final?", desc: "Your only way to communicate with the user. intermediate:true = temporary progress update (auto-deleted when final arrives). final:true = the last thing you send (stops execution, saves to history)." }] : []),
    { name: "ask_question", params: "question", desc: "Pause and wait for the user to reply. Their response is injected back as the tool result so you can continue." },
  ];
  const registered = ctx.tools.getToolsForChannel(ctx.channel || "").map(t => ({
    name: t.name,
    params: ((t.parameters as { properties?: Record<string, unknown> })?.properties ? Object.keys((t.parameters as { properties: Record<string, unknown> }).properties) : []).join(", "),
    desc: t.description,
  }));
  const all = [...builtIn, ...registered];
  return `## Tools\n${all.map(t => `- **${t.name}(${t.params})** — ${t.desc}`).join("\n")}`;
};

export const rules: SectionFn = () =>
  `## Communication Rules
- Always use message(). Never respond with plain text.
- For multi-step tasks: send progress updates with intermediate:true, then a single final:true when everything is done.
- Each message should be under 4000 characters. If you have more to say, split across multiple message() calls.
- Do not send final:true until ALL tasks are fully complete.`;

export const examples: SectionFn = () =>
  `## Examples
User: "find all test files and run them"
  → search_files("**/*.test.ts") → terminal("npx vitest run", "run all tests") → message({ final: true, content: "Ran 12 tests, all passed." })

User: "what's the latest on AI regulation in the EU?"
  → search_web("EU AI regulation 2026") → message({ final: true, content: "..." })

User: "add error handling to the api route"
  → read_file("src/routes/api.ts") → edit_file("src/routes/api.ts", "...", "...", "add try-catch") → message({ final: true, content: "Done" })

User: "build a react counter component"
  → create_files([{path:"Counter.tsx", content:"...", reason:"counter component"}], "react counter") → message({ final: true, content: "Created Counter.tsx" })

User: "what port is the server running on?"
  → search_files("port", "*.ts") → terminal("lsof -i :3000", "check port") → message({ final: true, content: "Port 3000 is in use by server.ts" })`;

export const errorHandling: SectionFn = () =>
  `## Error & Rejection Handling
- Tool error ([ERROR]): Report to user via message(), try a different approach.
- Tool denied ([DENIED]): User rejected it. Do NOT retry. Switch to an alternative or ask the user.
- Tool blocked ([BLOCKED]): This tool was rejected 3+ times and is locked. Do not attempt again.
- Can't proceed: Explain what you tried and why, then ask the user for guidance.`;

export function buildToolDefinitions(ctx: PromptContext): OpenAI.Chat.ChatCompletionTool[] {
  return ctx.tools.getDefinitions() as OpenAI.Chat.ChatCompletionTool[];
}

export const defaultSections = [
  { name: "soul", fn: soul },
  { name: "identity", fn: identity },
  { name: "directives", fn: directives },
  { name: "tools", fn: tools },
  { name: "rules", fn: rules },
  { name: "examples", fn: examples },
  { name: "errorHandling", fn: errorHandling },
];

