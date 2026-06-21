/**
 * Context Compaction Service for Cray Code.
 *
 * Mirrors Claude Code's compact/ directory.
 * When conversation grows too long, compact() summarizes old messages
 * and replaces them with a single compact block, keeping the last N
 * turns intact so the model can continue from where it left off.
 *
 * Strategies (mirrors Claude Code's compact/):
 *   autoCompact   — triggered automatically when estimated tokens > threshold
 *   snipCompact   — keeps only critical context, drops verbose tool outputs
 *   manualCompact — user runs /compact; most aggressive summarization
 */

import type { Message, ContentBlock, TokenUsage } from '../types/message.js';

// ─── Types ────────────────────────────────────────────────────────────

export interface CompactOptions {
  /** How many recent turns to keep intact (default 3) */
  keepLastTurns?: number;
  /** Maximum character count for tool outputs to keep (default 2000) */
  maxToolOutputChars?: number;
  /** Custom summary to prepend (from user or auto-generated) */
  summary?: string;
}

export interface CompactResult {
  messages: Message[];
  removedCount: number;
  keptCount: number;
  summaryText: string;
  estimatedTokensSaved: number;
}

// ─── Auto-Compact Trigger ───────────────────────────────────────────

/** Rough estimate: 1 token ≈ 4 characters for English text */
const CHARS_PER_TOKEN = 4;

export function shouldAutoCompact(
  messages: Message[],
  tokenThreshold = 40_000, // Default: compact at ~40K tokens
): boolean {
  const totalChars = messages.reduce((sum, m) => {
    if (m.role === 'user') return sum + (typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content).length);
    if (m.role === 'assistant') return sum + assistantContentChars(m.content);
    return sum;
  }, 0);
  return totalChars / CHARS_PER_TOKEN > tokenThreshold;
}

/** Get estimated token count */
export function estimateTokens(messages: Message[]): number {
  const totalChars = messages.reduce((sum, m) => {
    if (m.role === 'user') return sum + (typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content).length);
    if (m.role === 'assistant') return sum + assistantContentChars(m.content);
    return sum;
  }, 0);
  return Math.round(totalChars / CHARS_PER_TOKEN);
}

// ─── Main Compaction Logic ─────────────────────────────────────────

export function compact(
  messages: Message[],
  options: CompactOptions = {},
): CompactResult {
  const { keepLastTurns = 3, maxToolOutputChars = 2000, summary } = options;

  // Find turn boundaries (a turn = user message + assistant response + tool rounds)
  const turns = splitIntoTurns(messages);
  if (turns.length <= keepLastTurns) {
    return { messages, removedCount: 0, keptCount: messages.length, summaryText: '', estimatedTokensSaved: 0 };
  }

  // Old turns to compress
  const oldTurns = turns.slice(0, -keepLastTurns);
  const recentTurns = turns.slice(-keepLastTurns);

  // Build a detailed summary from old turns
  const summaryText = summary ?? buildSummaryFromTurns(oldTurns, maxToolOutputChars);

  // Build the compact result:
  //   [compact summary message] + [last N turns]
  const compactMessage: Message = {
    role: 'user',
    id: `compact-${Date.now()}`,
    timestamp: Date.now(),
    content: buildCompactBlock(summaryText, oldTurns.length, estimateTokens(oldTurns.flat())),
  };

  const compactedMessages: Message[] = [
    compactMessage,
    // Add a brief assistant acknowledgment
    {
      role: 'assistant',
      id: `compact-ack-${Date.now()}`,
      timestamp: Date.now(),
      model: 'system',
      stopReason: 'end_turn',
      usage: { inputTokens: 0, outputTokens: 0 },
      content: [{ type: 'text', text: 'Context compacted. Continuing with the remaining conversation.' }],
    },
    ...recentTurns.flat(),
  ];

  return {
    messages: compactedMessages,
    removedCount: oldTurns.flat().length,
    keptCount: recentTurns.flat().length,
    summaryText,
    estimatedTokensSaved: estimateTokens(oldTurns.flat()),
  };
}

// ─── Turn Splitting ─────────────────────────────────────────────────

function splitIntoTurns(messages: Message[]): Message[][] {
  const turns: Message[][] = [];
  let current: Message[] = [];

  for (const msg of messages) {
    const isUserMessage = msg.role === 'user' && !msg.id?.startsWith('compact-');
    if (isUserMessage && current.length > 0) {
      turns.push(current);
      current = [];
    }
    current.push(msg);
  }
  if (current.length > 0) turns.push(current);

  return turns;
}

// ─── Summary Builder ───────────────────────────────────────────────

function buildSummaryFromTurns(turns: Message[][], maxToolOutputChars: number): string {
  const lines: string[] = [
    '[CONVERSATION CONTEXT — PREVIOUSLY COMPACTED]',
    '',
    'The following is a summary of what happened before this point.',
    'Key context is preserved; verbose tool outputs have been trimmed.',
    '',
  ];

  for (const [ti, turn] of turns.entries()) {
    const userMsg = turn.find((m) => m.role === 'user');
    const assistantMsgs = turn.filter((m) => m.role === 'assistant');

    lines.push(`## Turn ${ti + 1}`);

    // User message
    if (userMsg) {
      const text = typeof userMsg.content === 'string'
        ? userMsg.content
        : (userMsg.content as ContentBlock[]).filter((c) => c.type === 'text').map((c) => c.text).join(' ');
      lines.push(`User: ${text.slice(0, 300)}`);
    }

    // Assistant actions: compact tool calls and important text
    for (const msg of assistantMsgs) {
      const blocks = Array.isArray(msg.content) ? msg.content as ContentBlock[] : [];
      for (const block of blocks) {
        if (block.type === 'tool_use') {
          const name = (block as any).name ?? 'tool';
          const input = JSON.stringify((block as any).input ?? {}).slice(0, 80);
          lines.push(`  Tool: ${name}(${input})`);
        } else if (block.type === 'tool_result') {
          const content = typeof (block as any).content === 'string'
            ? (block as any).content
            : JSON.stringify((block as any).content ?? '');
          const trimmed = content.length > maxToolOutputChars
            ? content.slice(0, maxToolOutputChars) + `... [${content.length - maxToolOutputChars} chars trimmed]`
            : content;
          lines.push(`  Result: ${trimmed.replace(/\n/g, ' ').slice(0, 300)}`);
        } else if (block.type === 'text') {
          const text = (block as any).text ?? '';
          lines.push(`Assistant: ${text.slice(0, 200)}`);
        }
      }
    }

    lines.push('');
  }

  return lines.join('\n');
}

function buildCompactBlock(summary: string, turnsCompacted: number, tokensSaved: number): string {
  return [
    '[CONTEXT COMPACTION]',
    '',
    `The conversation above has been compacted. ${turnsCompacted} earlier turns were summarized (saved ~${tokensSaved} tokens).`,
    '',
    'BELOW is a summary of what happened before. Use this context to continue helping the user.',
    'IMPORTANT: Do NOT re-execute tools or revisit decisions already made. Focus on the most recent turn.',
    '',
    summary,
    '',
    '─── End of compacted context ───',
  ].join('\n');
}

// ─── Helpers ───────────────────────────────────────────────────────

function assistantContentChars(content: Message['content']): number {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((sum, block) => {
    if (block.type === 'text') return sum + ((block as any).text?.length ?? 0);
    if (block.type === 'tool_use') return sum + 200; // rough estimate per tool call
    if (block.type === 'tool_result') {
      const c = (block as any).content;
      return sum + (typeof c === 'string' ? c.length : JSON.stringify(c ?? '').length);
    }
    if (block.type === 'thinking') return sum + ((block as any).thinking?.length ?? 0);
    return sum;
  }, 0);
}
