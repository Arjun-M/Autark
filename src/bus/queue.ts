import { logger } from "../utils/logger.js";
import type { InboundMessage, OutboundMessage } from "./events.js";

export class MessageBus {
  private inboundQueue: InboundMessage[] = [];
  private outboundQueues = new Map<string, OutboundMessage[]>();
  private approvalReqs = new Map<string, { toolName: string; args: Record<string, unknown> }>();
  private approvalResolvers = new Map<string, (val: boolean) => void>();
  private followUps = new Map<string, string>();
  private autoRejectUntil = new Map<string, number>();

  async publishInbound(msg: Omit<InboundMessage, "messageId">): Promise<string> {
    const msgId = `msg_${Date.now()}`;
    const fullMsg = { ...msg, messageId: msgId } as InboundMessage;
    this.inboundQueue.push(fullMsg);
    logger.agent(`Queued: ${msgId} content: ${msg.content.slice(0, 20)}`);
    return msgId;
  }

  async consumeInbound(): Promise<InboundMessage | null> {
    return this.inboundQueue.shift() || null;
  }

  async publishOutbound(outbound: OutboundMessage): Promise<void> {
    const chatId = outbound.chatId;
    if (!this.outboundQueues.has(chatId)) this.outboundQueues.set(chatId, []);
    this.outboundQueues.get(chatId)!.push(outbound);
    logger.agent(`Outbound queued for ${chatId}: ${String(outbound.content).slice(0, 20)}`);
  }

  async consumeOutboundForChat(chatId: string): Promise<OutboundMessage | null> {
    const queue = this.outboundQueues.get(chatId);
    if (queue && queue.length > 0) return queue.shift()!;
    return null;
  }

  clearOutboundQueue(chatId: string): void {
    this.outboundQueues.delete(chatId);
  }

  async requestApproval(chatId: string, toolName: string, args: Record<string, unknown>): Promise<boolean> {
    this.approvalReqs.set(chatId, { toolName, args });
    return new Promise(resolve => this.approvalResolvers.set(chatId, resolve));
  }

  consumeApprovalReq(chatId: string): { toolName: string; args: Record<string, unknown> } | null {
    const req = this.approvalReqs.get(chatId);
    if (req) this.approvalReqs.delete(chatId);
    return req || null;
  }

  respondApproval(chatId: string, approved: boolean): void {
    const resolve = this.approvalResolvers.get(chatId);
    if (resolve) {
      resolve(approved);
      this.approvalResolvers.delete(chatId);
    }
  }

  async setFollowUp(chatId: string, text: string): Promise<void> {
    this.followUps.set(chatId, text);
  }

  consumeFollowUp(chatId: string): string | null {
    const text = this.followUps.get(chatId);
    if (text) this.followUps.delete(chatId);
    return text || null;
  }

  clearFollowUp(chatId: string): void {
    this.followUps.delete(chatId);
  }

  private inputReqs = new Map<string, string>();
  private inputResolvers = new Map<string, (text: string) => void>();

  async requestInput(chatId: string, question: string): Promise<string> {
    this.inputReqs.set(chatId, question);
    return new Promise(resolve => this.inputResolvers.set(chatId, resolve));
  }

  consumeInputReq(chatId: string): string | null {
    const q = this.inputReqs.get(chatId);
    if (q) this.inputReqs.delete(chatId);
    return q || null;
  }

  respondInput(chatId: string, text: string): void {
    const resolve = this.inputResolvers.get(chatId);
    if (resolve) {
      resolve(text);
      this.inputResolvers.delete(chatId);
      this.inputReqs.delete(chatId);
    }
  }

  hasPendingInput(chatId: string): boolean {
    return this.inputResolvers.has(chatId);
  }

  setAutoReject(chatId: string, durationMs = 30000): void {
    this.autoRejectUntil.set(chatId, Date.now() + durationMs);
  }

  shouldAutoReject(chatId: string): boolean {
    const until = this.autoRejectUntil.get(chatId);
    if (!until) return false;
    if (Date.now() > until) { this.autoRejectUntil.delete(chatId); return false; }
    return true;
  }

  clearAutoReject(chatId: string): void {
    this.autoRejectUntil.delete(chatId);
  }

  get inboundSize(): number { return this.inboundQueue.length; }
}