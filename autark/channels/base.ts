/**
 * Minimal channel interface.
 *
 * Phase 4 note: BaseChannel no longer holds a MessageBus reference.
 * Channels communicate via AIAgent callbacks passed directly to start().
 */

export interface Channel {
  name: string;
  stop(): Promise<void>;
}

/**
 * @deprecated Extend this only if you need shared helpers.
 * New channels should implement Channel directly.
 */
export abstract class BaseChannel implements Channel {
  abstract name: string;
  protected running = false;

  abstract stop(): Promise<void>;
}