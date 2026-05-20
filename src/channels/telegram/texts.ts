export const TEXTS = {
  splitMaxChars: 4000,

  approval: {
    suffix: "\n\n<b>Would you like to continue?</b>",
    decision: { yes: "\n\n✅ <b>Approved to run</b>", no: "\n\n❌ <b>Rejected to run</b>" },
    overridden: "\n\n⏭ <b>Overridden — new message received</b>",
    exec: (cmd: string) => `⚠️ <b>Permission Required</b>\n\nAutark wants to execute a command.\n\n<b>Command</b>\n<pre><code class="language-bash">${cmd}</code></pre>`,
    createFiles: (files: string, count: number) => `⚠️ <b>Permission Required</b>\n\nAutark wants to create ${count} file(s).\n\n${files}`,
    writeFile: (fp: string) => `⚠️ <b>Permission Required</b>\n\nAutark wants to write a file.\n\n<b>File:</b> <code>${fp}</code>`,
    reason: (r: string) => `\n\n<b>Reason</b>\n${r}`,
  },

  auth: {
    prompt: "🔐 <b>Authentication Required</b>\n\nWould you like to authenticate as the owner of this Autark instance?",
    awaitingOtp: "🔑 <b>Authentication</b>\n\nAn OTP has been printed to the server logs. Please enter it here to continue.\n\n<i>Tip: If you are the server owner, check the terminal where Autark is running.</i>",
    success: "✅ <b>Authenticated!</b> You are now the owner of this Autark instance.",
    welcome: "Welcome aboard! Send a message to get started or use /start for info.",
    invalidOtp: "❌ Invalid OTP. Try again or click /start to restart.",
  },

  notOwner: {
    start: "🧠 <b>Autark</b> v{VERSION} — <i>Autonomous Unified Task Agent Runtime Kernel</i>\n\nThis bot is a private autonomous agent runtime. It can execute shell commands, read and write files, search the web, and analyse codebases on behalf of its owner.\n\nIf you believe you should have access, send a message to begin authentication.",
    help: "❓ <b>Autark</b> is an AI-powered task agent that operates inside a Linux workspace with tools for file management, code execution, web search, and more. This instance is limited to authorised users only.\n\n<b>Open Sourced:</b> https://github.com/Arjun-M/Autark",
    ownerOnly: "⛔ This command is only available to the owner.",
  },

  owner: {
    help: "❓ <b>Autark</b> Commands\n\n🚀 /start  — Bot information\n📊 /usage  — Token usage statistics\nℹ️ /version — Version info\n❓ /help   — This message\n🗑 /clear  — Reset conversation",
    cleared: "🗑 <b>Conversation cleared!</b>",
  },

  usage: (calls: number, input: string, output: string, cached: string, total: string, model: string) =>
    "📊 <b>Token Usage</b>\n\n" +
    `• 🗣 <b>Calls:</b> ${calls}\n` +
    `• 📥 <b>Input:</b> ${input} tokens\n` +
    `• 📤 <b>Output:</b> ${output} tokens\n` +
    `• 💾 <b>Cached:</b> ${cached} tokens\n` +
    `• 📦 <b>Total:</b> ${total} tokens\n` +
    `• 🤖 <b>Model:</b> ${model}`,

  version: (v: string) => `🧠 <b>Autark</b> v${v} — <i>Autonomous Unified Task Agent Runtime Kernel</i>`,

  status: {
    thinking: "⏳ <i>Thinking...</i>",
    queued: "⏳ <i>Message queued — will follow up after current task.</i>",
    followUp: "⏳ <i>Processing follow-up...</i>",
    timeout: "⏰ <b>Timeout.</b> Please try again.",
  },

  startMessages: [
    `Hey {name}! 👋 Ready when you are. It's {day} and everything's looking good on this end. What's cooking? 🍳`,
    `{name}! 🤖 All systems go. The tools are loaded, the queue is empty, and I'm itching to build something. Hit me with it! 🚀`,
    `Good to see you, {name}! ✨ It's {day} and I'm fully charged. Code, search, execute — name it and we're off. 🎯`,
    `Yo {name}! ⚡ Back at it on this fine {day}. The terminal is warm and I've got nothing but time. What are we breaking today? 😎`,
    `{name}! 🌟 You're live. {day}, {time} — and I'm synced across every channel. Let's make it count. 💪`,
    `Hey hey, {name}! 🎛️ All green, all tools hot. {day} special — tell me what you need and I'll spin it up. 🔧`,
    `{name}! 👑 Back in the driver's seat. {day} feels productive already. What's the first move? ♟️`,
    `Welcome, {name}! 🚦 Green light on every channel. {day} is looking good and I'm locked and loaded. Let's roll. 🛞`,
  ],
} as const;
