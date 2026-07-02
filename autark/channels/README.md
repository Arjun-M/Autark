# Channels — How Messages Get In and Out

Channels are the front doors of Autark. They're how you talk to the agent and how the agent talks back. Think of them as adapters between the outside world (Telegram, browser, terminal) and Autark's internal message bus.

## The Big Picture

```
You (Telegram / Web UI / CLI)
  │
  │  message
  ▼
Channel (TelegramChannel / WebUIChannel / CLI)
  │
  │  publishInbound({ content, chatId, senderId, ... })
  ▼
MessageBus ──→ AgentLoop (picks up, processes)
  │                  │
  │                  │  LLM call → tool calls → results → LLM call → ...
  │                  │
  │                  │  publishOutbound()
  │                  ▼
  │            Your Channel's responseConsumer()
  │                  │
  │                  │  sendMessage() / ws.send() / console.log()
  ▼                  ▼
You (Telegram / Web UI / terminal)
```

Every channel follows the same pattern:
1. **Receive** a message from the user
2. **Wrap** it in a standard `InboundMessage` and publish to the bus
3. **Wait** — the agent loop picks it up, processes it (possibly over multiple rounds), and publishes responses back
4. **Deliver** — a consumer loop picks up outbound messages and sends them to the user

## The Contract

Every channel implements the `Channel` interface (`base.ts`):

```typescript
interface Channel {
  name: string;               // Unique id: "telegram", "webui", "cli"
  start(bus, config): void;   // Wire up listeners and start consuming
  stop(): void;               // Clean shutdown
}
```

The `BaseChannel` class provides a `publishMessage()` helper that creates an `InboundMessage` and pushes it to the bus. The bus handles everything else — queuing, ordering, approval flow, follow-ups.

## What Each Channel Does

### Telegram (`telegram/`)

The most full-featured channel. Uses the Grammy library to connect to the Telegram Bot API.

**Inbound flow:**
1. User sends a text message to the bot
2. The `message:text` handler fires
3. If the user isn't authenticated, it shows an OTP prompt (inline keyboard with "Continue" / "Maybe Later")
4. If authenticated, it checks for pending `ask_question` input first
5. If the agent is currently processing, the message is queued as a follow-up
6. If a dangerous tool approval is pending, the approval is cancelled and the message replaces it
7. Otherwise, it publishes to the bus and marks the chat as "pending" with a status message

**Outbound flow (the `responseConsumer` loop):**
1. Every 500ms, it checks all pending chats
2. Sends a "typing" indicator so the user knows something is happening
3. Checks for approval requests → sends an inline keyboard with "Yes" / "No"
4. Checks for outbound messages:
   - `intermediate: true` → sends as a separate message (tracked for deletion later)
   - `isQuestion: true` → sends the question text
   - `final: true` or plain → deletes all intermediate messages, sends the final response, saves to history, and checks the message queue for follow-ups
5. If a chat has been pending for more than 5 minutes, it times out

**Authentication:**
- First-time users get an inline keyboard prompt
- Clicking "Continue" generates a random 6-digit OTP logged to the server console
- The user types the OTP in chat to authenticate
- Once authenticated, the owner's chat ID is saved to `.autark/secrets.json`
- On restart, the saved owner is loaded and auth is skipped

### Web UI (`webui/`)

A browser-based chat interface using raw HTTP for static files and WebSockets for real-time communication.

**Inbound flow:**
1. The browser connects via WebSocket at `ws://host:port?sessionId=...`
2. Sends `{ type: "message", content: "..." }` over the socket
3. The handler publishes to the bus with `chatId = "webui:<sessionId>"`
4. Can also send `{ type: "approve", approved: true|false }` for tool approvals

**Outbound flow (the `startConsumer` loop):**
1. Every 200ms, it checks each connected client
2. If there's a pending approval request, it sends `{ type: "approval", toolName, args }`
3. If there's an outbound message, it sends `{ type: "reply", content, metadata }`
4. Final messages are pushed to client-side history; intermediates are displayed then replaced

**Frontend:**
Static files served from `webui/public/`. Entry point is `index.html`.

### CLI (`cli.ts`)

The command-line interface. Two modes:

- **Interactive** — a readline loop where you type messages and get responses. Supports `exit`, `help`, `clear`, `status` commands.
- **Single-shot** — `autark agent -m "message"` processes one message and prints the result.

The CLI doesn't use the bus — it calls `agent.processDirect()` which goes straight to `processMessage()` and returns the result directly. No approval flow either (dangerous tools execute immediately in CLI mode).

## Message Types

```typescript
// What the channel sends to the bus
interface InboundMessage {
  channel: string;                    // "telegram" | "webui" | "cli"
  senderId: string;                   // User/platform id
  chatId: string;                     // Uniquely identifies this conversation
  content: string;                    // The message text
  timestamp: number;                  // Unix ms
  media: string[];                    // Attachments (future use)
  metadata: Record<string, unknown>;  // Extra info
  history?: { role: string; content: string }[];  // Previous conversation context
}

// What the agent sends back via the bus
interface OutboundMessage {
  channel: string;                    // Route back to the right channel
  chatId: string;                     // Route back to the right conversation
  content: string | null;             // Response text
  media: string[];
  metadata: {
    intermediate?: boolean;           // Show then delete on final
    final?: boolean;                  // Last message, save to history
    isQuestion?: boolean;             // From ask_question tool
  };
  buttons: string[][];                // Inline buttons (future use)
}
```

## Adding a New Channel

1. Create a new folder under `channels/` (e.g. `discord/`)
2. Extend `BaseChannel` and implement `start()` and `stop()`
3. In `start()`, set up your listener and call `this.bus.publishInbound()` when messages arrive
4. Implement a consumer loop that calls `this.bus.consumeOutboundForChat()` and sends responses
5. Handle approval requests via `this.bus.consumeApprovalReq()` and `this.bus.respondApproval()`
6. Export the class from `channels/index.ts`
7. Instantiate it in `cli.ts` (in `runGateway()`)

That's it. The bus and agent loop don't care which channel is talking — they treat all channels the same.
