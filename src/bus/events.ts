export interface InboundMessage {
  channel: string;
  senderId: string;
  chatId: string;
  content: string;
  timestamp: number;
  messageId?: string;
  media: string[];
  metadata: Record<string, unknown>;
  history?: { role: string; content: string }[];
}

export interface OutboundMessage {
  channel: string;
  chatId: string;
  content: string | null;
  media: string[];
  metadata: Record<string, unknown>;
  buttons: string[][];
}

export function getSessionKey(msg: InboundMessage): string {
  return `${msg.channel}:${msg.chatId}`;
}