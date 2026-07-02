---
name: summarize
description: Advanced summarization skill for long conversations, documents, and code. Use when the user asks for a summary, TL;DR, recap, or key points.
---

# Advanced Summarization

## Overview

Summarize content with structure, precision, and actionable output. Handle everything from chat logs to research papers to code diffs.

## Modes

### 1. Concise (default)
1-3 sentences capturing the core message. Use for quick recaps.

### 2. Structured
Break the summary into sections:
- **Context** — What led to this point
- **Key Points** — Bullet list of important details
- **Decisions** — Any choices made or conclusions reached
- **Action Items** — Things that need to happen next (with owner if known)

### 3. Hierarchical
For very long content (100k+ tokens):
1. Chunk the content into logical sections
2. Summarize each section independently
3. Summarize the section summaries into a top-level overview
4. Return the top-level overview followed by section-level summaries

### 4. Code-Focused
When summarizing code changes or diffs:
- Summarize the *intent* of each change, not just the mechanics
- Group related changes into logical units
- Highlight API breaks, migration steps, or security implications
- Include file paths and line counts for significant changes

## Guidelines

- Preserve numbers, names, dates, and specific facts — don't vague them up
- Distinguish between what *actually happened* vs. what was *planned/discussed*
- Flag uncertainty explicitly: "The author seems to suggest X" vs "X is confirmed"
- For multi-turn conversations, note opinion shifts or new information that changed the direction
- Keep the output length proportional to the input — a 5-line config change doesn't need a page
