/**
 * MessageRow — Unified message renderer.
 *
 * Delegates rendering to sub-components based on content block type.
 * Handles: text (Markdown), thinking (ThinkingBlock), tool_use (ToolCallBlock),
 * tool_result, and images.
 *
 * Claude Code pattern: components/MessageRow.tsx is a single renderer
 * that delegates to sub-renderers per block type.
 */
import React from 'react';
import { Text, Box } from 'ink';
import type { Message } from '../types/message.js';
import { ThinkingBlock } from './ThinkingBlock.js';
import { ToolCallBlock } from './ToolCallBlock.js';
import { Markdown } from './Markdown.js';
import { CRAY_THEME } from '../branding/theme.js';
import { BLACK_CIRCLE } from '../constants/figures.js';

interface Props {
  message: Message;
  index: number;
  /** Whether thinking blocks should be expanded */
  thinkingExpanded?: boolean;
}

/** Render a single content block from an assistant message */
function renderAssistantBlock(
  block: any,
  blockIndex: number,
  thinkingExpanded: boolean,
  thinkingMeta?: { elapsed?: number; summary?: string },
): React.ReactNode {
  // Thinking block
  if (block.type === 'thinking') {
    const elapsed = thinkingMeta?.elapsed != null ? thinkingMeta.elapsed / 1000 : undefined;
    return (
      <ThinkingBlock
        key={`t-${blockIndex}`}
        thinking={block.thinking ?? ''}
        expanded={thinkingExpanded}
        elapsed={elapsed}
      />
    );
  }

  // Thinking summary (shown before the thinking block)
  if (thinkingMeta?.summary) {
    // Summary is rendered separately as a dim italic line
  }

  // Text block
  if (block.type === 'text') {
    const text = (block.text ?? '').trim();
    if (!text) return null;
    // Skip placeholder text
    if (text === 'Verification completed.' || text === 'Verification complete') return null;

    return (
      <Box key={`x-${blockIndex}`} flexDirection="row">
        <Box flexShrink={0} minWidth={2} marginRight={1}>
          <Text color={CRAY_THEME.text}>{BLACK_CIRCLE}</Text>
        </Box>
        <Box flexShrink={1}>
          <Markdown>{text}</Markdown>
        </Box>
      </Box>
    );
  }

  // Tool use block
  if (block.type === 'tool_use') {
    const label = getToolDisplayLabel(block.name, block.input as Record<string, unknown>);
    return (
      <ToolCallBlock
        key={`tu-${blockIndex}`}
        toolName={block.name}
        input={block.input}
        status="done"
        label={label}
      />
    );
  }

  // Tool result block (from user messages after tool execution)
  if (block.type === 'tool_result') {
    const resultText = typeof block.content === 'string'
      ? block.content
      : block.content?.map((c: any) => c.text ?? '').join('') ?? '';
    const short = resultText.slice(0, 150).replace(/\n/g, ' ');
    return (
      <Box key={`tr-${blockIndex}`} marginLeft={4}>
        <Text dimColor>
          {short}{resultText.length > 150 ? '...' : ''}
        </Text>
      </Box>
    );
  }

  return null;
}

/** Get human-readable label for a tool call */
function getToolDisplayLabel(
  toolName: string,
  input: Record<string, unknown>,
): string {
  if (!input) return toolName;

  const t = toolName.toLowerCase();
  if (t === 'read' || t === 'file_read' || t === 'notebook_read') {
    return `Read ${String(input.file_path ?? input.notebook_path ?? 'file')}`;
  }
  if (t === 'write' || t === 'file_edit') {
    return `${toolName} ${String(input.file_path ?? 'file')}`;
  }
  if (t === 'bash' || t === 'shell') {
    const cmd = String(input.command ?? input.cmd ?? '');
    return `Bash: ${cmd.slice(0, 60)}${cmd.length > 60 ? '...' : ''}`;
  }
  if (t === 'glob') {
    return `Glob: ${String(input.pattern ?? '')}`;
  }
  if (t === 'grep') {
    return `Grep: ${String(input.pattern ?? '')}`;
  }
  if (t === 'web_fetch') {
    return `Fetch: ${String(input.url ?? '').slice(0, 60)}`;
  }
  if (t === 'web_search') {
    return `Search: ${String(input.query ?? '').slice(0, 60)}`;
  }
  if (t === 'agent' || t === 'task') {
    return `Agent: ${String(input.description ?? input.prompt ?? '').slice(0, 60)}`;
  }
  if (t === 'todo_write' || t === 'todos') {
    const todos = input.todos as any[];
    if (todos?.length) {
      const done = todos.filter(td => td.status === 'completed').length;
      return `Todos: ${done}/${todos.length} done`;
    }
  }
  if (t === 'edit') {
    return `Edit: ${String(input.file_path ?? 'file')}`;
  }
  return toolName;
}

/**
 * Main MessageRow component.
 * Renders user and assistant messages with all content blocks.
 */
export const MessageRow: React.FC<Props> = React.memo(({
  message,
  index,
  thinkingExpanded = false,
}) => {
  // User messages
  if (message.role === 'user') {
    // Skip tool_result user messages (rendered inline with tool calls)
    const isToolResult = Array.isArray(message.content) &&
      (message.content as any[]).some((c: any) => c.type === 'tool_result');
    if (isToolResult) return null;

    const text = typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? (message.content as any[])
            .filter((c: any) => c.type === 'text')
            .map((c: any) => c.text)
            .join('')
        : '';
    const hasImages = Array.isArray(message.content) &&
      (message.content as any[]).filter((c: any) => c.type === 'image').length > 0;

    if (!text && !hasImages) return null;

    return (
      <Box key={message.id || `u-${index}`} flexDirection="column" marginBottom={1}>
        <Box flexDirection="column">
          {text ? (
            <Text bold color={CRAY_THEME.primary} wrap="wrap">
              Cray&gt; {text.slice(0, 500)}
            </Text>
          ) : null}
          {hasImages ? (
            <Box marginTop={1}>
              <Text color={CRAY_THEME.success}>
                📷 {(message.content as any[]).filter((c: any) => c.type === 'image').length} image(s) attached
              </Text>
            </Box>
          ) : null}
        </Box>
      </Box>
    );
  }

  // System messages — render as dim informational text (command results, status, etc.)
  if (message.role === 'system') {
    const sysText = typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? (message.content as any[]).map((c: any) => (typeof c === 'string' ? c : c.text ?? '')).join('')
        : String(message.content ?? '');
    if (!sysText.trim()) return null;
    return (
      <Box key={message.id || `sys-${index}`} flexDirection="column" marginBottom={1}>
        <Box flexDirection="row">
          <Box flexShrink={0} minWidth={2} marginRight={1}>
            <Text color={CRAY_THEME.dimmed}>◆</Text>
          </Box>
          <Box flexShrink={1}>
            <Text color={CRAY_THEME.dimmed}>{sysText}</Text>
          </Box>
        </Box>
      </Box>
    );
  }

  // Assistant messages
  const blocks = Array.isArray(message.content)
    ? (message.content as any[])
    : [{ type: 'text' as const, text: String(message.content) }];

  // Extract thinking metadata
  const thinkingMeta = {
    elapsed: (message as any)._thinkingElapsed as number | undefined,
    summary: (message as any)._thinkingSummary as string | undefined,
  };

  return (
    <Box key={message.id || `a-${index}`} flexDirection="column" marginBottom={1}>
      {/* Thinking summary (Claude Code style: dim italic, shown before thinking block) */}
      {thinkingMeta.summary && (
        <Box flexDirection="row" marginBottom={1}>
          <Box flexShrink={0} minWidth={2} marginRight={1}>
            <Text color={CRAY_THEME.text}>{BLACK_CIRCLE}</Text>
          </Box>
          <Box flexShrink={1}>
            <Text dimColor italic>{thinkingMeta.summary}</Text>
          </Box>
        </Box>
      )}

      {/* Render each content block */}
      {blocks.map((block, bi) =>
        renderAssistantBlock(block, bi, thinkingExpanded, thinkingMeta),
      )}

      {/* Model + timestamp footer */}
      {message.model && message.timestamp && (
        <Box flexDirection="row" justifyContent="flex-end" marginTop={1}>
          <Text color={CRAY_THEME.dimmed}>
            {message.model.split('-').slice(1).join('-')} · {new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        </Box>
      )}
    </Box>
  );
});
