/**
 * ToolCallBlock — Renders a tool call and its result in Claude Code style.
 *
 * Format (status indicator colors follow semantics):
 *   ● ToolName (arg1, arg2…)      [pending — dimmed grey]
 *   ⠋ ToolName (arg1, arg2…)      [running — purple spinner]
 *   ● ToolName (arg1, arg2…)      [done — green pass]
 *   ● ToolName (error summary)     [error — red fail]
 *   ● ToolName (cancelled)         [cancelled — yellow]
 *
 * For write/edit tools, when done, shows diff stats inline:
 *   ● Write  (file.py)  +120 lines
 *
 * Uses terminal symbols instead of emoji for broader terminal compatibility.
 * Tool name is bold, arguments are dimmed in parentheses.
 *
 * Referenced from Claude Code's AssistantToolUseMessage.tsx.
 */
import React from 'react';
import { Text, Box } from 'ink';
import { BLACK_CIRCLE } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';
import type { DiffResult } from '../utils/diff.js';
import { formatStats } from './DiffBlock.js';

// ─── Props ──────────────────────────────────────────────────────

interface Props {
  toolName: string;
  input: Record<string, unknown>;
  status: 'pending' | 'running' | 'done' | 'error' | 'cancelled';
  result?: string;
  /** Human-readable label for the tool call (one-liner summary) */
  label?: string;
  /** Optional diff result for write/edit tools (shown when done) */
  diff?: DiffResult;
}

// ─── Spinner frames ─────────────────────────────────────────────

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
let globalFrame = 0;

// ─── Component ─────────────────────────────────────────────────

export const ToolCallBlock: React.FC<Props> = React.memo(({ toolName, input, status, result, label, diff }) => {
  const displayLabel = label || getToolLabel(toolName, input);
  const spinnerIdx = globalFrame % SPINNER_FRAMES.length;

  // Determine diff stats text for write/edit tools
  const diffStatsText = diff && status === 'done' ? `  ${formatStats(diff)}` : null;

  return (
    <Box flexDirection="column" marginLeft={2} marginBottom={1}>
      <Box>
        {/* Status indicator */}
        {status === 'pending' && (
          <Box minWidth={2}><Text color={CRAY_THEME.dimmed}>{BLACK_CIRCLE}</Text></Box>
        )}
        {status === 'running' && (
          <Box minWidth={2}><Text color={CRAY_THEME.primary}>{SPINNER_FRAMES[spinnerIdx]}</Text></Box>
        )}
        {status === 'done' && (
          <Box minWidth={2}><Text color={CRAY_THEME.success}>{BLACK_CIRCLE}</Text></Box>
        )}
        {status === 'error' && (
          <Box minWidth={2}><Text color={CRAY_THEME.error}>{BLACK_CIRCLE}</Text></Box>
        )}
        {status === 'cancelled' && (
          <Box minWidth={2}><Text color={CRAY_THEME.warning}>{BLACK_CIRCLE}</Text></Box>
        )}

        {/* Tool name + label */}
        <Text
          bold
          color={
            status === 'error'
              ? CRAY_THEME.error
              : status === 'cancelled'
                ? CRAY_THEME.warning
                : CRAY_THEME.text
          }
        >
          {getToolFacingName(toolName)}
        </Text>
        <Text color={CRAY_THEME.dimmed}>  ({displayLabel})</Text>

        {/* Diff stats inline (for write/edit tools when done) */}
        {diffStatsText && (
          <Text color={CRAY_THEME.accent}>{diffStatsText}</Text>
        )}
      </Box>

      {/* Error result */}
      {result && status === 'error' && (
        <Box marginLeft={4}>
          <Text color={CRAY_THEME.error}>
            {result.slice(0, 200)}
          </Text>
        </Box>
      )}

      {/* TodoWrite result — show formatted list when complete */}
      {result && toolName === 'TodoWrite' && status === 'done' && (
        <Box marginLeft={4} flexDirection="column">
          {result.split('\n').map((line, i) => {
            const isCompleted = line.startsWith('[OK]');
            const isInProgress = line.startsWith('[>]');
            return (
              <Box key={i}>
                <Text
                  color={
                    isCompleted ? CRAY_THEME.success
                    : isInProgress ? CRAY_THEME.primary
                    : CRAY_THEME.dimmed
                  }
                >
                  {line}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
});

// ─── Tool Label Helper ──────────────────────────────────────────

function getToolLabel(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'read':
    case 'view':
    case 'cat': {
      const fp = String(input.file_path ?? '');
      const offset = input.offset;
      const limit = input.limit;
      let lineInfo = '';
      if (offset != null) {
        lineInfo = limit != null ? `  L${offset}-${Number(offset) + Number(limit)}` : `  L${offset}+`;
      }
      return (fp || 'file') + lineInfo;
    }
    case 'write':
    case 'create': {
      const fp = String(input.file_path ?? '');
      return fp || 'file';
    }
    case 'edit':
    case 'modify':
    case 'replace': {
      const fp = String(input.file_path ?? '');
      const old = String(input.old_string ?? '').replace(/\n/g, '↵').slice(0, 60);
      return `${fp || 'file'} — "${old}"`;
    }
    case 'bash':
    case 'shell':
    case 'exec': {
      let cmd = String(input.command ?? '').replace(/\n/g, '; ');
      cmd = cmd.replace(/^powershell\s+-Command\s+"/, '').replace(/"$/, '');
      cmd = cmd.replace(/^cmd\s+\/c\s+/, '');
      // Strip auto-injected cd prefix for cleanliness
      cmd = cmd.replace(/^cd\s+"[^"]*"\s*&&\s*/, '');
      cmd = cmd.replace(/^cd\s+'[^']*'\s*&&\s*/, '');
      return cmd.slice(0, 40) + (cmd.length > 40 ? '…' : '');
    }
    case 'glob':
    case 'ls':
    case 'find': {
      return String(input.pattern ?? '');
    }
    case 'grep':
    case 'search':
    case 'rg': {
      return `"${String(input.pattern ?? '').slice(0, 60)}"`;
    }
    case 'web_fetch':
    case 'fetch': {
      return String(input.url ?? '').slice(0, 60);
    }
    case 'web_search':
    case 'search_web': {
      return `"${String(input.query ?? '').slice(0, 50)}"`;
    }
    case 'agent':
    case 'task': {
      const desc = String(input.description ?? '');
      return desc.length > 50 ? desc.slice(0, 47) + '...' : desc;
    }
    case 'TodoWrite':
    case 'todo_write':
    case 'todos': {
      const c = (input.todos as any[])?.length ?? 0;
      return `${c} items`;
    }
    case 'ask_user':
    case 'ask': {
      const qs = (input.questions as any[])?.length ?? 0;
      return `${qs} questions`;
    }
    default:
      return JSON.stringify(input).slice(0, 60);
  }
}

// ─── User-Facing Tool Name ──────────────────────────────────────

function getToolFacingName(name: string): string {
  switch (name) {
    case 'read':
    case 'view':
    case 'cat':
      return 'Read';
    case 'write':
    case 'create':
      return 'Write';
    case 'edit':
    case 'modify':
    case 'replace':
      return 'Edit';
    case 'bash':
    case 'shell':
    case 'exec':
      return 'Bash';
    case 'glob':
    case 'ls':
    case 'find':
      return 'Glob';
    case 'grep':
    case 'search':
    case 'rg':
      return 'Grep';
    case 'web_fetch':
    case 'fetch':
      return 'Fetch';
    case 'web_search':
    case 'search_web':
      return 'Search';
    case 'agent':
    case 'task':
      return 'Agent';
    case 'TodoWrite':
    case 'todo_write':
      return 'TodoWrite';
    case 'ask_user':
    case 'ask':
      return 'Ask';
    case 'notebook_read':
      return 'NbRead';
    case 'notebook_edit':
      return 'NbEdit';
    default:
      return name;
  }
}

/**
 * Increment the global spinner frame counter.
 * Called by the REPL on each render tick to animate running tools.
 */
export function tickSpinner(): void {
  globalFrame++;
}
