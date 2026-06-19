/**
 * ReplScreen — Interactive REPL for Cray Code (refactored).
 *
 * Orchestrator pattern: manages state + wiring, delegates rendering to:
 *  - Messages.tsx      → historical message list (Static zone)
 *  - StreamingTextPreview → live text during API response
 *  - StreamingToolUsePreview → live tool input during API response
 *  - StatusLine.tsx    → loading/cancelling status bar
 *  - InputArea          → inline input component
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { render, Text, Box, useInput, useApp, Static, useStdout } from 'ink';
import { existsSync, readFileSync, mkdirSync, writeFileSync, statSync, realpathSync } from 'fs';
import { join, basename, resolve, sep } from 'path';
import { homedir } from 'os';
import type { CrayCode } from '../cray.js';
import type { Message, ContentBlock } from '../types/message.js';
import type { QueryEvent } from '../types/events.js';
import type { PermissionMode } from '../types/permission.js';
import { isBtwInput, extractBtwQuestion, runSideQuestion } from '../utils/sideQuestion.js';
import type { CacheSafeParams } from '../utils/forkedAgent.js';
import type { DiffResult } from '../utils/diff.js';
import { generateDiff, writeDiff, getGitDiffMap } from '../utils/diff.js';
import { query, setPermissionResolver } from '../query.js';
import { getAppState } from '../state/AppState.js';
import { handleMessageFromStream, type SpinnerMode, type StreamingToolUse, type StreamingThinkingState, type ToolResultDisplay } from '../utils/handleMessageFromStream.js';
import { Messages } from '../components/Messages.js';
import { StreamingTextPreview } from '../components/StreamingTextPreview.js';
import { StreamingToolUsePreview } from '../components/StreamingToolUsePreview.js';
import { MessageRow } from '../components/MessageRow.js';
import { ThinkingBlock } from '../components/ThinkingBlock.js';
import { ToolCallBlock } from '../components/ToolCallBlock.js';
import { TaskSummary, type SummaryFile } from '../components/TaskSummary.js';
import { Markdown } from '../components/Markdown.js';
import StatusLine from '../components/StatusLine.js';
import { PermissionPrompt } from '../components/PermissionPrompt.js';
import { PluginManager } from '../components/PluginManager.js';
import { TrustDialog, isDirectoryTrusted, trustDirectory } from '../components/TrustDialog.js';
import { CRAY_VERSION, WELCOME_MESSAGE } from '../branding/logo.js';
import { BLACK_CIRCLE } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';
import { getAllCommands } from '../commands/registry.js';
import { recordMessages, getCurrentSessionId, flushSessionStorageSync, saveLastSessionSync } from '../services/sessionStorage.js';

// ─── Terminal width hook ────────────────────────────────────────────────

function useTerminalWidth(): number {
  const { stdout } = useStdout();
  const [width, setWidth] = useState(stdout?.columns || 80);
  useEffect(() => {
    const handler = () => setWidth(stdout?.columns || 80);
    stdout?.on('resize', handler);
    return () => { stdout?.off('resize', handler); };
  }, [stdout]);
  return width;
}

// ─── Attachment Types ────────────────────────────────────────────────────

const IMAGE_EXT_MAP: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
};

interface Attachment {
  path: string;
  mediaType: string;
  displayName: string;
  size: number;
}

function detectMediaType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXT_MAP[ext] ?? 'image/png';
}

function checkImagePath(text: string): string | null {
  let filePath = text.trim().replace(/^["']|["']$/g, '');
  if (!filePath) return null;
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (!ext || !IMAGE_EXT_MAP[ext]) return null;
  try {
    const resolved = resolve(filePath);
    const cwd = resolve(process.cwd());
    const real = realpathSync(resolved);
    const realCwd = realpathSync(cwd);
    if (!real.startsWith(realCwd + sep) && real !== realCwd) return null;
    if (existsSync(real) && statSync(real).isFile()) return filePath;
  } catch { /* not found */ }
  return null;
}

function readImageAsBase64(filePath: string): { data: string; mediaType: string } {
  const buffer = readFileSync(filePath);
  return { data: buffer.toString('base64'), mediaType: detectMediaType(filePath) };
}

// ─── History hook ────────────────────────────────────────────────────────

function useHistory() {
  const historyPath = join(homedir(), '.cray', 'history.json');
  let saved: string[] = [];
  if (existsSync(historyPath)) {
    try { saved = JSON.parse(readFileSync(historyPath, 'utf-8')); } catch { saved = []; }
  }
  const [history, setHistory] = useState<string[]>(saved);
  const [histIdx, setHistIdx] = useState(-1);
  const [draftBeforeNav, setDraftBeforeNav] = useState('');

  const push = useCallback((entry: string) => {
    if (!entry.trim()) return;
    setHistory((prev) => {
      const next = [entry, ...prev.filter(h => h !== entry)].slice(0, 200);
      try {
        mkdirSync(join(homedir(), '.cray'), { recursive: true });
        writeFileSync(historyPath, JSON.stringify(next, null, 2), 'utf-8');
      } catch { /* non-fatal */ }
      return next;
    });
  }, []);

  return { history, histIdx, draftBeforeNav, push, setHistIdx, setDraftBeforeNav };
}

// ─── Props ───────────────────────────────────────────────────────────────

interface ReplScreenProps { cray: CrayCode; initialPrompt?: string; }

// ─── Main Component ──────────────────────────────────────────────────────

const ReplScreen: React.FC<ReplScreenProps> = ({ cray, initialPrompt }) => {
  // ── Core state ────────────────────────────────────────────────────
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showWelcome, setShowWelcome] = useState(true);

  // ── Streaming state ────────────────────────────────────────────────
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const streamingTextRef = useRef<string | null>(null); // sync'd on render for verification handler
  // Keep ref in sync with streamingText state (refs aren't captured by closures)
  streamingTextRef.current = streamingText;
  const [streamingThinking, setStreamingThinking] = useState<StreamingThinkingState | null>(null);
  const [streamingToolUses, setStreamingToolUses] = useState<StreamingToolUse[]>([]);
  const [streamMode, setStreamMode] = useState<SpinnerMode>('idle');
  const [responseLength, setResponseLength] = useState(0);

  // ── Permission state ──────────────────────────────────────────────
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('default');
  const [askState, setAskState] = useState<{
    toolName: string; message: string;
    resolve: (answer: 'allow' | 'deny' | 'allowAll') => void;
  } | null>(null);
  const askStateRef = useRef(askState);
  const loadingRef = useRef(false);
  askStateRef.current = askState;

  // ── Ref-based state ───────────────────────────────────────────────
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const abortRef = useRef<AbortController | null>(null);
  const verifyingRef = useRef(false);
  const executionStartRef = useRef(0);
  const turnsRef = useRef(0);

  // ── Diff/tool tracking refs ───────────────────────────────────────
  const toolInputsRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const diffCacheRef = useRef<Map<string, DiffResult>>(new Map());
  const fileToolIdRef = useRef<Map<string, string>>(new Map());
  const touchedFilesRef = useRef<Map<string, { file: string; tool: string; detail: string }>>(new Map());

  // ── Query sequence counter ───────────────────────────────────────
  // Incremented on each sendMessage to provide unique keys for the Static
  // zone, preventing old tool output from leaking between queries.
  const querySeqRef = useRef(0);

  // ── Output accumulation (Static zone) ─────────────────────────────
  const toolOutputNodesRef = useRef<React.ReactNode[]>([]);
  const [toolOutputCount, setToolOutputCount] = useState(0);
  const [doneStats, setDoneStats] = useState<{ elapsed: number; tokens: number } | null>(null);
  const taskSummaryRef = useRef<{ files: SummaryFile[]; description: string; duration?: string; totalTurns?: number } | null>(null);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [diffsExpanded, setDiffsExpanded] = useState(false);
  const [renderTrigger, setRenderTrigger] = useState(0);

  // ── Side questions / plugins ───────────────────────────────────────
  const [sideQActive, setSideQActive] = useState(false);
  const [sideQResponse, setSideQResponse] = useState<string | null>(null);
  const [sideQError, setSideQError] = useState<string | null>(null);
  const [sideQQuestion, setSideQQuestion] = useState('');
  const [showPluginManager, setShowPluginManager] = useState(false);

  // ── Attachments ────────────────────────────────────────────────────
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  // ── Trust dialog ───────────────────────────────────────────────────
  const cwd = (cray as any).toolContext?.cwd ?? process.cwd();
  const [trustConfirmed, setTrustConfirmed] = useState(false);
  const [trustChecking, setTrustChecking] = useState(true);
  useEffect(() => {
    if (isDirectoryTrusted(cwd)) setTrustConfirmed(true);
    setTrustChecking(false);
  }, [cwd]);

  // ── History ────────────────────────────────────────────────────────
  const { history, histIdx, draftBeforeNav, push, setHistIdx, setDraftBeforeNav } = useHistory();
  const termWidth = useTerminalWidth();
  const contentWidth = termWidth - 2;
  const { exit } = useApp();

  // ── Callbacks ──────────────────────────────────────────────────────

  const attachFile = useCallback((filePath: string) => {
    try {
      if (!existsSync(filePath)) return;
      const st = statSync(filePath);
      if (!st.isFile()) return;
      setAttachments(prev =>
        prev.some(a => a.path === filePath) ? prev : [...prev, {
          path: filePath, mediaType: detectMediaType(filePath),
          displayName: basename(filePath), size: st.size,
        }],
      );
    } catch { /* skip invalid */ }
  }, []);

  const removeAttachment = useCallback((index: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== index));
  }, []);

  const dismissSideQuestion = useCallback(() => {
    setSideQResponse(null); setSideQError(null); setSideQQuestion('');
  }, []);

  const handleForceExit = useCallback(() => {
    // Graceful shutdown: flush, save, disconnect MCP, run hooks, then exit.
    // The synchronous save is a safety net in case shutdown() takes longer
    // than the user expects; the async path in cray.shutdown() will complete
    // the full cleanup.
    try {
      const sId = getCurrentSessionId();
      if (sId) {
        flushSessionStorageSync();
        saveLastSessionSync({ sessionId: sId, cwd, updatedAt: new Date().toISOString() });
      }
    } catch { /* best-effort */ }
    cray.shutdown().then(() => process.exit(0)).catch(() => process.exit(0));
  }, [cwd, cray]);

  // ─── OnQueryEvent: dispatch tool_start, tool_end, done, etc. ─────

  const onToolStart = useCallback((toolId: string, toolName: string, input: Record<string, unknown>) => {
    toolInputsRef.current.set(toolId, { ...input });
    const fileChangingTools = ['write', 'edit', 'create', 'modify', 'replace', 'overwrite'];
    if (fileChangingTools.includes(toolName)) {
      const fp = input?.file_path || input?.notebook_path;
      if (fp && typeof fp === 'string') {
        const short = fp.startsWith(cwd) ? fp.slice(cwd.length + 1) : fp;
        const fn = short.split(/[/\\]/).pop() || short;
        let detail = '';
        if (toolName === 'edit') {
          const oldSnippet = String(input?.old_string ?? '').slice(0, 40);
          const newSnippet = String(input?.new_string ?? '').slice(0, 40);
          if (!oldSnippet && newSnippet) {
            detail = `Edit → "${newSnippet}"`;
          } else if (oldSnippet && !newSnippet) {
            detail = `Edit "${oldSnippet}" → (removed)`;
          } else {
            detail = `Edit "${oldSnippet}" → "${newSnippet}"`;
          }
        } else if (toolName === 'write' || toolName === 'create' || toolName === 'overwrite') {
          detail = `Write ${String(input?.content ?? '').split('\n').length} lines`;
        }
        touchedFilesRef.current.set(fp, { file: short, tool: toolName, detail });
        fileToolIdRef.current.set(fp, toolId);
      }
    }
  }, [cwd]);

  const onToolResult = useCallback((tr: ToolResultDisplay) => {
    // Generate diff for write/edit tools
    let diffResult: DiffResult | undefined;
    const isEditTool = ['edit', 'modify', 'replace'].includes(tr.toolName);
    const isWriteTool = ['write', 'create', 'overwrite'].includes(tr.toolName);
    if (!tr.isError && (isEditTool || isWriteTool)) {
      const input = toolInputsRef.current.get(tr.toolId);
      if (input) {
        if (isEditTool && input.old_string !== undefined && input.new_string !== undefined) {
          diffResult = generateDiff(String(input.old_string), String(input.new_string));
        } else if (isWriteTool && input.content) {
          diffResult = writeDiff(String(input.content));
        }
        if (diffResult) diffCacheRef.current.set(tr.toolId, diffResult);
      }
    }

    // Build static output line
    const outLines: React.ReactNode[] = [];
    const toolInput = toolInputsRef.current.get(tr.toolId) as Record<string, unknown> | undefined;
    const label = getToolDisplayName(tr.toolName, toolInput ?? {});
    const toolNameCap = tr.toolName.charAt(0).toUpperCase() + tr.toolName.slice(1);
    const diffStats = diffResult ? `  +${diffResult.added} -${diffResult.removed}` : '';

    // Line count for Read tools — parse from title (preferred) or fall back to result
    const isReadTool = ['read', 'view', 'cat', 'file_read', 'notebook_read'].includes(tr.toolName);
    let lineCountInfo: string | null = null;
    if (!tr.isError && isReadTool) {
      if (tr.title) {
        // Parse title format: "Read: basename (lines X-Y of Z)"
        const match = tr.title.match(/^Read: .* \(lines (\d+)-(\d+) of (\d+)\)$/);
        if (match) {
          const start = parseInt(match[1], 10);
          const end = parseInt(match[2], 10);
          const total = parseInt(match[3], 10);
          const count = end - start + 1;
          lineCountInfo = start === 1 && end === total
            ? `${total} lines`
            : `${count} lines (of ${total} total)`;
        }
      }
      // Fallback: count newlines in result for tools that don't set title
      if (!lineCountInfo && tr.result && tr.result.length > 0) {
        const count = (tr.result.match(/\n/g) || []).length + 1;
        if (count > 1 || tr.result.length > 120) {
          lineCountInfo = `${count} lines`;
        }
      }
    }

    outLines.push(
      <Box key={`tl-${tr.toolId}`} marginLeft={2} marginBottom={1}>
        <Box minWidth={2}><Text color={tr.isError ? CRAY_THEME.error : CRAY_THEME.success}>{BLACK_CIRCLE}</Text></Box>
        <Text bold color={tr.isError ? CRAY_THEME.error : CRAY_THEME.text}>{toolNameCap}</Text>
        <Text color={CRAY_THEME.dimmed}>  ({label})</Text>
        {diffStats && <Text color={CRAY_THEME.accent}>{diffStats}</Text>}
        {lineCountInfo && <Text color={CRAY_THEME.accent}>{`  ${lineCountInfo}`}</Text>}
      </Box>,
    );

    // TodoWrite: show todo items
    if ((tr.toolName === 'TodoWrite' || tr.toolName === 'todo_write' || tr.toolName === 'todos') && !tr.isError && toolInput) {
      const todos = (toolInput as any).todos as Array<{ content?: string; name?: string; status?: string }> | undefined;
      if (todos?.length) {
        todos.forEach((t, i) => {
          const content = t.content || t.name || '';
          const icon = t.status === 'completed' ? '[OK]' : t.status === 'in_progress' ? '[>]' : '[ ]';
          outLines.push(
            <Box key={`td-${tr.toolId}-${i}`} marginLeft={6}>
              <Text color={t.status === 'completed' ? CRAY_THEME.success : t.status === 'in_progress' ? CRAY_THEME.primary : CRAY_THEME.dimmed}>{icon} {content}</Text>
            </Box>,
          );
        });
      }
    }

    if (outLines.length > 0) {
      toolOutputNodesRef.current = [...toolOutputNodesRef.current, ...outLines];
      setToolOutputCount(c => c + outLines.length);
    }
  }, []);

  // ── handleMessageFromStream callbacks ──────────────────────────────

  const onMessage = useCallback((msg: Message) => {
    setMessages(prev => [...prev, msg]);
  }, []);

  const onStreamingTextF = useCallback((f: (s: string | null) => string | null) => {
    setStreamingText(prev => {
      const next = f(prev);
      streamingTextRef.current = next;
      return next;
    });
  }, []);

  const onStreamingThinkingF = useCallback((f: (s: StreamingThinkingState | null) => StreamingThinkingState | null) => {
    setStreamingThinking(f);
  }, []);

  const onStreamingToolUsesF = useCallback((f: (t: StreamingToolUse[]) => StreamingToolUse[]) => {
    setStreamingToolUses(f);
  }, []);

  const onStreamModeF = useCallback((mode: SpinnerMode) => {
    setStreamMode(mode);
  }, []);

  const onUpdateLengthF = useCallback((added: number) => {
    setResponseLength(l => l + added);
  }, []);

  const handleCancel = useCallback(() => {
    if (!loadingRef.current || cancelling) return;
    setCancelling(true);
    askStateRef.current?.resolve('deny');
    setAskState(null);
    setDoneStats(null);
    abortRef.current?.abort();
  }, [cancelling]);

  // ── onQueryEvent: dispatch to handleMessageFromStream ──────────────

  const onQueryEvent = useCallback((event: QueryEvent) => {
    handleMessageFromStream(event, {
      onMessage,
      onToolResult,
      onStreamingText: onStreamingTextF,
      onStreamingThinking: onStreamingThinkingF,
      onStreamingToolUses: onStreamingToolUsesF,
      onStreamMode: onStreamModeF,
      onUpdateLength: onUpdateLengthF,
      onToolStart,
    });

    // Side-effects per event type.
    // NOTE: tool_start and tool_end are already dispatched by
    // handleMessageFromStream above — do NOT duplicate them here.
    switch (event.type) {
      case 'thinking_done':
        // Just capture metadata for final message rendering
        break;
      case 'turn_end':
        turnsRef.current = event.turn;
        break;
      case 'error':
        setError(event.message);
        break;
      case 'verification':
        if (event.phase === 'start') {
          // Finalize the current streaming text as a permanent assistant message
          // BEFORE the new verification turn starts. This prevents the abrupt
          // "text disappears" flicker when content_block_start clears streaming
          // state on the next API call.
          const finalText = streamingTextRef.current;
          if (finalText) {
            setMessages(prev => [...prev, {
              role: 'assistant' as const,
              id: `verify-final-${Date.now()}`,
              timestamp: Date.now(),
              content: [{ type: 'text' as const, text: finalText }],
              model: (cray as any).options?.model ?? 'unknown',
              stopReason: 'end_turn' as const,
              usage: { inputTokens: 0, outputTokens: 0 },
            }]);
          }
          // Clear streaming state cleanly so the new turn starts fresh
          setStreamingText(() => null);
          setStreamingThinking(() => null);
          setStreamingToolUses(() => []);
        }
        verifyingRef.current = event.phase === 'start';
        break;
      case 'done': {
        // Build task summary from tool-tracked changes
        const touched = touchedFilesRef.current;
        const diffCache = diffCacheRef.current;
        const files: SummaryFile[] = [];
        let totalAdded = 0, totalRemoved = 0;
        if (touched.size > 0) {
          for (const [fp, ft] of touched) {
            const toolId = fileToolIdRef.current.get(fp);
            const fileDiff = toolId ? diffCache.get(toolId) : undefined;
            if (fileDiff) { totalAdded += fileDiff.added; totalRemoved += fileDiff.removed; }
            files.push({ ...ft, diff: fileDiff });
          }
        }

        // Also capture changes from Bash / untracked tools via git diff.
        // Only files that already have a valid diff block git diffs from being picked up.
        {
          const trackedPathsWithDiff = new Set<string>();
          const trackedPathsNoDiff = new Set<string>();
          for (const f of files) {
            const p = f.file.replace(/\\/g, '/');
            if (f.diff) { trackedPathsWithDiff.add(p); }
            else { trackedPathsNoDiff.add(p); }
          }
          try {
            const gitDiffs = getGitDiffMap(cwd);
            for (const [gitPath, gitDiff] of gitDiffs) {
              const np = gitPath.replace(/\\/g, '/');
              // Skip only files that already have a valid diff from tool tracking
              if (trackedPathsWithDiff.has(np)) continue;
              // If this file was tracked by a tool but the diff was empty,
              // fill it in from git diff
              if (trackedPathsNoDiff.has(np)) {
                const idx = files.findIndex(f => f.file.replace(/\\/g, '/') === np);
                if (idx >= 0 && !files[idx].diff) {
                  files[idx].diff = gitDiff;
                  totalAdded += gitDiff.added;
                  totalRemoved += gitDiff.removed;
                }
                continue;
              }
              // Also check for path prefix mismatch (cwd subdir vs repo root):
              // tool-tracked uses cwd-relative, git diff uses repo-root-relative
              let matched = false;
              for (const f of files) {
                const tp = f.file.replace(/\\/g, '/');
                if (!trackedPathsWithDiff.has(tp) && (np.endsWith('/' + tp) || tp.endsWith('/' + np))) {
                  if (!f.diff) {
                    f.diff = gitDiff;
                    totalAdded += gitDiff.added;
                    totalRemoved += gitDiff.removed;
                  }
                  matched = true;
                  break;
                }
              }
              if (!matched) {
                files.push({ file: gitPath, tool: 'bash', diff: gitDiff, detail: 'Changed via shell' });
                totalAdded += gitDiff.added;
                totalRemoved += gitDiff.removed;
              }
            }
          } catch {
            // git not available — silently skip
          }
        }

        {
          // Always populate taskSummaryRef so every completed task shows a summary,
          // even when no files were changed (read-only analysis, research, etc.).
          let durationStr: string | undefined;
          const doneElapsed = event.elapsedMs ?? (Date.now() - (executionStartRef.current || Date.now()));
          const totalSec = Math.round(doneElapsed / 1000);
          durationStr = totalSec >= 60 ? `${Math.floor(totalSec / 60)}m ${totalSec % 60}s` : `${totalSec}s`;
          taskSummaryRef.current = {
            files,
            description: files.length > 0
              ? `${files.length} file${files.length > 1 ? 's' : ''} modified`
              : 'Analysis complete',
            duration: durationStr,
            totalTurns: event.totalTurns ?? undefined,
          };
        }
        touchedFilesRef.current = new Map();

        // Append final messages (assistant + user)
        const newMsgs = event.messages;
        const realMsgs = newMsgs.filter(m => {
          if (m.role === 'assistant') return true;
          if (m.role === 'user' && Array.isArray(m.content)) {
            return !(m.content as any[]).some((c: any) => c.type === 'tool_result');
          }
          return m.role === 'user';
        });
        setMessages(prev => {
          const ids = new Set(prev.map(m => m.id));
          return [...prev, ...realMsgs.filter(m => !ids.has(m.id))];
        });

        // Append final assistant text to tool output lines
        const lastAsst = (newMsgs as any[]).filter((m: any) => m.role === 'assistant').pop();
        if (lastAsst && Array.isArray(lastAsst.content)) {
          const textNodes: React.ReactNode[] = [];
          const blocks = lastAsst.content as any[];
          for (let i = 0; i < blocks.length; i++) {
            const b = blocks[i];
            if (b.type === 'text') {
              const text = (b.text || '').trim();
              if (!text || text === 'Verification completed.' || text === 'Verification complete') continue;
              textNodes.push(
                <Box key={`resp-${i}`} marginLeft={2} marginBottom={1} flexDirection="row">
                  <Box flexShrink={0} minWidth={2}><Text color={CRAY_THEME.text}>{BLACK_CIRCLE}</Text></Box>
                  <Box flexShrink={1}><Markdown>{text}</Markdown></Box>
                </Box>,
              );
            }
          }
          if (textNodes.length > 0) {
            toolOutputNodesRef.current = [...toolOutputNodesRef.current, ...textNodes];
            setToolOutputCount(c => c + textNodes.length);
          }
        }

        // Completed marker
        const doneEl = event.elapsedMs || (Date.now() - (executionStartRef.current || Date.now()));
        const totalSec2 = Math.round(doneEl / 1000);
        const elapsedStr = totalSec2 >= 60 ? `${Math.floor(totalSec2 / 60)}m ${totalSec2 % 60}s` : `${totalSec2}s`;
        toolOutputNodesRef.current = [...toolOutputNodesRef.current,
          <Box key={`completed-${Date.now()}`} marginLeft={4} marginBottom={1}>
            <Text color={CRAY_THEME.success}>◆ completed  ({elapsedStr})</Text>
          </Box>,
        ];
        setToolOutputCount(c => c + 1);

        // Persist
        if (newMsgs.length > 0) {
          const ctx = (cray as any).toolContext;
          if (ctx) {
            const existingIds = new Set(ctx.messages.map((m: Message) => m.id));
            ctx.messages.push(...newMsgs.filter((m: Message) => !existingIds.has(m.id)));
          }
          const sessionId = getCurrentSessionId();
          if (sessionId) recordMessages(cwd, sessionId, newMsgs);
        }

        setDoneStats({ elapsed: doneEl, tokens: 0 });
        break;
      }
      default:
        break;
    }
  }, [
    onMessage, onToolResult, onStreamingTextF, onStreamingThinkingF,
    onStreamingToolUsesF, onStreamModeF, onUpdateLengthF, onToolStart,
    cwd, cray,
  ]);

  // ── sendMessage ────────────────────────────────────────────────────
  const sendMessage = useCallback(async (userInput: string) => {
    if (loadingRef.current || (!userInput.trim() && attachments.length === 0)) return;
    if (userInput.trim()) push(userInput);
    setShowWelcome(false);
    loadingRef.current = true;
    executionStartRef.current = Date.now();
    setLoading(true); setCancelling(false); setError(null);
    setDoneStats(null); setStreamingText(null); setStreamingThinking(null);
    setStreamingToolUses([]); setResponseLength(0);
    verifyingRef.current = false;
    toolInputsRef.current = new Map();
    diffCacheRef.current = new Map();
    fileToolIdRef.current = new Map();

    // ── Clear accumulated output from previous query ────────────────
    // Fold the previous query's TaskSummary into a collapsed static row
    // with a separator and the new user input line.
    const userDisplayText = typeof userInput === 'string' ? userInput : '[complex message]';
    querySeqRef.current++;

    const newNodes: React.ReactNode[] = [];
    const prevSummary = taskSummaryRef.current;
    if (prevSummary) {
      const desc = prevSummary.description || 'Task Complete';
      const duration = prevSummary.duration ? `  (${prevSummary.duration})` : '';
      newNodes.push(
        <Box key={`prev-ts-${Date.now()}`} marginLeft={2} marginBottom={1}>
          <Box minWidth={2}><Text color={CRAY_THEME.success}>{BLACK_CIRCLE}</Text></Box>
          <Text dimColor italic wrap="wrap">{desc}{duration}</Text>
        </Box>,
      );
      newNodes.push(
        <Box key={`sep-${Date.now()}`} marginLeft={2} marginBottom={1}>
          <Text dimColor>{'─'.repeat(Math.max(4, contentWidth))}</Text>
        </Box>,
      );
    }
    newNodes.push(
      <Box key={`user-q-${Date.now()}`} marginLeft={2} marginBottom={1}>
        <Box minWidth={2}><Text color="#A29BFE">{BLACK_CIRCLE}</Text></Box>
        <Text bold color="#A29BFE" wrap="wrap">{userDisplayText}</Text>
      </Box>,
    );
    toolOutputNodesRef.current = newNodes;
    setToolOutputCount(newNodes.length);
    taskSummaryRef.current = null;
    touchedFilesRef.current = new Map();

    const currentAtts = [...attachments];
    setAttachments([]);

    let userContent: string | ContentBlock[] = userInput;
    if (currentAtts.length > 0) {
      const blocks: ContentBlock[] = [];
      if (userInput.trim()) blocks.push({ type: 'text', text: userInput });
      for (const att of currentAtts) {
        try {
          const img = readImageAsBase64(att.path);
          blocks.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } } as ContentBlock);
        } catch { blocks.push({ type: 'text', text: `\n[Image failed: ${att.displayName}]` }); }
      }
      userContent = blocks;
    }

    const userMsg: Message = { role: 'user', id: `u-${Date.now()}`, timestamp: Date.now(), content: userContent };
    setMessages(prev => [...prev, userMsg]);

    const sId = getCurrentSessionId();
    if (sId) recordMessages(cwd, sId, [userMsg]);

    const ctx = (cray as any).toolContext;
    if (!ctx) { setError('Context not initialized'); setLoading(false); return; }
    // Append the user message to ctx.messages so historyToConversation
    // can build the full user→assistant→tool_result chain for context.
    // (The done handler adds assistant/tool_result messages later.)
    ctx.messages.push(userMsg);
    ctx.permissionContext.mode = permissionMode;

    const ac = new AbortController();
    abortRef.current = ac;
    ctx.abortSignal = ac.signal;

    setPermissionResolver(async (toolName, message) => {
      return new Promise<'allow' | 'deny' | 'allowAll'>((resolve) => {
        setAskState({ toolName, message, resolve });
      });
    });

    try {
      for await (const event of query({
        prompt: userInput, context: ctx,
        userContent: currentAtts.length > 0 ? userContent : undefined,
        maxTurns: 200,
      })) {
        if (ac.signal.aborted) break;
        onQueryEvent(event);
      }
    } catch (err: any) {
      if (err.name === 'AbortError') setError('Operation cancelled.');
      else setError(err.message);
    } finally {
      loadingRef.current = false;
      setLoading(false); setCancelling(false);
      setStreamingText(null); setStreamingThinking(null);
      setStreamingToolUses([]);
      setStreamMode('idle');
      abortRef.current = null;
      setPermissionResolver(null as any);
      verifyingRef.current = false;
      setRenderTrigger(t => t + 1);
    }
  }, [cray, push, permissionMode, attachments, onQueryEvent, cwd]);

  // ── Side question submission ────────────────────────────────────────
  const submitSideQuestion = useCallback(async (question: string) => {
    if (!question.trim() || sideQActive) return;
    setSideQActive(true); setSideQResponse(null); setSideQError(null); setSideQQuestion(question);
    const ctx = (cray as any).toolContext as any;
    if (!ctx) { setSideQError('Context not initialized'); setSideQActive(false); return; }
    try {
      const result = await runSideQuestion({
        question,
        cacheSafeParams: {
          systemPrompt: ctx.systemPromptParts?.join('\n') ?? '',
          userContext: `Working directory: ${ctx.cwd}\nDate: ${new Date().toISOString().split('T')[0]}`,
          systemContext: `Platform: ${process.platform}`,
          toolUseContext: ctx,
          forkContextMessages: [...(ctx.messages ?? [])],
        },
      });
      setSideQResponse(result.response ?? '(No response)');
    } catch (err: any) {
      setSideQError(err.message || 'Side question failed');
    } finally { setSideQActive(false); }
  }, [cray, sideQActive]);

  // ── Enter handler ──────────────────────────────────────────────────
  const handleEnter = useCallback((val: string) => {
    setShowWelcome(false);
    if (sideQResponse || sideQError) dismissSideQuestion();
    if (isBtwInput(val)) {
      const question = extractBtwQuestion(val);
      if (question) { push(val); submitSideQuestion(question); }
      return;
    }
    if (val === '/plugin' || val === '/plugins' || val === '/marketplace') { setShowPluginManager(true); return; }
    if (val === '/compact' || val.startsWith('/compact ')) {
      const keepArg = val.split(/\s+/)[1];
      const result = cray.compact({ keepLastTurns: keepArg ? parseInt(keepArg, 10) || 3 : 3 });
      setMessages(result.messages);
      const msg = `Context compacted: ${result.removedCount} msgs → ${result.keptCount} kept (saved ~${result.estimatedTokensSaved} tokens).`;
      setMessages(p => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: msg }]);
      return;
    }
    if (val.startsWith('/upload ')) {
      const path = val.slice(8).trim();
      if (path) {
        const resolved = checkImagePath(path) || checkImagePath(join(cwd, path));
        if (resolved) { attachFile(resolved); return; }
        setMessages(p => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: `File not found or not an image: ${path}` }]);
      }
      return;
    }
    if (val.startsWith('/')) {
      if (val === '/exit' || val === '/quit' || val === '/q') { handleForceExit(); return; }
      cray.executeCommand(val).then(r => {
        if (r.action === 'clear') {
          // Replace messages with just the confirmation
          setMessages([{ role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: r.message }]);
          // Also clear all accumulated output state
          toolOutputNodesRef.current = [];
          setToolOutputCount(0);
          taskSummaryRef.current = null;
          setDoneStats(null);
          touchedFilesRef.current = new Map();
          diffCacheRef.current = new Map();
          fileToolIdRef.current = new Map();
          toolInputsRef.current = new Map();
        } else if (r.action === 'resume') {
          // Replace with loaded messages + confirmation
          const state = getAppState();
          const loadedMsgs = (state.messages || []).map((m: any) => ({
            ...m, role: m.role, id: m.id || `m-${Date.now()}`, timestamp: m.timestamp || Date.now(),
          }));
          setMessages([
            ...loadedMsgs,
            { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: r.message },
          ]);
        } else if (r.message) {
          setMessages(p => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: r.message }]);
        }
      }).catch((err: any) => {
        setMessages(p => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: `Command error: ${err.message}` }]);
      });
      return;
    }
    sendMessage(val);
  }, [cray, sendMessage, push, submitSideQuestion, dismissSideQuestion, sideQResponse, sideQError, attachFile, handleForceExit, cwd]);

  // ── Auto-send initial prompt ──────────────────────────────────────
  useEffect(() => {
    if (initialPrompt && !loading && messages.length === 0) {
      const t = setTimeout(() => sendMessage(initialPrompt), 100);
      return () => clearTimeout(t);
    }
  }, [initialPrompt]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Load resumed session messages on mount ────────────────────────
  // When the app starts with a resumed session (--resume or auto-continue),
  // cray.initialize() loads messages into appState before the REPL even
  // mounts.  Populate the local messages state from that loaded data so
  // the UI shows the conversation history immediately.
  useEffect(() => {
    if (!trustConfirmed || messages.length > 0) return;
    try {
      const stateMessages = getAppState().messages ?? [];
      if (stateMessages.length > 0) {
        // Normalize loaded messages for the React state
        const loaded = stateMessages.map((m: any) => ({
          ...m,
          role: m.role ?? m.type ?? 'user',
          id: m.id || `m-${m.timestamp || Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          timestamp: m.timestamp ?? Date.now(),
        }));
        setMessages(loaded);
        setShowWelcome(false);
      }
    } catch { /* appState may not be ready yet — harmless */ }
  }, [trustConfirmed]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Trust guard ────────────────────────────────────────────────────
  if (!trustConfirmed) {
    if (trustChecking) return <Box flexDirection="column" padding={1}><Text color="#6C5CE7">{WELCOME_MESSAGE}</Text><Box marginTop={1}><Text dimColor>  Initializing...</Text></Box></Box>;
    return <TrustDialog cwd={cwd} onAccept={() => { trustDirectory(cwd); setTrustConfirmed(true); }} onReject={() => { cray.shutdown().then(() => exit()); }} />;
  }

  // ── Render ────────────────────────────────────────────────────────
  return (
    <Box flexDirection="column" padding={1}>
      {/* ── STATIC ZONE: historical output (each item rendered ONCE) ── */}
      <Static items={['cray-logo-header', ...messages.map(m => m.id)]}>
        {(key: string) => {
          if (key === 'cray-logo-header') {
            return (
              <Box key="cray-logo-header" flexDirection="column" marginBottom={1}>
                <Text color="#6C5CE7">{WELCOME_MESSAGE}</Text>
                <Box><Text dimColor>{"─".repeat(Math.max(4, contentWidth))}</Text></Box>
              </Box>
            );
          }
          const msg = messages.find(m => m.id === key);
          if (!msg) return null;
          return <MessageRow key={key} message={msg} index={messages.indexOf(msg)} thinkingExpanded={thinkingExpanded} />;
        }}
      </Static>

      {/* Tool output lines — rendered via Static, each line rendered ONCE */}
      {toolOutputNodesRef.current.length > 0 && (
        <Static items={Array.from({ length: toolOutputCount }, (_, i) => `tq-${querySeqRef.current}-${i}`)}>
          {(key: string) => {
            const parts = key.split('-');
            const idx = parseInt(parts[parts.length - 1], 10);
            return toolOutputNodesRef.current[idx] ?? null;
          }}
        </Static>
      )}

      {/* ── DYNAMIC ZONE: streaming previews ──────────────────────── */}
      {streamingThinking && streamingThinking.thinking && (
        <ThinkingBlock thinking={streamingThinking.thinking} expanded={thinkingExpanded} elapsed={streamingThinking.elapsed > 0 ? streamingThinking.elapsed / 1000 : undefined} />
      )}
      {streamingText && <StreamingTextPreview text={streamingText} />}
      {streamingToolUses.map(t => (
        <StreamingToolUsePreview key={`stu-${t.index}`} toolName={t.name} partialInput={t.partialInput} />
      ))}

      {/* Error banner */}
      {error && <Box marginY={1}><Text color="#E17055" bold>Error: {error}</Text></Box>}

      {/* Side question */}
      {(sideQResponse || sideQError) && (
        <Box flexDirection="column" marginBottom={1} borderStyle="single" borderColor="#FDCB6E" paddingLeft={1} paddingRight={1}>
          <Box><Text bold color="#FDCB6E">/btw </Text><Text dimColor>{sideQQuestion}</Text></Box>
          {sideQError ? <Box><Text color="#E17055">Error: {sideQError}</Text></Box> : <Box><Text color="#00B894">{sideQResponse}</Text></Box>}
          <Box><Text dimColor>Esc to dismiss</Text></Box>
        </Box>
      )}
      {sideQActive && <Box marginBottom={1}><Text color="#FDCB6E">  /btw{sideQQuestion ? ` ${sideQQuestion}` : ''} — answering…</Text></Box>}

      {/* Plugin Manager */}
      {showPluginManager && <Box flexDirection="column" marginBottom={1}><PluginManager onDone={() => setShowPluginManager(false)} /></Box>}

      {/* Permission prompt */}
      {askState && <PermissionPrompt toolName={askState.toolName} message={askState.message} />}

      {/* Task summary after completion */}
      {taskSummaryRef.current && !loading && (
        <TaskSummary data={taskSummaryRef.current} showDiffs={diffsExpanded} terminalWidth={contentWidth} />
      )}

      {/* Status line */}
      <StatusLine loading={loading} verifying={verifyingRef.current} cancelling={cancelling} doneStats={doneStats} />

      {/* Input area (inline — same as before, extracted later) */}
      <InputArea
        loadingRef={loadingRef}
        askStateRef={askStateRef}
        setAskState={(v) => setAskState(v)}
        onEnter={handleEnter}
        onEscape={handleCancel}
        onCancel={handleCancel}
        onToggleTools={() => {}}
        onToggleThinking={() => { setThinkingExpanded(p => !p); setDiffsExpanded(p => !p); }}
        onSideQuestion={(val) => { push(val); submitSideQuestion(extractBtwQuestion(val) || ''); }}
        onForceExit={handleForceExit}
        history={history}
        histIdx={histIdx}
        draftBeforeNav={draftBeforeNav}
        setHistIdx={setHistIdx}
        setDraftBeforeNav={setDraftBeforeNav}
        attachments={attachments}
        onAttach={attachFile}
        onRemoveAttachment={removeAttachment}
      />
    </Box>
  );
};

// ─── Inline InputArea ────────────────────────────────────────────────────

interface InputAreaProps {
  loadingRef: React.MutableRefObject<boolean>;
  askStateRef: React.MutableRefObject<any>;
  onEnter: (val: string) => void;
  onEscape: () => void;
  onCancel: () => void;
  onSideQuestion: (val: string) => void;
  setAskState: (v: null) => void;
  onToggleTools: () => void;
  onToggleThinking: () => void;
  onForceExit: () => void;
  attachments: Attachment[];
  onAttach: (path: string) => void;
  onRemoveAttachment: (index: number) => void;
  history: string[];
  histIdx: number;
  draftBeforeNav: string;
  setHistIdx: (idx: number) => void;
  setDraftBeforeNav: (draft: string) => void;
}

const InputArea: React.FC<InputAreaProps> = ({
  loadingRef, askStateRef, onEnter, onEscape, onCancel, onSideQuestion, setAskState,
  onToggleTools, onToggleThinking, onForceExit, attachments, onAttach, onRemoveAttachment,
  history, histIdx, draftBeforeNav, setHistIdx, setDraftBeforeNav,
}) => {
  const cmds = useRef(getAllCommands());
  const inputWidth = useTerminalWidth() - 2;
  const stateRef = useRef({ val: '', cursor: 0 });
  const [, forceRender] = useState(0);
  const { val, cursor } = stateRef.current;

  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [selIdx, setSelIdx] = useState(-1);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      let items: string[];
      if (val === '/') items = cmds.current.filter(c => c.userInvocable).map(c => c.name);
      else if (val.startsWith('/') && !val.includes(' ')) {
        const partial = val.slice(1);
        items = cmds.current.filter(c => c.userInvocable && c.name.startsWith(partial)).map(c => c.name);
      } else items = [];
      setSuggestions(items);
      setSelIdx(items.length > 0 ? 0 : -1);
    }, 100);
    return () => clearTimeout(debounceRef.current);
  }, [val]);

  useInput((input, key) => {
    const curAsk = askStateRef.current;
    if (curAsk) {
      if (key.escape) { setAskState(null); curAsk.resolve('deny'); return; }
      const ch = input.toLowerCase();
      if (ch === 'y') { setAskState(null); curAsk.resolve('allow'); return; }
      if (ch === 'a') { setAskState(null); curAsk.resolve('allowAll'); return; }
      if (ch === 'n') { setAskState(null); curAsk.resolve('deny'); return; }
      return;
    }
    const loading = loadingRef.current;
    const s = stateRef.current;
    if (key.escape) {
      if (suggestions.length > 0) { s.val = ''; s.cursor = 0; forceRender(n => n + 1); return; }
      if (s.val) { s.val = ''; s.cursor = 0; forceRender(n => n + 1); return; }
      onEscape(); return;
    }
    if (input === '\x03') { onForceExit(); return; }
    if (key.upArrow && suggestions.length > 0) { setSelIdx(prev => (prev > 0 ? prev - 1 : suggestions.length - 1)); return; }
    if (key.downArrow && suggestions.length > 0) { setSelIdx(prev => (prev < suggestions.length - 1 ? prev + 1 : 0)); return; }
    if (key.upArrow && history.length > 0) {
      if (histIdx === -1) setDraftBeforeNav(s.val);
      const nextIdx = Math.min(histIdx + 1, history.length - 1);
      if (nextIdx >= 0 && nextIdx !== histIdx) { s.val = history[nextIdx] ?? ''; s.cursor = s.val.length; setHistIdx(nextIdx); forceRender(n => n + 1); }
      return;
    }
    if (key.downArrow && history.length > 0) {
      if (histIdx > 0) { const nextIdx = histIdx - 1; s.val = history[nextIdx] ?? ''; s.cursor = s.val.length; setHistIdx(nextIdx); }
      else { s.val = draftBeforeNav; s.cursor = s.val.length; setHistIdx(-1); }
      forceRender(n => n + 1); return;
    }
    if (key.tab && suggestions.length > 1) { setSelIdx(prev => (prev + 1) % suggestions.length); return; }
    if (loading) {
      if (key.return) {
        if (s.val.trim() && s.val.trim().startsWith('/')) {
          const cmd = s.val.trim(); s.val = ''; s.cursor = 0; forceRender(n => n + 1);
          if (isBtwInput(cmd)) { onSideQuestion(cmd); return; }
          onEnter(cmd); return;
        }
        return;
      }
      if (key.leftArrow) { s.cursor = Math.max(0, s.cursor - 1); forceRender(n => n + 1); return; }
      if (key.rightArrow) { s.cursor = Math.min(s.val.length, s.cursor + 1); forceRender(n => n + 1); return; }
      if (key.backspace || key.delete) {
        if (key.delete && s.cursor === 0) { if (s.cursor < s.val.length) { s.val = s.val.slice(0, s.cursor) + s.val.slice(s.cursor + 1); forceRender(n => n + 1); } }
        else if (s.cursor > 0) { s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor); s.cursor--; forceRender(n => n + 1); }
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        const candidate = s.val + input;
        if (candidate.startsWith('/')) { s.val = candidate; s.cursor = candidate.length; forceRender(n => n + 1); }
        return;
      }
      return;
    }
    if (key.return) {
      if (suggestions.length > 0 && selIdx >= 0) {
        const line = s.val.trim();
        const exactMatch = line.startsWith('/') && cmds.current.some(cmd => cmd.userInvocable && `/${cmd.name}` === line);
        if (!exactMatch) {
          const selected = suggestions[selIdx]; const cmd = cmds.current.find(c => c.name === selected);
          const hint = cmd?.argumentHint ? ` ${cmd.argumentHint}` : '';
          s.val = `/${selected}${hint ? ' ' : ''}`; s.cursor = s.val.length; forceRender(n => n + 1);
          return;
        }
      }
      const trimmed = s.val.trim();
      if (trimmed) { onEnter(trimmed); s.val = ''; s.cursor = 0; setHistIdx(-1); forceRender(n => n + 1); }
      return;
    }
    if (key.leftArrow) { s.cursor = Math.max(0, s.cursor - 1); forceRender(n => n + 1); return; }
    if (key.rightArrow) { s.cursor = Math.min(s.val.length, s.cursor + 1); forceRender(n => n + 1); return; }
    if ((key.ctrl && input === 'a')) { s.cursor = 0; forceRender(n => n + 1); return; }
    if ((key.ctrl && input === 'e')) { s.cursor = s.val.length; forceRender(n => n + 1); return; }
    if (key.backspace || key.delete) {
      if (key.delete && s.cursor === 0) {
        if (s.cursor < s.val.length) { s.val = s.val.slice(0, s.cursor) + s.val.slice(s.cursor + 1); forceRender(n => n + 1); }
      } else if (s.cursor > 0) {
        s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor); s.cursor--; forceRender(n => n + 1);
      } else if (s.val.length === 0 && attachments.length > 0) { onRemoveAttachment(attachments.length - 1); }
      return;
    }
    if (input === 'e' && !loading && s.val === '') { onToggleTools(); return; }
    if (input === 'o' && !loading && s.val === '') { onToggleThinking(); return; }
    if (input && !key.ctrl && !key.meta) {
      if (histIdx !== -1) setHistIdx(-1);
      s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor); s.cursor += input.length; forceRender(n => n + 1);
      const words = s.val.split(/[\s,;]+/); const lastWord = words[words.length - 1];
      if (lastWord && lastWord.length > 3) {
        const imgPath = checkImagePath(lastWord);
        if (imgPath && !attachments.some(a => a.path === imgPath)) {
          onAttach(imgPath);
          const lastIdx = s.val.lastIndexOf(lastWord);
          if (lastIdx >= 0) { s.val = s.val.slice(0, lastIdx) + s.val.slice(lastIdx + lastWord.length); s.cursor = Math.min(s.cursor, s.val.length); }
        }
      }
    }
  });

  return (
    <Box flexDirection="column">
      {suggestions.length > 0 && (
        <Box flexDirection="column" marginBottom={1} borderStyle="round" borderColor="#636E72" paddingLeft={1} paddingRight={1}>
          <Box marginBottom={1}><Text dimColor bold>Commands ({suggestions.length})</Text></Box>
          {suggestions.map((name, i) => {
            const cmd = cmds.current.find(c => c.name === name);
            const hint = cmd?.argumentHint ? ` ${cmd.argumentHint}` : '';
            const desc = cmd?.description ?? '';
            return (
              <Box key={name}><Text color={i === selIdx ? '#00B894' : '#A29BFE'} bold>{i === selIdx ? '> ' : '  '}/{name}{hint}</Text><Text dimColor>  — {desc}</Text></Box>
            );
          })}
        </Box>
      )}
      {attachments.length > 0 && (
        <Box flexDirection="column" marginBottom={1} borderStyle="round" borderColor="#FDCB6E" paddingLeft={1} paddingRight={1}>
          <Box marginBottom={1}><Text bold color="#FDCB6E">Attachments ({attachments.length})</Text></Box>
          {attachments.map((att, i) => (
            <Box key={i}><Text color="#00B894">  📎 {att.displayName}</Text><Text dimColor>  ({(att.size / 1024).toFixed(1)}KB)</Text><Text color="#E17055" bold>  [x]</Text><Text dimColor>  remove</Text></Box>
          ))}
        </Box>
      )}
      <Box><Text dimColor>{"─".repeat(Math.max(4, inputWidth))}</Text></Box>
      <Box>
        <Text color="#6C5CE7" bold>Cray&gt; </Text>
        {val.length === 0 && attachments.length === 0 ? (
          <Text color="#636E72" dimColor>Type a message… (Ctrl+E to exit)</Text>
        ) : (
          <><Text>{val.slice(0, cursor)}</Text><Text inverse>{val[cursor] || ' '}</Text><Text>{val.slice(cursor + 1)}</Text></>
        )}
      </Box>
      <Box><Text dimColor>{"─".repeat(Math.max(4, inputWidth))}</Text></Box>
    </Box>
  );
};

// ─── Tool display name helper ────────────────────────────────────────────

function getToolDisplayName(toolName: string, input: Record<string, unknown>): string {
  if (!input) return toolName;
  const t = toolName.toLowerCase();
  if (t === 'read' || t === 'file_read' || t === 'notebook_read') return `Read ${String(input.file_path ?? input.notebook_path ?? 'file')}`;
  if (t === 'write' || t === 'file_edit') return `${toolName} ${String(input.file_path ?? 'file')}`;
  if (t === 'bash' || t === 'shell') { const cmd = String(input.command ?? input.cmd ?? ''); return `Bash: ${cmd.slice(0, 60)}${cmd.length > 60 ? '...' : ''}`; }
  if (t === 'glob') return `Glob: ${String(input.pattern ?? '')}`;
  if (t === 'grep') return `Grep: ${String(input.pattern ?? '')}`;
  if (t === 'web_fetch') return `Fetch: ${String(input.url ?? '').slice(0, 60)}`;
  if (t === 'web_search') return `Search: ${String(input.query ?? '').slice(0, 60)}`;
  if (t === 'agent' || t === 'task') return `Agent: ${String(input.description ?? input.prompt ?? '').slice(0, 60)}`;
  if (t === 'todo_write' || t === 'todos') {
    const todos = input.todos as any[];
    if (todos?.length) { const done = todos.filter(td => td.status === 'completed').length; return `Todos: ${done}/${todos.length} done`; }
  }
  if (t === 'edit') return `Edit: ${String(input.file_path ?? 'file')}`;
  return toolName;
}

// ─── Mount / Unmount ─────────────────────────────────────────────────────

export function mountReplScreen(cray: CrayCode, initialPrompt?: string) {
  const { unmount } = render(React.createElement(ReplScreen, { cray, initialPrompt }));
  return { unmount };
}
