import { Bot, Context, InlineKeyboard } from "grammy";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { Config } from "../../autark/config.js";

import { logger } from "../../autark/utils/logger.js";
import { getAutarkDir, ensureDir } from "../../autark/utils/helpers.js";
import { SessionManager } from "../../autark/session/manager.js";
import { VERSION } from "../../autark/version.js";
import { md2html } from "./md2html.js";
import { post } from "./http.js";
import { setBot, sendDraft, sendFinal, resetDraft } from "./rich.js";
import { TEXTS } from "./texts.js";
import { convertContentToText, type AIAgent } from "../../autark/agent/agent.js";
import { calculateCost, agentModelPricing } from "../../autark/utils/pricing.js";

const TIMEOUT = 300000;           // 5-minute hard cap (edge 4.1)
const APPROVAL_TIMEOUT = 120000;  // 2-minute approval timeout (edge 1.3)
const QUESTION_TIMEOUT = 120000;  // 2-minute question timeout (edge 1.3)
const MAX_TG = TEXTS.splitMaxChars;
const SEP = TEXTS.approval.suffix;
const DECISION = TEXTS.approval.decision;

interface Secrets {
  owner?: { chatId: string; userId: string; authenticatedAt: string };
}

const OWNER_START_MESSAGES = TEXTS.startMessages;

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Split long text into ≤4000-char parts suitable for Telegram (edge 4.4). */
function splitMsg(text: string): string[] {
  if (text.length <= MAX_TG) return [text];
  const parts: string[] = [];
  let cur = "";
  for (const p of text.split("\n\n")) {
    if (cur.length + p.length + 2 > MAX_TG) { parts.push(cur); cur = p; }
    else cur += (cur ? "\n\n" : "") + p;
  }
  if (cur) parts.push(cur);
  return parts.length ? parts : [text.slice(0, MAX_TG)];
}

function partsToText(content: string): string {
  try {
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((p: any) => p.type === "text")
        .map((p: any) => String(p.value || ""))
        .join("");
    }
  } catch { /* not JSON — return as-is */ }
  return content;
}

/** Build an approval message based on tool name and args. */
function buildApprovalMsg(toolName: string, args: Record<string, unknown>): string {
  const reason = String(args.reason || "").slice(0, 300);
  let baseMsg: string;
  if (toolName === "terminal") {
    const cmd = String(args.command || "").slice(0, 500);
    baseMsg = TEXTS.approval.terminal(cmd);
  } else if (toolName === "create_files") {
    const files = (args.files || []) as { path?: string; reason?: string }[];
    const list = files
      .map(f => "• <code>" + (f.path || "").slice(0, 100) + "</code>" + (f.reason ? " — " + f.reason.slice(0, 80) : ""))
      .join("\n");
    baseMsg = TEXTS.approval.createFiles(list, files.length);
  } else {
    const fp = String(args.path || "").slice(0, 200);
    baseMsg = TEXTS.approval.writeFile(fp);
  }
  if (reason) baseMsg += TEXTS.approval.reason(reason);
  return baseMsg;
}

let _info = `## Autark v${VERSION}\n\n` +
  `Autonomous Unified Task Agent Runtime Kernel\n\n` +
  `- **Runtime:** CLI + Telegram + Web\n` +
  `- **LLMs:** Claude, GPT, Gemini, DeepSeek, Grok, Qwen, Mistral, Llama, and more\n` +
  `- **Capabilities:** Code, shell, web search, file editing, planning, research\n\n` +
  `[GitHub](https://github.com/Arjun-M/Autark) · Open Sourced`

// ── Channel ───────────────────────────────────────────────────────────────────

export class TelegramChannel {
  name = "telegram";
  private bot: Bot | null = null;
  private sessions = new SessionManager();
  private secretsFile: string = "";
  private ownerId: string | null = null;
  private running = false;
  private agent?: AIAgent;
  private config?: Config;

  // ── Per-chat state ────────────────────────────────────────────────────────
  // These maps track one boolean per chatId: whether a conversation is
  // currently in-flight and whether a question is being awaited.
  // All heavy state (intermediate msg ids, queued messages, etc.) is stored
  // in closures local to each handleMessage() invocation.

  /** Chats with an in-flight processMessage() call. */
  private activeCalls = new Set<string>();
  /** Chats awaiting an answer from onQuestion. */
  private questionResolvers = new Map<string, (text: string) => void>();
  /** Messages queued while a call is in flight (follow-up queuing, edge 4.2). */
  private followUpQueue = new Map<string, { text: string; userId: string; msgId: number }[]>();
  /** Auth state for non-owner users. */
  private authPending = new Map<string, { msgId: number; otp: string }>();
  // pendingApprovals is stored per-call as a closure variable — see onApproval below.
  // We keep a class-level map only for the callback_query handler to resolve.
  private approvalResolvers = new Map<string, {
    resolve: (approved: boolean) => void;
    baseMsg: string;
    msgId: number;
  }>();

  // ── start() ───────────────────────────────────────────────────────────────

  async start(config: Config, agent: AIAgent): Promise<void> {
    this.config = config;
    this.agent = agent;

    const tgConfig = config.channels?.telegram;
    if (!tgConfig?.enabled || !tgConfig.token) return;

    this.running = true;
    this.secretsFile = path.join(getAutarkDir(), "secrets.json");
    ensureDir(getAutarkDir());
    this.loadSecrets();
    this.bot = new Bot(tgConfig.token);
    setBot(this.bot);

    // ── Commands ─────────────────────────────────────────────────────────────

    this.bot.command("start", async (ctx: Context) => {
      const chatId = String(ctx.chat?.id);
      if (chatId === this.ownerId) {
        const greet = OWNER_START_MESSAGES[Math.floor(Math.random() * OWNER_START_MESSAGES.length)]
          .replace(/\{name\}/g, ctx.from?.first_name || "there")
          .replace(/\{day\}/g, ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date().getDay()])
          .replace(/\{time\}/g, new Date().toLocaleTimeString());
        await ctx.reply(
          `🧠 <b>Autark</b> v${VERSION}\n\n` +
          `<i>Autonomous Unified Task Agent Runtime Kernel</i>\n\n` +
          `${greet}\n\n` +
          `Run <b>/help</b> for all commands or use the buttons below.`,
          { parse_mode: "HTML", reply_markup: new InlineKeyboard().text("📊 Usage", "menu:usage").text("❓ Help", "menu:help") }
        );
      } else {
        await ctx.reply(TEXTS.notOwner.start.replace(/\{VERSION\}/g, VERSION), { parse_mode: "HTML" });
      }
    });

    this.bot.command("help", async (ctx: Context) => {
      const chatId = String(ctx.chat?.id);
      if (chatId === this.ownerId) {
        await sendFinal(chatId,
          _info + "\n\n" +
          `**Autark** Commands\n\n` +
          `🚀 /start  — Bot information\n` +
          `📊 /usage  — Token usage statistics\n` +
          `ℹ️ /info   — Version and system info\n` +
          `🆕 /new    — Start a new conversation`
        );
      } else {
        await ctx.reply(TEXTS.notOwner.help, { parse_mode: "HTML" });
      }
    });

    this.bot.command("new", async (ctx: Context) => {
      const chatId = String(ctx.chat?.id);
      if (chatId !== this.ownerId) { await ctx.reply(TEXTS.notOwner.ownerOnly, { parse_mode: "HTML" }); return; }
      const session = this.sessions.getOrCreate("t-" + chatId);
      session.clear();
      this.sessions.save(session);
      await ctx.reply(`<b>New session started. All set to fire up!</b>`, { parse_mode: "HTML" });
    });

    this.bot.command("usage", async (ctx: Context) => {
      const usageFile = path.join(getAutarkDir(), "usage.json");
      let entries: any[] = [];
      try { if (fs.existsSync(usageFile)) entries = JSON.parse(fs.readFileSync(usageFile, "utf-8")); } catch { }

      const tot = { calls: entries.length, tp: 0, tc: 0, tca: 0, todayCalls: 0 };
      const byModel: Record<string, { calls: number; tp: number; tc: number; tca: number }> = {};
      const byChannel: Record<string, number> = {};
      const now = new Date();

      for (const e of entries) {
        tot.tp += e.promptTokens || 0;
        tot.tc += e.completionTokens || 0;
        tot.tca += e.cachedTokens || 0;

        const m = (e.model || "unknown").split("/").slice(-2).join("/");
        if (!byModel[m]) byModel[m] = { calls: 0, tp: 0, tc: 0, tca: 0 };
        byModel[m].calls++;
        byModel[m].tp += e.promptTokens || 0;
        byModel[m].tc += e.completionTokens || 0;
        byModel[m].tca += e.cachedTokens || 0;

        const ch = e.channel || "unknown";
        byChannel[ch] = (byChannel[ch] || 0) + 1;

        if (e.timestamp) {
          const d = new Date(e.timestamp);
          if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate())
            tot.todayCalls++;
        }
      }

      const sorted = Object.entries(byModel).sort((a, b) => b[1].calls - a[1].calls);
      const maxTotal = Math.max(...sorted.map(([, d]) => d.tp + d.tc), 1);
      const BAR = 16;

      const tableHeader = "| Model | Calls | Cost | In↓ | Out↑ |";
      const tableSep = "|-------|-------|------|-----|------|";
      const tableRows = sorted.map(([m, d]) => {
        const free = m.includes("free");
        const p = Object.keys(agentModelPricing).find(k => m.toLowerCase().includes(k));
        const cost = free ? "Free" : p ? (() => {
          const c = calculateCost(p, d.tp, d.tc);
          return c < 0.01 ? "<$0.01" : `~$${c.toFixed(2)}`;
        })() : "N/A";
        return `| ${m} | ${d.calls} | ${cost} | ${d.tp.toLocaleString()} | ${d.tc.toLocaleString()} |`;
      }).join("\n");

      const chTableHeader = "| Channel | Calls |";
      const chTableSep = "|---------|-------|";
      const chRows = Object.entries(byChannel)
        .sort((a, b) => b[1] - a[1])
        .map(([ch, n]) => `| ${ch} | ${n} |`)
        .join("\n");

      const chatId = String(ctx.chat?.id);
      await sendFinal(chatId,
        `# Usage\n` +
        `${tot.calls} calls (${tot.todayCalls} today) · ${(tot.tp + tot.tc).toLocaleString()} tok\n\n` +
        `${tableHeader}\n${tableSep}\n${tableRows}\n\n` +
        `## Total\n` +
        `| In↓ | Out↑ | Cached |\n` +
        `|-----|------|--------|\n` +
        `| ${tot.tp.toLocaleString()} | ${tot.tc.toLocaleString()} | ${tot.tca.toLocaleString()} |\n\n` +
        `## Channels\n${chTableHeader}\n${chTableSep}\n${chRows}`,
      );
    });

    this.bot.command("info", async (ctx: Context) => {
      const chatId = String(ctx.chat?.id);
      await sendFinal(chatId, _info + "\n\n" +
        `**Autark** Commands\n\n` +
        `🚀 /start  — Bot information\n` +
        `📊 /usage  — Token usage statistics\n` +
        `ℹ️ /info   — Version and system info\n` +
        `🆕 /new    — Start a new conversation`);
    });

    // ── Callback query (inline keyboard buttons) ──────────────────────────────

    this.bot.on("callback_query", async (ctx) => {
      const data = ctx.callbackQuery.data;
      const cid = ctx.callbackQuery.message?.chat?.id;
      const mid = ctx.callbackQuery.message?.message_id;
      if (!cid || !mid) return;
      const chatId = String(cid);
      if (!data) return;

      // Auth callbacks
      if (data.startsWith("auth:")) {
        const action = data.slice(5);
        if (action === "continue") {
          const otp = crypto.randomInt(100000, 999999).toString();
          // const border = "=".repeat(50);
          logger.info("AUTH", ` |>   🔐 OTP FOR CHAT ${chatId}: ${otp}\n`);
          this.authPending.set(chatId, { msgId: mid, otp });
          await ctx.api.editMessageText(chatId, mid, TEXTS.auth.awaitingOtp, { parse_mode: "HTML" }).catch(() => { });
        } else if (action === "later") {
          this.authPending.delete(chatId);
          await ctx.api.deleteMessage(chatId, mid).catch(() => { });
        }
        await ctx.answerCallbackQuery().catch(() => { });
        return;
      }

      // Menu callbacks
      if (data.startsWith("menu:")) {
        const action = data.slice(5);

        if (action === "usage") {
          const usageFile = path.join(getAutarkDir(), "usage.json");
          let entries: any[] = [];
          try { if (fs.existsSync(usageFile)) entries = JSON.parse(fs.readFileSync(usageFile, "utf-8")); } catch { }
          const tot = { calls: entries.length, tp: 0, tc: 0, tca: 0, todayCalls: 0 };
          const byModel: Record<string, { calls: number; tp: number; tc: number; tca: number }> = {};
          const byChannel: Record<string, number> = {};
          const now = new Date();
          for (const e of entries) {
            tot.tp += e.promptTokens || 0; tot.tc += e.completionTokens || 0; tot.tca += e.cachedTokens || 0;
            const m = (e.model || "unknown").split("/").slice(-2).join("/");
            if (!byModel[m]) byModel[m] = { calls: 0, tp: 0, tc: 0, tca: 0 };
            byModel[m].calls++; byModel[m].tp += e.promptTokens || 0; byModel[m].tc += e.completionTokens || 0; byModel[m].tca += e.cachedTokens || 0;
            const ch = e.channel || "unknown"; byChannel[ch] = (byChannel[ch] || 0) + 1;
            if (e.timestamp) {
              const d = new Date(e.timestamp);
              if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate())
                tot.todayCalls++;
            }
          }
          const sorted = Object.entries(byModel).sort((a, b) => b[1].calls - a[1].calls);
          const tableRows = sorted.map(([m, d]) => {
            const free = m.includes("free");
            const p = Object.keys(agentModelPricing).find(k => m.toLowerCase().includes(k));
            const cost = free ? "Free" : p ? (() => {
              const c = calculateCost(p, d.tp, d.tc); return c < 0.01 ? "<$0.01" : `~$${c.toFixed(2)}`;
            })() : "N/A";
            return `| ${m} | ${d.calls} | ${cost} | ${d.tp.toLocaleString()} | ${d.tc.toLocaleString()} |`;
          }).join("\n");
          const chRows = Object.entries(byChannel).sort((a, b) => b[1] - a[1]).map(([ch, n]) => `| ${ch} | ${n} |`).join("\n");
          const md =
            `# Usage\n${tot.calls} calls (${tot.todayCalls} today) · ${(tot.tp + tot.tc).toLocaleString()} tok\n\n` +
            `| Model | Calls | Cost | In↓ | Out↑ |\n|-------|-------|------|-----|------|\n${tableRows}\n\n` +
            `## Total\n| In↓ | Out↑ | Cached |\n|-----|------|--------|\n| ${tot.tp.toLocaleString()} | ${tot.tc.toLocaleString()} | ${tot.tca.toLocaleString()} |\n\n` +
            `## Channels\n| Channel | Calls |\n|---------|-------|\n${chRows}`;
          await post(`https://api.telegram.org/bot${(this.bot as any).token}/editMessageText`, {
            chat_id: Number(chatId), message_id: mid, rich_message: { markdown: md },
            reply_markup: { inline_keyboard: [[{ text: "← Back", callback_data: "menu:back" }]] }
          }).catch(() => { });
        } else if (action === "help") {
          await ctx.api.editMessageText(chatId, mid, TEXTS.owner.help, {
            parse_mode: "HTML", reply_markup: new InlineKeyboard().text("← Back", "menu:back")
          }).catch(() => { });
        } else {
          const greet = OWNER_START_MESSAGES[Math.floor(Math.random() * OWNER_START_MESSAGES.length)]
            .replace(/\{name\}/g, ctx.from?.first_name || "there")
            .replace(/\{day\}/g, ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date().getDay()])
            .replace(/\{time\}/g, new Date().toLocaleTimeString());
          await ctx.api.editMessageText(chatId, mid, `🧠 <b>Autark</b> v${VERSION}\n\n${greet}`, {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard().text("📊 Usage", "menu:usage").text("❓ Help", "menu:help")
          }).catch(() => { });
        }
        await ctx.answerCallbackQuery().catch(() => { });
        return;
      }

      if (!data.startsWith("approve:")) return;
      const approved = data === "approve:yes";
      const entry = this.approvalResolvers.get(chatId);
      if (entry && entry.msgId === mid) {
        this.approvalResolvers.delete(chatId);
        logger.telegram(`Approval: ${chatId} → ${approved ? "YES" : "NO"}`);
        entry.resolve(approved);
        await ctx.api.editMessageText(
          chatId, entry.msgId,
          entry.baseMsg + (approved ? DECISION.yes : DECISION.no),
          { parse_mode: "HTML" },
        ).catch(() => { });
      } else {
        logger.telegram(`Stale callback for ${chatId} msg=${mid} tracked=${entry?.msgId}`);
      }
      await ctx.answerCallbackQuery().catch(() => { });
    });

    this.bot.catch((err) => {
      logger.error("TELEGRAM", `Bot error: ${err.message}`);
    });

    // ── Text message handler ──────────────────────────────────────────────────

    this.bot.on("message:text", async (ctx: Context) => {
      const cm = ctx.message;
      if (!cm) return;
      const text = cm.text;
      if (!text || text.startsWith("/")) return;
      const chatId = String(ctx.chat?.id);
      const userId = String(ctx.from?.id);
      if (!chatId) return;

      // ── Authentication gate ─────────────────────────────────────────────────
      if (this.ownerId !== chatId) {
        const pending = this.authPending.get(chatId);
        if (pending && pending.otp) {
          if (text === pending.otp) {
            this.ownerId = chatId;
            this.saveSecrets({ owner: { chatId, userId, authenticatedAt: new Date().toISOString() } });
            this.authPending.delete(chatId);
            await this.bot!.api.editMessageText(chatId, pending.msgId, TEXTS.auth.success, { parse_mode: "HTML" }).catch(() => { });
            await ctx.reply(TEXTS.auth.welcome, { parse_mode: "HTML" });
          } else {
            const errMsg = await ctx.reply(TEXTS.auth.invalidOtp, { parse_mode: "HTML" });
            setTimeout(async () => { try { await this.bot!.api.deleteMessage(chatId, errMsg.message_id); } catch { } }, 5000);
          }
          return;
        }
        const authMsg = await ctx.reply(TEXTS.auth.prompt, {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("✅ Continue", "auth:continue").text("⏳ Maybe Later", "auth:later"),
        }).catch(() => null);
        if (authMsg) this.authPending.set(chatId, { msgId: authMsg.message_id, otp: "" });
        return;
      }

      // ── Owner: check if onQuestion is awaiting a reply ──────────────────────
      const questionResolver = this.questionResolvers.get(chatId);
      if (questionResolver) {
        this.questionResolvers.delete(chatId);
        questionResolver(text);
        return;
      }

      // ── Owner: queue follow-up if a call is in-flight ──────────────────────
      // Edge 4.2: store queued messages locally; process after processMessage returns
      if (this.activeCalls.has(chatId)) {
        if (!this.followUpQueue.has(chatId)) this.followUpQueue.set(chatId, []);
        const qMsg = await ctx.reply(TEXTS.status.queued, { parse_mode: "HTML" });
        this.followUpQueue.get(chatId)!.push({ text, userId, msgId: qMsg.message_id });
        return;
      }

      // ── Normal flow: dispatch to agent ─────────────────────────────────────
      logger.telegram(`Msg from ${userId}: ${text.slice(0, 40)}`);
      this.activeCalls.add(chatId);

      // Fire-and-forget — keep Telegram handler non-blocking
      this.handleMessage({ chatId, userId, text, userMsgId: cm.message_id })
        .catch(e => logger.error("TELEGRAM", `handleMessage error: ${e}`));
    });

    this.bot.start().catch(e => logger.error("TELEGRAM", `Bot start error: ${e}`));
    logger.info("TELEGRAM", "Bot started");
  }

  // ── Core per-message handler ──────────────────────────────────────────────────
  //
  // All per-call state lives in this closure — no class-level pendingChats map needed.
  // Callbacks are wired inline and write directly to Telegram via this.bot.
  //
  private async handleMessage(opts: {
    chatId: string;
    userId: string;
    text: string;
    userMsgId: number;
  }): Promise<void> {
    const { chatId, userId, text, userMsgId } = opts;

    const approvalMsgIds: number[] = [];

    // ── Session setup ─────────────────────────────────────────────────────────
    const session = this.sessions.getOrCreate("t-" + chatId);

    try {
      // ── Streaming: accumulated response buffer ─────────────────────────
      let responseBuffer = "";
      let draftThrottle = 0;
      const DRAFT_INTERVAL = 600; // ms between draft updates
      resetDraft();
      let intermediateLines: string[] = ["Thinking"];
      let currentToolStep = "";
      let finalizedTextLength = 0;

      const getToolLabel = (name: string): string => {
        if (name === "search_web") return "Searching";
        return name.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
      };

      const buildDraftText = (content: string): string => {
        const quoteLines: string[] = [];
        for (const line of intermediateLines) {
          quoteLines.push(`> ${line}`);
        }
        if (currentToolStep) {
          quoteLines.push(`> ${currentToolStep}`);
        }
        if (quoteLines.length === 0) {
          return content;
        }
        const quoteBlock = quoteLines.join("\n");
        if (content.trim()) {
          return content.trim() + "\n" + quoteBlock;
        } else {
          return quoteBlock;
        }
      };

      const updateDraft = () => {
        const unsentContent = responseBuffer.slice(finalizedTextLength);
        const draftText = buildDraftText(unsentContent);
        sendDraft(chatId, draftText).catch(() => { });
      };

      const clearInitialThinking = () => {
        const idx = intermediateLines.indexOf("Thinking");
        if (idx !== -1) {
          intermediateLines.splice(idx, 1);
        }
      };

      // Send initial thinking draft immediately
      updateDraft();

      // ── Edge 4.1: race processMessage against a hard 5-minute timeout ────────
      const result = await Promise.race([
        this.agent!.processMessage({
          channel: "telegram",
          chatId,
          content: text,
          useMessageTool: false,
          history: session.getHistory(20).map((h: any) => ({
            role: h.role === "intermediate" ? "assistant" : h.role,
            content: convertContentToText(h.content),
          })),
          callbacks: {
            // ── onDelta: stream tokens as rich message draft ────────────────
            onDelta: (token) => {
              clearInitialThinking();
              responseBuffer += token;
              const now = Date.now();
              if (now - draftThrottle >= DRAFT_INTERVAL) {
                draftThrottle = now;
                updateDraft();
              }
            },

            // ── onThinkingStep: show tool calls only ──────────────────────
            onThinkingStep: (step) => {
              clearInitialThinking();
              if (step.step === "tool_execution_started" && step.details?.name) {
                currentToolStep = getToolLabel(String(step.details.name));
                updateDraft();
              }
            },

            // ── onApproval: show inline keyboard, await button click ────────
            onApproval: async ({ toolName, args }) => {
              const queue = this.followUpQueue.get(chatId);
              if (queue && queue.length > 0) {
                logger.telegram(`Auto-reject approval for ${chatId} — follow-up queued`);
                return false;
              }

              // 1. Stop/finalize the current draft
              const unsentContent = responseBuffer.slice(finalizedTextLength);
              if (unsentContent.trim()) {
                await sendFinal(chatId, unsentContent);
              } else {
                resetDraft();
              }
              finalizedTextLength = responseBuffer.length;

              // 2. Send permission request message
              const baseMsg = buildApprovalMsg(toolName, args);
              const msg = await this.bot!.api.sendMessage(chatId, baseMsg + SEP, {
                parse_mode: "HTML",
                reply_markup: new InlineKeyboard().text("✅ Yes", "approve:yes").text("❌ No", "approve:no"),
              }).catch(() => null);

              if (!msg) return false;
              approvalMsgIds.push(msg.message_id);

              const approved = await new Promise<boolean>((resolve) => {
                const timer = setTimeout(() => {
                  if (this.approvalResolvers.get(chatId)?.msgId === msg.message_id) {
                    this.approvalResolvers.delete(chatId);
                  }
                  this.bot!.api.editMessageText(
                    chatId, msg.message_id,
                    baseMsg + DECISION.no + "\n\n<i>(timed out)</i>",
                    { parse_mode: "HTML" },
                  ).catch(() => { });
                  resolve(false);
                }, APPROVAL_TIMEOUT);

                this.approvalResolvers.set(chatId, {
                  resolve: (appr) => {
                    clearTimeout(timer);
                    resolve(appr);
                  },
                  baseMsg,
                  msgId: msg.message_id,
                });
              });

              // 3. Delete permission request message on decision
              this.approvalResolvers.delete(chatId);
              await this.bot!.api.deleteMessage(chatId, msg.message_id).catch(() => { });
              const idx = approvalMsgIds.indexOf(msg.message_id);
              if (idx !== -1) approvalMsgIds.splice(idx, 1);

              if (approved) {
                intermediateLines = ["Thinking"];
                currentToolStep = "";
                updateDraft();
              }

              return approved;
            },

            // ── onQuestion: send question, await user text reply ──────────
            onQuestion: async (question) => {
              const html = md2html(question);
              for (const chunk of splitMsg(html)) {
                await this.bot!.api.sendMessage(chatId, chunk, { parse_mode: "HTML" }).catch(() => { });
              }

              return new Promise<string>((resolve) => {
                const timer = setTimeout(() => {
                  if (this.questionResolvers.has(chatId)) {
                    this.questionResolvers.delete(chatId);
                    resolve("(no response — timed out)");
                  }
                }, QUESTION_TIMEOUT);

                this.questionResolvers.set(chatId, (answer) => {
                  clearTimeout(timer);
                  resolve(answer);
                });
              });
            },

            // ── onToolStatus: mark completion or failure ───────────────────
            onToolStatus: ({ toolName, status, error }) => {
              clearInitialThinking();
              const label = getToolLabel(toolName);
              if (status === "completed") {
                intermediateLines.push(`${label} - Done`);
              } else if (status === "failed") {
                intermediateLines.push(`${label} - Failed`);
              }
              currentToolStep = "";
              updateDraft();
            },
          },
        }),

        // Edge 4.1: hard 5-minute timeout on the entire call
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("TIMEOUT")), TIMEOUT)
        ),
      ]);

      // ── Send final rich message ──────────────────────────────────────────
      const finalText = partsToText(result.content || "") || responseBuffer;
      const unsentFinalText = finalText.slice(finalizedTextLength);
      if (unsentFinalText.trim()) {
        await sendFinal(chatId, unsentFinalText);
      }

      session.addMessage("user", [{ type: "text", value: text }], { messageIds: userMsgId > 0 ? [userMsgId] : [] });
      session.addMessage("assistant", [{ type: "text", value: finalText }]);
      this.sessions.save(session);

      // Delete approval messages
      for (const aid of approvalMsgIds) {
        await this.bot!.api.deleteMessage(chatId, aid).catch(() => { });
      }

    } catch (err) {
      const isTimeout = String(err).includes("TIMEOUT");
      logger.telegram(`processMessage ${isTimeout ? "timed out" : "error"} for ${chatId}: ${err}`);

      // Clean up approval messages on error
      for (const mid of approvalMsgIds) {
        await this.bot!.api.deleteMessage(chatId, mid).catch(() => { });
      }

      const errMsg = isTimeout ? TEXTS.status.timeout : `❌ <b>Error:</b> <code>${String(err).slice(0, 200)}</code>`;
      await sendFinal(chatId, errMsg).catch(() => { });
    } finally {
      // Always release the active-call lock
      this.activeCalls.delete(chatId);
      // Clean up any dangling approval resolver
      this.approvalResolvers.delete(chatId);
    }

    // ── Edge 4.2: Process queued follow-up messages after the call completes ──
    const queue = this.followUpQueue.get(chatId);
    this.followUpQueue.delete(chatId);
    if (queue && queue.length > 0) {
      // Delete the "queued" status messages from chat
      for (const q of queue) {
        await this.bot!.api.deleteMessage(chatId, q.msgId).catch(() => { });
      }
      const combined = queue.map(q => q.text).join("\n---\n");
      const lastQ = queue[queue.length - 1];

      this.activeCalls.add(chatId);
      this.handleMessage({
        chatId,
        userId: lastQ.userId,
        text: `follow up from the user: ${combined}`,
        userMsgId: -1,
      }).catch(e => logger.error("TELEGRAM", `Follow-up handleMessage error: ${e}`));
    }
  }

  // ── stop / secrets ────────────────────────────────────────────────────────

  async stop(): Promise<void> {
    this.running = false;
    if (this.bot) { await this.bot.stop(); this.bot = null; }
  }

  private loadSecrets(): void {
    try {
      if (fs.existsSync(this.secretsFile)) {
        const data = JSON.parse(fs.readFileSync(this.secretsFile, "utf-8")) as Secrets;
        if (data.owner?.chatId) this.ownerId = data.owner.chatId;
      }
    } catch {
      logger.error("AUTH", "Failed to load secrets.json, starting fresh");
    }
  }

  private saveSecrets(secrets: Secrets): void {
    try {
      ensureDir(path.dirname(this.secretsFile));
      fs.writeFileSync(this.secretsFile, JSON.stringify(secrets, null, 2), "utf-8");
    } catch (e) {
      logger.error("AUTH", `Failed to save secrets.json: ${e}`);
    }
  }
}

export function createTelegramChannel(config: Config): TelegramChannel {
  return new TelegramChannel();
}