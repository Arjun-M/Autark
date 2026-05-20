import type { InboundMessage } from "../bus/events.js";
import type { MessageBus } from "../bus/queue.js";
import type { Config } from "../config/schema.js";

export interface Channel {
  name: string;
  start(bus: MessageBus, config: Config): Promise<void>;
  stop(): Promise<void>;
}

export abstract class BaseChannel implements Channel {
  abstract name: string;
  protected bus: MessageBus;
  protected config: Config;
  protected running = false;

  constructor(bus: MessageBus, config: Config) {
    this.bus = bus;
    this.config = config;
  }

  abstract start(bus: MessageBus, config: Config): Promise<void>;
  abstract stop(): Promise<void>;

  protected async publishMessage(params: {
    content: string;
    senderId: string;
    chatId: string;
  }): Promise<void> {
    const msg: InboundMessage = {
      channel: this.name,
      senderId: params.senderId,
      chatId: params.chatId,
      content: params.content,
      timestamp: Date.now(),
      media: [],
      metadata: {},
    };
    await this.bus.publishInbound(msg);
  }
}