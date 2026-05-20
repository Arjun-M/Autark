import { Bot, Context, InlineKeyboard } from "grammy";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { BaseChannel } from "../base.js";
import type { MessageBus } from "../../bus/queue.js";
import type { OutboundMessage } from "../../bus/events.js";
import type { Config } from "../../config/schema.js";
import { logger } from "../../utils/logger.js";
import { getAutarkDir, ensureDir } from "../../utils/helpers.js";
import { VERSION } from "../../version.js";
import { md2html } from "./md2html.js";
import { TEXTS } from "./texts.js";

const TIMEOUT = 300000;
const MAX_TG = TEXTS.splitMaxChars;
const SEP = TEXTS.approval.suffix;
const DECISION = TEXTS.approval.decision;

interface Secrets {
  owner?: { chatId: string; userId: string; authenticatedAt: string };
}

interface HistoryEntry { role: string; content: string; messageIds?: number[] }

const OWNER_START_MESSAGES = TEXTS.startMessages;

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
interface ApprovalEntry {
  resolve: (approved: boolean) => void;
  baseMsg: string;
  msgId: number;
}
interface PendingEntry { statusMsgId: number; userId: string; text: string; startTime: number; approvalMsgIds: number[]; userMsgId: number; intermediateMsgIds: number[] }

export class TelegramChannel extends BaseChannel {
  name = "telegram";
  private bot: Bot | null = null;
  private historyFile: string = "";
  private history: Record<string, HistoryEntry[]> = {};
  private pendingApprovals = new Map<string, ApprovalEntry>();
  private pendingChats = new Map<string, PendingEntry>();
  private messageQueue = new Map<string, { text: string; userId: string; msgId: number }[]>();
  private secretsFile: string = "";
  private ownerId: string | null = null;
  private authPending = new Map<string, { msgId: number; otp: string }>();

  async start(bus: MessageBus, config: Config): Promise<void> {
    this.bus = bus;
    this.config = config;

    const tgConfig = config.channels?.telegram;
    if (!tgConfig?.enabled || !tgConfig.token) return;

    this.running = true;
    this.historyFile = path.join(getAutarkDir(), "history.json");
    this.secretsFile = path.join(getAutarkDir(), "secrets.json");
    ensureDir(getAutarkDir());
    this.loadHistory();
    this.loadSecrets();
    this.bot = new Bot(tgConfig.token);

    this.bot.command("start", async (ctx: Context) => {
      const chatId = String(ctx.chat?.id);
      if (chatId === this.ownerId) {
        const msg = OWNER_START_MESSAGES[Math.floor(Math.random() * OWNER_START_MESSAGES.length)]
          .replace(/\{name\}/g, ctx.from?.first_name || "there")
          .replace(/\{day\}/g, ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][new Date().getDay()])
          .replace(/\{time\}/g, new Date().toLocaleTimeString());
        await ctx.reply(msg, { parse_mode: "HTML" });
      } else {
        await ctx.reply(TEXTS.notOwner.start.replace(/\{VERSION\}/g, VERSION), { parse_mode: "HTML" });
      }
    });

    this.bot.command("help", async (ctx: Context) => {
      const chatId = String(ctx.chat?.id);
      if (chatId === this.ownerId) {
        await ctx.reply(TEXTS.owner.help, { parse_mode: "HTML" });
      } else {
        await ctx.reply(TEXTS.notOwner.help, { parse_mode: "HTML" });
      }
    });

    this.bot.command("clear", async (ctx: Context) => {
      const chatId = String(ctx.chat?.id);
      if (chatId !== this.ownerId) { await ctx.reply(TEXTS.notOwner.ownerOnly, { parse_mode: "HTML" }); return; }
      this.history[chatId] = [];
      this.saveHistory();
      await ctx.reply(TEXTS.owner.cleared, { parse_mode: "HTML" });
    });

    this.bot.command("usage", async (ctx: Context) => {
      const usageFile = path.join(getAutarkDir(), "usage.json");
      let entries: any[] = [];
      try { if (fs.existsSync(usageFile)) entries = JSON.parse(fs.readFileSync(usageFile, "utf-8")); } catch {}
      const tp = entries.reduce((s: number, e: any) => s + (e.promptTokens || 0), 0);
      const tc = entries.reduce((s: number, e: any) => s + (e.completionTokens || 0), 0);
      const tca = entries.reduce((s: number, e: any) => s + (e.cachedTokens || 0), 0);
      let model = entries.length > 0 ? entries[entries.length - 1].model : "none";
      const parts = model.split("/");
      if (parts.length > 2) model = parts.slice(-2).join("/");
      await ctx.reply(
        TEXTS.usage(entries.length, tp.toLocaleString(), tc.toLocaleString(), tca.toLocaleString(), (tp + tc).toLocaleString(), model),
        { parse_mode: "HTML" },
      );
    });

    this.bot.command("version", async (ctx: Context) => {
      await ctx.reply(TEXTS.version(VERSION), { parse_mode: "HTML" });
    });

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
          const border = "=".repeat(50);
          logger.info("AUTH", `\n${border}\n🔐 OTP FOR CHAT ${chatId}: ${otp}\n${border}`);
          this.authPending.set(chatId, { msgId: mid, otp });
          await ctx.api.editMessageText(chatId, mid, TEXTS.auth.awaitingOtp, { parse_mode: "HTML" }).catch(() => {});
        } else if (action === "later") {
          this.authPending.delete(chatId);
          await ctx.api.deleteMessage(chatId, mid).catch(() => {});
        }
        await ctx.answerCallbackQuery().catch(() => {});
        return;
      }

      if (!data.startsWith("approve:")) return;
      const approved = data === "approve:yes";
      const entry = this.pendingApprovals.get(chatId);
      if (entry && entry.msgId === mid) {
        this.pendingApprovals.delete(chatId);
        logger.telegram(`Approval: ${chatId} → ${approved ? "YES" : "NO"}`);
        entry.resolve(approved);
        await ctx.api.editMessageText(chatId, entry.msgId,
          entry.baseMsg + (approved ? DECISION.yes : DECISION.no),
          { parse_mode: "HTML" },
        ).catch(() => {});
      } else {
        logger.telegram(`Stale callback for ${chatId} msg=${mid} tracked=${entry?.msgId}`);
      }
      await ctx.answerCallbackQuery().catch(() => {});
    });

    this.bot.catch((err) => {
      logger.error("TELEGRAM", `Bot error: ${err.message}`);
    });

    this.bot.on("message:text", async (ctx: Context) => {
      const cm = ctx.message;
      if (!cm) return;
      const text = cm.text;
      if (!text || text.startsWith("/")) return;
      const chatId = String(ctx.chat?.id);
      const userId = String(ctx.from?.id);
      if (!chatId) return;

      // Authentication gate — only owner passes through
      if (this.ownerId === chatId) {
        // Owner — proceed to normal flow below
      } else {
        const pending = this.authPending.get(chatId);
        if (pending && pending.otp) {
          // Waiting for OTP
          if (text === pending.otp) {
            this.ownerId = chatId;
            this.saveSecrets({ owner: { chatId, userId, authenticatedAt: new Date().toISOString() } });
            this.authPending.delete(chatId);
            await this.bot!.api.editMessageText(chatId, pending.msgId, TEXTS.auth.success, { parse_mode: "HTML" }).catch(() => {});
            await ctx.reply(TEXTS.auth.welcome, { parse_mode: "HTML" });
          } else {
            const errMsg = await ctx.reply(TEXTS.auth.invalidOtp, { parse_mode: "HTML" });
            setTimeout(async () => { try { await this.bot!.api.deleteMessage(chatId, errMsg.message_id); } catch {} }, 5000);
          }
          return;
        }

        // No pending auth — show prompt
        const authMsg = await ctx.reply(TEXTS.auth.prompt, {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("✅ Continue", "auth:continue").text("⏳ Maybe Later", "auth:later"),
        }).catch(() => null);
        if (authMsg) this.authPending.set(chatId, { msgId: authMsg.message_id, otp: "" });
        return;
      }

      // Owner — check for pending input from ask_question
      if (this.bus.hasPendingInput(chatId)) {
        await this.bus.respondInput(chatId, text);
        return;
      }

      // If AI is processing, queue the message for follow-up
      if (this.pendingChats.has(chatId) && !this.pendingApprovals.has(chatId)) {
        if (!this.messageQueue.has(chatId)) this.messageQueue.set(chatId, []);
        const qMsg = await ctx.reply(TEXTS.status.queued, { parse_mode: "HTML" });
        this.messageQueue.get(chatId)!.push({ text, userId, msgId: qMsg.message_id });
        return;
      }

      // If approval is pending, cancel it and queue as follow-up
      if (this.pendingApprovals.has(chatId)) {
        const entry = this.pendingApprovals.get(chatId);
        if (entry) {
          this.pendingApprovals.delete(chatId);
          await this.bot!.api.editMessageText(chatId, entry.msgId,
            entry.baseMsg + TEXTS.approval.overridden,
            { parse_mode: "HTML" },
          ).catch(() => {});
        }
        await this.bus.setFollowUp(chatId, text);
        await this.bus.respondApproval(chatId, false);
        await this.bus.setAutoReject(chatId);
        if (!this.messageQueue.has(chatId)) this.messageQueue.set(chatId, []);
        const qMsg = await ctx.reply(TEXTS.status.queued, { parse_mode: "HTML" });
        this.messageQueue.get(chatId)!.push({ text, userId, msgId: qMsg.message_id });
        return;
      }

      // Normal flow — no pending processing or approval
      logger.telegram(`Msg from ${userId}: ${text.slice(0, 30)}`);
      if (!this.history[chatId]) this.history[chatId] = [];
      const statusMsg = await ctx.reply(TEXTS.status.thinking, { parse_mode: "HTML" });
      await this.bus.publishInbound({
        channel: "telegram", senderId: userId, chatId, content: text,
        timestamp: Date.now(), media: [], metadata: {},
        history: this.history[chatId].slice(-20).map(h => ({ role: h.role, content: h.content })),
      });
      this.pendingChats.set(chatId, {
        statusMsgId: statusMsg.message_id, userId, text, startTime: Date.now(),
        approvalMsgIds: [], userMsgId: cm.message_id, intermediateMsgIds: [],
      });
    });

    this.responseConsumer().catch(e => logger.error("TELEGRAM", `Consumer error: ${e}`));
    this.bot.start().catch(e => logger.error("TELEGRAM", `Bot error: ${e}`));
    logger.info("TELEGRAM", "Bot started");
  }

  private async responseConsumer(): Promise<void> {
    const typingSent = new Map<string, boolean>();

    while (this.running) {
      try {
        for (const [chatId, pending] of this.pendingChats) {
          if (!typingSent.has(chatId)) {
            typingSent.set(chatId, true);
            this.bot!.api.sendChatAction(chatId, "typing").catch(() => {});
          }

          if (Date.now() - pending.startTime > TIMEOUT) {
            typingSent.delete(chatId);
            this.pendingChats.delete(chatId);
            this.pendingApprovals.delete(chatId);
            this.messageQueue.delete(chatId);
            this.bus.clearAutoReject(chatId);
            this.bus.clearFollowUp(chatId);
            for (const aid of pending.approvalMsgIds) {
              await this.bot!.api.deleteMessage(chatId, aid).catch(() => {});
            }
            for (const mid of pending.intermediateMsgIds) {
              await this.bot!.api.deleteMessage(chatId, mid).catch(() => {});
            }
            await this.bot!.api.sendMessage(chatId, TEXTS.status.timeout, { parse_mode: "HTML" }).catch(() => {});
            continue;
          }

          const appReq = this.bus.consumeApprovalReq(chatId);
          if (appReq) {
            // Auto-reject if a follow-up message was queued
            if (this.bus.shouldAutoReject(chatId)) {
              this.bus.respondApproval(chatId, false);
              continue;
            }

            const tool = appReq.toolName;
            const reason = String(appReq.args.reason || "").slice(0, 300);

            let baseMsg: string;
            if (tool === "exec") {
              const cmd = String(appReq.args.command || "").slice(0, 500);
              baseMsg = TEXTS.approval.exec(cmd);
            } else if (tool === "create_files") {
              const files = (appReq.args.files || []) as { path?: string; reason?: string }[];
              const list = files.map(f => "• <code>" + (f.path || "").slice(0, 100) + "</code>" + (f.reason ? " — " + f.reason.slice(0, 80) : "")).join("\n");
              baseMsg = TEXTS.approval.createFiles(list, files.length);
            } else {
              const fp = String(appReq.args.path || "").slice(0, 200);
              baseMsg = TEXTS.approval.writeFile(fp);
            }
            if (reason) baseMsg += TEXTS.approval.reason(reason);

            const msg = await this.bot!.api.sendMessage(chatId, baseMsg + SEP, {
              parse_mode: "HTML",
              reply_markup: new InlineKeyboard().text("✅ Yes", "approve:yes").text("❌ No", "approve:no"),
            }).catch(() => null);
            if (!msg) continue;

            pending.approvalMsgIds.push(msg.message_id);

            this.pendingApprovals.set(chatId, {
              resolve: (approved: boolean) => this.bus.respondApproval(chatId, approved),
              baseMsg,
              msgId: msg.message_id,
            });
            continue;
          }

          // Consume all queued outbounds
          let finalOutbound: OutboundMessage | null = null;
          while (true) {
            const ob = await this.bus.consumeOutboundForChat(chatId);
            if (!ob) break;

            if (ob.metadata?.intermediate === true) {
              const parts = splitMsg(md2html(ob.content || ""));
              const sentIds: number[] = [];
              for (const part of parts) {
                const sent = await this.bot!.api.sendMessage(chatId, part, { parse_mode: "HTML" }).catch(() => null);
                if (sent) sentIds.push(sent.message_id);
              }
              pending.intermediateMsgIds.push(...sentIds);
              continue;
            }

            if (ob.metadata?.isQuestion === true) {
              // Send the question but don't finalize — keep pending state alive for input
              for (const part of splitMsg(md2html(ob.content || ""))) {
                await this.bot!.api.sendMessage(chatId, part, { parse_mode: "HTML" }).catch(() => {});
              }
              continue;
            }

            // Not intermediate, not question → final
            finalOutbound = ob;
            break;
          }

          if (finalOutbound) {
            const content = finalOutbound.content || "";
            typingSent.delete(chatId);
            this.pendingChats.delete(chatId);
            this.pendingApprovals.delete(chatId);
            this.bus.clearAutoReject(chatId);
            this.bus.clearFollowUp(chatId);
            this.bus.clearOutboundQueue(chatId);

            // Delete intermediate messages
            for (const mid of pending.intermediateMsgIds) {
              await this.bot!.api.deleteMessage(chatId, mid).catch(() => {});
            }

            // Send final message and track its IDs
            const sentIds: number[] = [];
            for (const part of splitMsg(md2html(content))) {
              const sent = await this.bot!.api.sendMessage(chatId, part, { parse_mode: "HTML" }).catch(() => null);
              if (sent) sentIds.push(sent.message_id);
            }

            // Save history with messageIds
            const userMsgIds = pending.userMsgId > 0 ? [pending.userMsgId] : [];
            this.history[chatId].push({ role: "user", content: pending.text, messageIds: userMsgIds });
            this.history[chatId].push({ role: "assistant", content, messageIds: sentIds });
            this.saveHistory();

            await this.bot!.api.deleteMessage(chatId, pending.statusMsgId).catch(() => {});
            for (const aid of pending.approvalMsgIds) {
              await this.bot!.api.deleteMessage(chatId, aid).catch(() => {});
            }

            // Inject queued messages as follow-ups
            const queue = this.messageQueue.get(chatId);
            this.messageQueue.delete(chatId);
            if (queue && queue.length > 0) {
              for (const q of queue) {
                await this.bot!.api.deleteMessage(chatId, q.msgId).catch(() => {});
              }
              const combined = queue.map(q => q.text).join("\n---\n");
              const lastQ = queue[queue.length - 1];
              await this.bus.publishInbound({
                channel: "telegram", senderId: lastQ.userId, chatId,
                content: `follow up from the user: ${combined}`,
                timestamp: Date.now(), media: [], metadata: {},
                history: this.history[chatId].slice(-20).map(h => ({ role: h.role, content: h.content })),
              });
              const newMsg = await this.bot!.api.sendMessage(chatId, TEXTS.status.followUp, { parse_mode: "HTML" }).catch(() => null);
              this.pendingChats.set(chatId, {
                statusMsgId: newMsg?.message_id ?? -1,
                userId: lastQ.userId,
                text: combined,
                startTime: Date.now(),
                approvalMsgIds: [],
                userMsgId: -1,
                intermediateMsgIds: [],
              });
            }
          }
        }
      } catch (e) {
        logger.error("TELEGRAM", `Consumer error: ${e}`);
      }
      await new Promise(r => setTimeout(r, 500));
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    this.saveHistory();
    if (this.bot) { await this.bot.stop(); this.bot = null; }
  }

  private loadHistory(): void {
    try {
      if (fs.existsSync(this.historyFile)) this.history = JSON.parse(fs.readFileSync(this.historyFile, "utf-8"));
    } catch { this.history = {}; }
  }

  private saveHistory(): void {
    try {
      ensureDir(path.dirname(this.historyFile));
      fs.writeFileSync(this.historyFile, JSON.stringify(this.history, null, 2), "utf-8");
    } catch {}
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

export function createTelegramChannel(bus: MessageBus, config: Config): TelegramChannel {
  return new TelegramChannel(bus, config);
}