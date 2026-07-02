import type { Bot } from "grammy";
import { post } from "./http.js";
import { logger } from "../../autark/utils/logger.js";

interface DraftState {
  id: number;
  messageId?: number;
  isFallback?: boolean;
}

let bot: Bot | null = null;
let draft: DraftState | null = null;
let activeDraftPromise: Promise<void> | null = null;

export function setBot(b: Bot): void {
  bot = b;
  draft = null;
  activeDraftPromise = null;
}

export function resetDraft(): void {
  draft = null;
  activeDraftPromise = null;
}

function isEmpty(t: string): boolean {
  return !t || t.trim().length === 0;
}

export async function sendDraft(chatId: string | number, text: string): Promise<void> {
  if (!bot) return;
  if (isEmpty(text)) return;
  const api = bot.api as any;

  const promise = (async () => {
    if (!draft) {
      const draftId = Math.floor(Math.random() * 1000000) + 1;
      try {
        const response = await post(`https://api.telegram.org/bot${bot.token}/sendRichMessageDraft`, {
          chat_id: Number(chatId),
          draft_id: draftId,
          rich_message: { markdown: text || " " }
        });
        if (response.data && response.data.ok) {
          const result = response.data.result;
          draft = { id: draftId, messageId: result?.message_id, isFallback: false };
        } else {
          logger.error("RICH", "sendRichMessageDraft response:", response.data);
          throw new Error("Failed to send rich draft");
        }
      } catch (err) {
        console.error("sendDraft (rich draft) error:", err);
        try {
          const result = await api.sendMessage(Number(chatId), text || " ");
          draft = { id: -1, messageId: result.message_id, isFallback: true };
        } catch { /* */ }
      }
    } else {
      if (draft.isFallback) {
        try {
          await api.editMessageText(Number(chatId), draft.messageId, text || " ");
        } catch { /* */ }
      } else {
        try {
          const response = await post(`https://api.telegram.org/bot${bot.token}/sendRichMessageDraft`, {
            chat_id: Number(chatId),
            draft_id: draft.id,
            rich_message: { markdown: text || " " }
          });
          if (!response.data || !response.data.ok) {
            logger.error("RICH", "update rich draft response:", response.data);
            throw new Error("Failed to update rich draft");
          }
        } catch (err) {
          console.error("sendDraft (update rich draft) error:", err);
          draft.isFallback = true;
          try {
            await api.editMessageText(Number(chatId), draft.messageId, text || " ");
          } catch { /* */ }
        }
      }
    }
  })();

  activeDraftPromise = promise;
  await promise;
}

export async function sendFinal(chatId: string | number, text: string): Promise<void> {
  if (!bot) return;
  if (isEmpty(text)) { resetDraft(); return; }
  const api = bot.api as any;

  if (activeDraftPromise) {
    try {
      await activeDraftPromise;
    } catch { /* */ }
  }

  if (draft && draft.messageId) {
    if (draft.isFallback) {
      try {
        await api.editMessageText(Number(chatId), draft.messageId, text || " ");
      } catch {
        try { await api.sendMessage(Number(chatId), text || " "); } catch { /* */ }
      }
    } else {
      try {
        const response = await post(`https://api.telegram.org/bot${bot.token}/editMessageText`, {
          chat_id: Number(chatId),
          message_id: draft.messageId,
          rich_message: { markdown: text || " " }
        });
        if (!response.data || !response.data.ok) {
          logger.error("RICH", "editMessageText response:", response.data);
          throw new Error("Failed to edit final rich message");
        }
      } catch (err) {
        console.error("sendFinal (rich message edit) error:", err);
        try {
          await api.editMessageText(Number(chatId), draft.messageId, text || " ");
        } catch {
          try { await api.sendMessage(Number(chatId), text || " "); } catch { /* */ }
        }
      }
    }
  } else {
    try {
      const response = await post(`https://api.telegram.org/bot${bot.token}/sendRichMessage`, {
        chat_id: Number(chatId),
        rich_message: { markdown: text || " " }
      });
      if (!response.data || !response.data.ok) {
        logger.error("RICH", "sendRichMessage response:", response.data);
        throw new Error("Failed to send final rich message");
      }
    } catch (err) {
      console.error("sendFinal (rich message) error:", err);
      try { await api.sendMessage(Number(chatId), text || " "); } catch { /* */ }
    }
  }

  resetDraft();
}
