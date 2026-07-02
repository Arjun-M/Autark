#!/usr/bin/env node

/**
 * Autark CLI Entry Point
 *
 * Usage:
 *   npx tsx apps/cli/main.ts <command> [options]
 *   npm run dev -- <command> [options]
 *
 * Commands:
 *   start [msg]    Interactive agent (or single-shot with message)
 *   chat <msg>     Send one message and exit
 *   gateway        Web UI + Telegram gateway
 *   serve          OpenAI-compatible API server
 *   doctor         Diagnose environment
 *   build          Compile TypeScript + frontend
 *   onboard        Setup wizard
 *   help           Show help
 *   version        Show version
 */

import "./index.js";
