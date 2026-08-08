/** Custom hook: track terminal width reactively (follows resize) */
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

/**
 * ReplScreen — React/Ink REPL for Cray Code.
 *
 * Features:
 *   - Streaming thinking display (collapsible "Thought for Xs" block)
 *   - Real-time tool call display with spinner
 *   - Up/Down arrow key history navigation
 *   - Clipboard paste support (text + image paths)
 *   - Escape to cancel, Ctrl+C to cancel or exit
 */
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { render, Text, Box, useInput, useApp, Static, useStdout } from 'ink';
import { existsSync, readFileSync, mkdirSync, writeFileSync, statSync, realpathSync } from 'fs';
import { join, basename, resolve, sep } from 'path';
import { homedir } from 'os';
import type { CrayCode } from '../cray.js';
import type { Message, ContentBlock } from '../types/message.js';
import { ThinkingBlock } from '../components/ThinkingBlock.js';
import { ToolCallBlock } from '../components/ToolCallBlock.js';
import { MessageTimestamp } from '../components/MessageTimestamp.js';
import StatusLine from '../components/StatusLine.js';
import ThinkingSpinner from '../components/ThinkingSpinner.js';
import { Markdown } from '../components/Markdown.js';
import { DiffBlock } from '../components/DiffBlock.js';
import { TaskSummary } from '../components/TaskSummary.js';
import type { SummaryFile } from '../components/TaskSummary.js';
import { PermissionPrompt } from '../components/PermissionPrompt.js';
import { CRAY_VERSION, WELCOME_MESSAGE } from '../branding/logo.js';
import { BLACK_CIRCLE, THEREFORE } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';
import { getAllCommands } from '../commands/registry.js';
import { modeSymbol, modeLabel, nextPermissionMode } from '../types/permission.js';
import type { PermissionMode } from '../types/permission.js';
import { isBtwInput, extractBtwQuestion, runSideQuestion } from '../utils/sideQuestion.js';
import type { CacheSafeParams } from '../utils/forkedAgent.js';
import type { TokenUsage } from '../types/message.js';
import { queryStream, type StreamCallbacks, setPermissionResolver } from '../queryStream.js';
import type { QueryEvent, DoneEvent } from '../types/events.js';
import { PluginManager } from '../components/PluginManager.js';
import { TrustDialog, isDirectoryTrusted, trustDirectory } from '../components/TrustDialog.js';
import { recordMessages, getCurrentSessionId, flushSessionStorageSync, saveLastSessionSync } from '../services/sessionStorage.js';
import { openFileDialog } from '../utils/fileDialog.js';
import { generateDiff, writeDiff } from '../utils/diff.js';
import type { DiffResult } from '../utils/diff.js';

interface ReplScreenProps { cray: CrayCode; initialPrompt?: string; onForceRefresh?: () => void; }

// ─── Attachment Types ────────────────────────────────────────────────────

interface Attachment {
  path: string;
  mediaType: string;
  displayName: string;
  size: number;
}

const IMAGE_EXT_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

function detectMediaType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXT_MAP[ext] ?? 'image/png';
}

/** Check if a file path points to an existing image file */
function checkImagePath(text: string): string | null {
  let filePath = text.trim().replace(/^["']|["']$/g, '');
  if (!filePath) return null;
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (!ext || !IMAGE_EXT_MAP[ext]) return null;
  try {
    // Resolve and validate against CWD to prevent path traversal
    const resolved = resolve(filePath);
    const cwd = resolve(process.cwd());
    const real = realpathSync(resolved);
    const realCwd = realpathSync(cwd);
    if (!real.startsWith(realCwd + sep) && real !== realCwd) return null;
    if (existsSync(real) && statSync(real).isFile()) return filePath;
  } catch { /* not found or symlink dead */ }
  return null;
}

/** Read an image file and return base64 data */
function readImageAsBase64(filePath: string): { data: string; mediaType: string } {
  const buffer = readFileSync(filePath);
  return {
    data: buffer.toString('base64'),
    mediaType: detectMediaType(filePath),
  };
}


// ─── Paste reference helpers (Claude Code style) ───────────────────
// Pasted content is stored in a side map; the input buffer holds a short
// placeholder like [Pasted text #1 +5 lines]. On submit, refs are expanded.

interface PastedContent {
  id: number;
  type: 'text';
  content: string;
}

function getPastedTextRefNumLines(text: string): number {
  return (text.match(/\r\n|\r|\n/g) || []).length;
}

function formatPastedTextRef(id: number, numLines: number): string {
  if (numLines === 0) return `[Pasted text #${id}]`;
  return `[Pasted text #${id} +${numLines} lines]`;
}

function parsePasteReferences(input: string): Array<{ id: number; match: string; index: number; numLines: number }> {
  const refPattern = /\[Pasted text #(\d+)(?:\s+\+(\d+)\s+lines)?\]/g;
  const matches = [...input.matchAll(refPattern)];
  return matches.map(m => ({
    id: parseInt(m[1]),
    match: m[0],
    index: m.index,
    numLines: m[2] ? parseInt(m[2]) : 0,
  })).filter(m => m.id > 0);
}

function expandPastedTextRefs(input: string, pastedContents: Record<number, PastedContent>): string {
  const refs = parsePasteReferences(input);
  let expanded = input;
  for (let i = refs.length - 1; i >= 0; i--) {
    const ref = refs[i];
    const content = pastedContents[ref.id];
    if (content?.type !== 'text') continue;
    expanded = expanded.slice(0, ref.index) + content.content + expanded.slice(ref.index + ref.match.length);
  }
  return expanded;
}

// ─── InputArea: isolated input component — keystrokes don't cascade to parent ──

interface InputAreaProps {
  loadingRef: React.MutableRefObject<boolean>;
  askStateRef: React.MutableRefObject<{ toolName: string; message: string; resolve: (answer: 'allow' | 'deny' | 'allowAll') => void } | null>;
  onEnter: (val: string) => void;
  onEscape: () => void;
  onCancel: () => void;
  onSideQuestion: (val: string) => void;
  setAskState: (v: null) => void;
  onToggleTools: () => void;
  onToggleThinking: () => void;
  onTogglePermission: () => void;
  onForceExit: () => void;
  /** Called when the suggestion box is closed (input no longer a slash partial) */
  onSuggestionsClosed?: () => void;
  /** Attached files pending send */
  attachments: Attachment[];
  /** Add an attachment */
  onAttach: (path: string) => void;
  /** Remove an attachment by index */
  onRemoveAttachment: (index: number) => void;
  /** Current permission mode for display */
  permissionMode: PermissionMode;
  /** History navigation */
  history: string[];
  histIdx: number;
  draftBeforeNav: string;
  setHistIdx: (idx: number) => void;
  setDraftBeforeNav: (draft: string) => void;
}

/** True when val starts with '/' and has exactly ONE slash — valid slash command input */
function isSingleSlash(val: string): boolean {
  return val.startsWith('/') && val.split('/').length - 1 === 1;
}

/** True when val looks like a partial slash command — the suggestion box is shown */
function isSlashPartial(val: string): boolean {
  return val.startsWith('/') && val.split('/').length - 1 <= 1 && !val.includes(' ');
}

const InputArea: React.FC<InputAreaProps> = React.memo(({ loadingRef, askStateRef, onEnter, onEscape, onCancel, onSideQuestion, setAskState, onToggleTools, onToggleThinking, onTogglePermission, onForceExit, onSuggestionsClosed, attachments, onAttach, onRemoveAttachment, permissionMode, history, histIdx, draftBeforeNav, setHistIdx, setDraftBeforeNav }) => {
  const cmds = useRef(getAllCommands());
  const inputWidth = useTerminalWidth() - 2; // Account for root padding

  // ─── Mutable ref for input state — ALWAYS reads latest, no stale closure ──
  const stateRef = useRef({ val: '', cursor: 0 });
  const [, forceRender] = useState(0);
  const { val, cursor } = stateRef.current;

  // ─── Paste folding (Claude Code style) ────────────────────────────
  // Two paths to detect pastes:
  //   1. Single-event paste: input contains \n → fold immediately
  //   2. Multi-event paste: rapid \r keystrokes → detected via timing,
  //      newlines inserted instead of submitting. When burst ends, folded.
  // Preceding typed text is preserved — the fold replaces only pasted text.
  const PASTE_BURST_MS = 70;
  const PASTE_FOLD_CHAR = 200;
  const lastKeyTimeRef = useRef(0);
  const [pastedContents, setPastedContents] = useState<Record<number, PastedContent>>({});
  const pastedContentsRef = useRef<Record<number, PastedContent>>({});
  const nextPasteIdRef = useRef(1);
  // During multi-event paste: accumulates raw content. insertStart marks where
  // the *paste* portion begins in s.val – reset on first \r of each burst.
  const pasteAccumRef = useRef<{ id: number; content: string; insertStart: number } | null>(null);
  const pasteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPasteTimer = () => {
    if (pasteTimerRef.current !== null) { clearTimeout(pasteTimerRef.current); pasteTimerRef.current = null; }
  };

  /** Fold accumulated paste content into a [Pasted text #N] ref.
   *  Only the pasted portion (from the first \r) is replaced — text typed
   *  before the paste that was fast enough to trigger burst timing is preserved. */
  const flushPasteAccum = useCallback(() => {
    cancelPasteTimer();
    const accum = pasteAccumRef.current;
    if (!accum || !accum.content) { pasteAccumRef.current = null; return; }
    const s = stateRef.current;
    const text = accum.content;
    const numLines = getPastedTextRefNumLines(text);
    if (numLines > 0 || text.length > PASTE_FOLD_CHAR) {
      const ref = formatPastedTextRef(accum.id, numLines);
      setPastedContents(prev => {
        const next: Record<number, PastedContent> = { ...prev, [accum.id]: { id: accum.id, type: 'text' as const, content: text } };
        pastedContentsRef.current = next;
        return next;
      });
      if (accum.insertStart >= 0 && accum.insertStart <= s.cursor) {
        s.val = s.val.slice(0, accum.insertStart) + ref + s.val.slice(s.cursor);
        s.cursor = accum.insertStart + ref.length;
      } else {
        s.val = s.val.slice(0, s.cursor) + ref + s.val.slice(s.cursor);
        s.cursor += ref.length;
      }
    }
    pasteAccumRef.current = null;
    forceRender(n => n + 1);
  }, []);

  const schedulePasteFlush = () => {
    cancelPasteTimer();
    pasteTimerRef.current = setTimeout(() => {
      pasteTimerRef.current = null;
      if (pasteAccumRef.current?.content) flushPasteAccum();
      else pasteAccumRef.current = null;
    }, 200);
  };

  /** Fold a string containing newlines – used for single-event pastes.
   *  Inserts up to the first \n as literal text, folds the rest into a ref. */
  const foldPastedString = useCallback((raw: string) => {
    const s = stateRef.current;
    const normalized = raw.replace(/\r\n|\r/g, '\n');
    const firstNL = normalized.indexOf('\n');
    if (firstNL === -1) {
      // No newline – insert as-is
      s.val = s.val.slice(0, s.cursor) + normalized + s.val.slice(s.cursor);
      s.cursor += normalized.length;
      forceRender(n => n + 1);
      return;
    }
    // Insert text before first newline as literal, fold the rest
    const before = normalized.slice(0, firstNL);
    const after = normalized.slice(firstNL);
    const numLines = getPastedTextRefNumLines(after);
    const id = nextPasteIdRef.current++;
    const ref = formatPastedTextRef(id, numLines);
    setPastedContents(prev => {
      const next: Record<number, PastedContent> = { ...prev, [id]: { id, type: 'text' as const, content: after } };
      pastedContentsRef.current = next;
      return next;
    });
    s.val = s.val.slice(0, s.cursor) + before + ref + s.val.slice(s.cursor);
    s.cursor += before.length + ref.length;
    forceRender(n => n + 1);
  }, []);




  // ─── Debounced suggestions: recompute 100ms after typing stops ──
  // Clear happens immediately (same commit) when val no longer matches the
  // /-command pattern; only filtering is debounced.  boxVisible is derived
  // from val on every render so the suggestion box disappears in the SAME
  // frame the slash is deleted — no intermediate frame lingers on screen.
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [selIdx, setSelIdx] = useState(-1);
  // The box is drawn only when this is true.  It turns false synchronously on
  // the same render that clears suggestions, so Ink writes the empty frame and
  // the eraseLines math stays in sync (no residual border/command ghosting).
  const boxVisible = isSlashPartial(val) && suggestions.length > 0;
  // Cap the visible list so the box never grows tall enough to overflow the
  // terminal (which can desync Ink's erase path and leave ghost lines when the
  // suggestions are cleared). Remaining items are summarized in one line.
  const MAX_SUGGESTIONS_VISIBLE = 10;
  const visibleSuggestions = boxVisible ? suggestions.slice(0, MAX_SUGGESTIONS_VISIBLE) : [];
  const hiddenCount = boxVisible ? suggestions.length - visibleSuggestions.length : 0;
  const clearSuggestions = useCallback(() => {
    if (suggestions.length > 0) {
      setSuggestions([]);
      setSelIdx(-1);
    }
  }, [suggestions.length]);
  // When the suggestion box closes (val stopped matching a slash partial), tell
  // the parent to force-refresh the terminal so any residue from Ink's erase
  // path is scrubbed. Fires only on the visible→hidden transition.
  const wasBoxVisibleRef = useRef(false);
  useLayoutEffect(() => {
    if (wasBoxVisibleRef.current && !boxVisible) {
      onSuggestionsClosed?.();
    }
    wasBoxVisibleRef.current = boxVisible;
  });
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    // Immediate clear when val no longer looks like a slash-command partial
    if (!isSlashPartial(val)) {
      clearSuggestions();
      return;
    }
    // Debounced recompute
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      let items: string[];
      if (val === '/') items = cmds.current.filter(c => c.userInvocable).map(c => c.name);
      else {
        const partial = val.slice(1);
        items = cmds.current.filter(c => c.userInvocable && c.name.startsWith(partial)).map(c => c.name);
      }
      setSuggestions(items);
      setSelIdx(items.length > 0 ? 0 : -1);
    }, 100);
    return () => clearTimeout(debounceRef.current);
  }, [val]);

  useInput((input, key) => {
    const curAsk = askStateRef.current;
    // ─── Permission prompt active — intercept Y/A/N/Esc ─────────────
    if (curAsk) {
      if (key.escape) { setAskState(null); curAsk.resolve('deny'); return; }
      const ch = input.toLowerCase();
      if (ch === 'y') { setAskState(null); curAsk.resolve('allow'); return; }
      if (ch === 'a') { setAskState(null); curAsk.resolve('allowAll'); return; }
      if (ch === 'n') { setAskState(null); curAsk.resolve('deny'); return; }
      return;
    }

    // ─── Paste burst detection ──
    const now = Date.now();
    const elapsed = now - lastKeyTimeRef.current;
    const isPasteBurst = elapsed > 0 && elapsed < PASTE_BURST_MS;
    lastKeyTimeRef.current = now;
    // Burst break: this keystroke arrives after a pause — flush previous burst
    if (!isPasteBurst && pasteAccumRef.current) {
      cancelPasteTimer();
      flushPasteAccum();
    }

    const loading = loadingRef.current;
    const s = stateRef.current; // always the latest

    // Escape — clear input or cancel
    if (key.escape) {
      if (pasteAccumRef.current) { cancelPasteTimer(); pasteAccumRef.current = null; }
      if (suggestions.length > 0) { clearSuggestions(); s.val = ''; s.cursor = 0; forceRender(n => n + 1); return; }
      if (s.val) { s.val = ''; s.cursor = 0; forceRender(n => n + 1); return; }
      onEscape();
      return;
    }

    // Ctrl+C — always force exit the process
    if (input === '\x03') {
      onForceExit();
      return;
    }

    // Up/Down arrows — suggestion navigation (when suggestions showing)
    if (key.upArrow && suggestions.length > 0) {
      setSelIdx(prev => (prev > 0 ? prev - 1 : suggestions.length - 1));
      return;
    }
    if (key.downArrow && suggestions.length > 0) {
      setSelIdx(prev => (prev < suggestions.length - 1 ? prev + 1 : 0));
      return;
    }

    // Up/Down arrows — history navigation (when no suggestions)
    if (key.upArrow && history.length > 0) {
      if (histIdx === -1) { setDraftBeforeNav(s.val); }
      const nextIdx = Math.min(histIdx + 1, history.length - 1);
      if (nextIdx >= 0 && nextIdx !== histIdx) {
        s.val = history[nextIdx] ?? '';
        s.cursor = s.val.length;
        setHistIdx(nextIdx);
        forceRender(n => n + 1);
      }
      return;
    }
    if (key.downArrow && history.length > 0) {
      if (histIdx > 0) {
        const nextIdx = histIdx - 1;
        s.val = history[nextIdx] ?? '';
        s.cursor = s.val.length;
        setHistIdx(nextIdx);
      } else {
        s.val = draftBeforeNav; s.cursor = s.val.length; setHistIdx(-1);
      }
      forceRender(n => n + 1);
      return;
    }

    // Tab → cycle suggestion
    if (key.tab && suggestions.length > 1) {
      setSelIdx(prev => (prev + 1) % suggestions.length);
      return;
    }

    // ─── Paste burst: accumulate text, don't submit on newlines ──
    // Only start a paste accumulator when we see a \r — fast typing before
    // the paste is kept as-is. insertStart marks where the paste portion begins.
    if (isPasteBurst) {
      cancelPasteTimer();
      // Single-event paste arriving during fast typing: fold immediately
      if (input && (input.includes('\n') || input.includes('\r')) && !key.return) {
        if (histIdx !== -1) setHistIdx(-1);
        foldPastedString(input);
        return;
      }
      if (key.return) {
        if (!pasteAccumRef.current) {
          const id = nextPasteIdRef.current++;
          pasteAccumRef.current = { id, content: '', insertStart: s.cursor };
        }
        pasteAccumRef.current.content += '\n';
        s.val = s.val.slice(0, s.cursor) + '\n' + s.val.slice(s.cursor);
        s.cursor += 1;
      } else if (input === '\n' || input === '\r') {
        // Bare LF/CR — skip, already handled by key.return above
      } else if (pasteAccumRef.current) {
        // Already inside a paste burst — accumulate or backspace
        if (key.backspace && pasteAccumRef.current.content.length > 0) {
          pasteAccumRef.current.content = pasteAccumRef.current.content.slice(0, -1);
          if (s.cursor > 0) { s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor); s.cursor--; }
        } else if (input && !key.ctrl && !key.meta) {
          pasteAccumRef.current.content += input;
          s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
          s.cursor += input.length;
        }
      } else {
        // Fast typing before paste: just insert normally
        if (input && !key.ctrl && !key.meta) {
          s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
          s.cursor += input.length;
        }
      }
      if (pasteAccumRef.current) schedulePasteFlush();
      forceRender(n => n + 1);
      return;
    }

    // ─── Not a paste burst ─────────────────────────────────────────

    // During loading: slash commands and /btw dispatched immediately.
    if (loading) {
      if (key.return) {
        if (s.val.trim() && isSingleSlash(s.val.trim())) {
          const cmd = s.val.trim();
          clearSuggestions();
          s.val = ''; s.cursor = 0; forceRender(n => n + 1);
          if (isBtwInput(cmd)) { onSideQuestion(cmd); return; }
          onEnter(cmd);
          return;
        }
        return;
      }
      if (key.leftArrow) { s.cursor = Math.max(0, s.cursor - 1); forceRender(n => n + 1); return; }
      if (key.rightArrow) { s.cursor = Math.min(s.val.length, s.cursor + 1); forceRender(n => n + 1); return; }
      if (key.backspace || key.delete) {
        if (key.delete && s.cursor === 0) {
          if (s.cursor < s.val.length) { s.val = s.val.slice(0, s.cursor) + s.val.slice(s.cursor + 1); forceRender(n => n + 1); }
        } else {
          if (s.cursor > 0) { s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor); s.cursor--; forceRender(n => n + 1); }
        }
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
        s.cursor += input.length;
        forceRender(n => n + 1);
      }
      return;
    }

    if (key.return) {
      if (suggestions.length > 0 && selIdx >= 0) {
        const line = s.val.trim();
        const exactMatch = isSingleSlash(line) && cmds.current.some(cmd => cmd.userInvocable && `/${cmd.name}` === line);
        if (!exactMatch) {
          const selected = suggestions[selIdx];
          const cmd = cmds.current.find(cmd => cmd.name === selected);
          const hint = cmd?.argumentHint ? ` ${cmd.argumentHint}` : '';
          s.val = `/${selected}${hint ? ' ' : ''}`;
          s.cursor = s.val.length;
          forceRender(n => n + 1);
          return;
        }
      }
      // ─── Submit: expand paste refs back to original content ──
      const trimmed = s.val.trim();
      if (trimmed) {
        if (pasteAccumRef.current) { cancelPasteTimer(); flushPasteAccum(); }
        const expanded = expandPastedTextRefs(s.val, pastedContentsRef.current);
        setPastedContents({}); pastedContentsRef.current = {};
        clearSuggestions();
        onEnter(expanded);
        s.val = ''; s.cursor = 0; setHistIdx(-1);
      }
      forceRender(n => n + 1);
      return;
    }

    // Left/Right arrows — cursor movement
    if (key.leftArrow) { s.cursor = Math.max(0, s.cursor - 1); forceRender(n => n + 1); return; }
    if (key.rightArrow) { s.cursor = Math.min(s.val.length, s.cursor + 1); forceRender(n => n + 1); return; }

    // Home (Ctrl+A) / End (Ctrl+E)
    if ((key.ctrl && input === 'a')) { s.cursor = 0; forceRender(n => n + 1); return; }
    if ((key.ctrl && input === 'e')) { s.cursor = s.val.length; forceRender(n => n + 1); return; }

    // Backspace / Delete — unified
    if (key.backspace || key.delete) {
      if (key.delete && s.cursor === 0) {
        if (s.cursor < s.val.length) { s.val = s.val.slice(0, s.cursor) + s.val.slice(s.cursor + 1); forceRender(n => n + 1); }
      } else if (s.cursor > 0) {
        s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor);
        s.cursor--;
        forceRender(n => n + 1);
      } else if (s.val.length === 0 && attachments.length > 0) {
        onRemoveAttachment(attachments.length - 1);
      }
      return;
    }

    // Toggle collapsed tool sections
    if (input === 'e' && !loading && s.val === '') { onToggleTools(); return; }
    if (input === 'o' && !loading && s.val === '') { onToggleThinking(); return; }
    if (input === '+' && !loading && s.val === '') { try { const p = openFileDialog('all'); if (p) onAttach(p); } catch {} return; }
    if ((input === 's' || input === 'S') && !loading && s.val === '') { onTogglePermission(); return; }

    // Single-event paste: input contains \n or \r — fold immediately
    if (input && (input.includes('\n') || input.includes('\r')) && !key.ctrl && !key.meta) {
      if (histIdx !== -1) setHistIdx(-1);
      foldPastedString(input);
      return;
    }

    // Normal text input (single char)
    if (input && !key.ctrl && !key.meta) {
      if (histIdx !== -1) setHistIdx(-1);
      s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
      s.cursor += input.length;
      forceRender(n => n + 1);
      const words = s.val.split(/[\s,;]+/);
      const lastWord = words[words.length - 1];
      if (lastWord && lastWord.length > 3) {
        const imgPath = checkImagePath(lastWord);
        if (imgPath && !attachments.some(a => a.path === imgPath)) { onAttach(imgPath); }
      }
    }
  });

  return (
    <Box flexDirection="column">
      {/* Suggestions — container always present so Ink tracks height → 0 cleanly.
          boxVisible is derived from val so the box disappears in the same frame
          the slash is deleted; Ink then clears exactly the lines it drew. */}
      <Box flexDirection="column">
        <Box
          flexDirection="column"
          borderStyle={boxVisible ? 'round' : undefined}
          borderColor={boxVisible ? '#636E72' : undefined}
          paddingLeft={boxVisible ? 1 : 0}
          paddingRight={boxVisible ? 1 : 0}
          marginBottom={boxVisible ? 1 : 0}
        >
          {boxVisible && (
            <>
              <Box marginBottom={1}><Text dimColor bold>Commands ({suggestions.length})</Text></Box>
              {visibleSuggestions.map((name: string, i: number) => {
                const cmd = cmds.current.find(c => c.name === name);
                const hint = cmd?.argumentHint ? ` ${cmd.argumentHint}` : '';
                const desc = cmd?.description ?? '';
                return (
                  <Box key={name}>
                    <Text color={i === selIdx ? '#00B894' : '#A29BFE'} bold>
                      {i === selIdx ? '> ' : '  '}/{name}{hint}
                    </Text>
                    <Text dimColor>  — {desc}</Text>
                  </Box>
                );
              })}
              {hiddenCount > 0 && (
                <Box marginTop={1}>
                  <Text dimColor italic>… {hiddenCount} more</Text>
                </Box>
              )}
            </>
          )}
        </Box>
      </Box>
      {/* ─── Attachment bar ─── */}
      {attachments.length > 0 && (
        <Box flexDirection="column" marginBottom={1}
          borderStyle="round" borderColor="#FDCB6E" paddingLeft={1} paddingRight={1}>
          <Box marginBottom={1}><Text bold color="#FDCB6E">Attachments ({attachments.length})</Text></Box>
          {attachments.map((att, i) => (
            <Box key={i}>
              <Text color="#00B894">  📎 {att.displayName}</Text>
              <Text dimColor>  ({(att.size / 1024).toFixed(1)}KB)</Text>
              <Text color="#E17055" bold>  [x]</Text>
              <Text dimColor>  remove</Text>
            </Box>
          ))}
        </Box>
      )}
      {/* ─── Input prompt separator ─── */}
      <Box width={inputWidth} overflowX="hidden"><Text dimColor>{'─'.repeat(Math.max(4, inputWidth))}</Text></Box>
      <Box>
        <Box flexGrow={1}>
          <Text color="#6C5CE7" bold>Cray&gt; </Text>
          {val.length === 0 && attachments.length === 0 ? (
            <Text color="#636E72" dimColor>Type a message… (Ctrl+E to exit)</Text>
          ) : (() => {
            const refs = parsePasteReferences(val);
            if (refs.length > 0) {
              // Walk val segment by segment. Text before/between/after refs is
              // dim; refs are gold bold. Cursor falls through one of the segments.
              const segments: { text: string; isRef: boolean; start: number }[] = [];
              let pos = 0;
              for (const ref of refs) {
                if (ref.index > pos) {
                  segments.push({ text: val.slice(pos, ref.index), isRef: false, start: pos });
                }
                segments.push({ text: ref.match, isRef: true, start: ref.index });
                pos = ref.index + ref.match.length;
              }
              if (pos < val.length) {
                segments.push({ text: val.slice(pos), isRef: false, start: pos });
              }
              const parts: React.ReactNode[] = [];
              for (const seg of segments) {
                if (cursor >= seg.start && cursor < seg.start + seg.text.length) {
                  const local = cursor - seg.start;
                  const refColor = seg.isRef ? '#FDCB6E' as const : undefined;
                  parts.push(
                    <Text key={`s-${seg.start}`} dimColor={!seg.isRef} color={refColor}>
                      {seg.text.slice(0, local)}
                    </Text>,
                    <Text key={`cur-${seg.start}`} inverse color={refColor}>{seg.text[local] || ' '}</Text>,
                    <Text key={`sa-${seg.start}`} dimColor={!seg.isRef} color={refColor}>{seg.text.slice(local + 1)}</Text>,
                  );
                } else {
                  parts.push(
                    <Text key={`seg-${seg.start}`} color={seg.isRef ? '#FDCB6E' : undefined} bold={seg.isRef} dimColor={!seg.isRef}>
                      {seg.text}
                    </Text>,
                  );
                }
              }
              if (cursor >= val.length) {
                parts.push(<Text key="end-cur" inverse> </Text>);
              }
              return <Text>{parts}</Text>;
            }
            return (
              <>
                <Text>{val.slice(0, cursor)}</Text>
                <Text inverse>{val[cursor] || ' '}</Text>
                <Text>{val.slice(cursor + 1)}</Text>
              </>
            );
          })()}
        </Box>
        <Text dimColor>  {modeSymbol(permissionMode)} {modeLabel(permissionMode)} [S]</Text>
      </Box>
      <Box width={inputWidth} overflowX="hidden"><Text dimColor>{'─'.repeat(Math.max(4, inputWidth))}</Text></Box>
      {/* [+] file attachment removed — doesn't work across all environments */}
    </Box>
  );
});



/** Persistent history across sessions — saved to ~/.cray/history.json */
function useHistory() {
  const historyPath = join(homedir(), '.cray', 'history.json');
  // Load existing
  let saved: string[] = [];
  if (existsSync(historyPath)) {
    try { saved = JSON.parse(readFileSync(historyPath, 'utf-8')); } catch { saved = []; }
  }
  const [history, setHistory] = useState<string[]>(saved);
  const [histIdx, setHistIdx] = useState(-1); // -1 = at bottom, typing fresh
  const [draftBeforeNav, setDraftBeforeNav] = useState('');

  const push = useCallback((entry: string) => {
    if (!entry.trim()) return;
    setHistory((prev) => {
      const next = [entry, ...prev.filter((h) => h !== entry)].slice(0, 200);
      // Persist
      try {
        mkdirSync(join(homedir(), '.cray'), { recursive: true, mode: 0o700 });
        writeFileSync(historyPath, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
      } catch { /* non-fatal */ }
      return next;
    });
  }, []);

  return { history, histIdx, draftBeforeNav, push, setHistIdx, setDraftBeforeNav };
}

const ReplScreen: React.FC<ReplScreenProps> = ({ cray, initialPrompt, onForceRefresh }) => {
  // Bumped whenever the terminal is force-refreshed (suggestion box closed).
  // Changing the <Static> key remounts it so Ink re-emits the full static
  // frame from the top after the screen was wiped.
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const handleForceRefresh = useCallback(() => {
    setRefreshEpoch(e => e + 1);
    onForceRefresh?.();
  }, [onForceRefresh]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState(0);
  const [showWelcome, setShowWelcome] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const verifyingRef = useRef(false);
  verifyingRef.current = verifying;

  // ─── Attachment state ─────────────────────────────────────────────
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  const attachFile = useCallback((filePath: string) => {
    try {
      if (!existsSync(filePath)) return;
      const st = statSync(filePath);
      if (!st.isFile()) return;
      setAttachments(prev => {
        if (prev.some(a => a.path === filePath)) return prev; // dedup
        return [...prev, {
          path: filePath,
          mediaType: detectMediaType(filePath),
          displayName: basename(filePath),
          size: st.size,
        }];
      });
    } catch { /* skip invalid */ }
  }, []);

  const removeAttachment = useCallback((index: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== index));
  }, []);

  // ─── History ──────────────────────────────────────────────────────
  const { history, histIdx, draftBeforeNav, push, setHistIdx, setDraftBeforeNav } = useHistory();

  // ─── Permission state ──────────────────────────────────────────────
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('default');
  const [askState, setAskState] = useState<{
    toolName: string;
    message: string;
    resolve: (answer: 'allow' | 'deny' | 'allowAll') => void;
  } | null>(null);
  // Ref to avoid stale-closure issues during heavy re-rendering (streaming)
  const askStateRef = useRef(askState);
  const loadingRef = useRef(false);
  askStateRef.current = askState;

  // Live streaming state — minimal, no per-token updates to avoid flickering
  const [thinking, setThinking] = useState(false);

  // ─── TodoWrite plan list — show todo items during execution ──
  const [planItems, setPlanItems] = useState<any[] | null>(null);

  // Elapsed time for thinking updates naturally via onThinking → setMessages (~250ms).
  // No separate ticker needed — it would only cause unnecessary full-component re-renders.

  // ─── Execution time tracking ────────────────────────────────────
  const executionStartRef = useRef(0);

  // ─── Thinking summary (first sentence extracted, shown before thinking block) ──
  const [thinkingSummary, setThinkingSummary] = useState<string | null>(null);

  // ─── Diff cache (ref-based to avoid stale closures) ──
  // toolId → tool input (captured at tool_start, read at tool_end)
  const toolInputsRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  // toolId → DiffResult (generated at tool_end, used at done)
  const diffCacheRef = useRef<Map<string, DiffResult>>(new Map());
  // filePath → toolId mapping (so done handler can match diffs to files)
  const fileToolIdRef = useRef<Map<string, string>>(new Map());

  // ─── Persistent diff blocks (shown inline, NOT cleared on done) ──
  interface DiffBlockEntry { id: string; filePath: string; operation: 'write' | 'edit' | 'overwrite' | 'create'; diff: DiffResult; }
  const [diffBlocks, setDiffBlocks] = useState<DiffBlockEntry[]>([]);

  // ─── Task done stats (passed to StatusLine for one-line display after completion) ──
  const [doneStats, setDoneStats] = useState<{ elapsed: number; tokens: number } | null>(null);

  // ─── Trust dialog at startup ────────────────────────────────────
  const cwd = (cray as any).toolContext?.cwd ?? process.cwd();
  const [trustConfirmed, setTrustConfirmed] = useState(false);
  const [trustChecking, setTrustChecking] = useState(true);

  // ─── Responsive width — follow terminal resize ─────────────────
  const termWidth = useTerminalWidth();
  const contentWidth = termWidth - 2; // Account for root padding

  useEffect(() => {
    // Check after mount so cwd is definitely available
    if (isDirectoryTrusted(cwd)) {
      setTrustConfirmed(true);
    }
    setTrustChecking(false);
  }, [cwd]);

  // ─── Auto-resume last session on startup ──────────────────────
  // cray.initialize() has already loaded last-session messages into
  // toolContext.messages.  Pull them into the React display state so
  // the user sees their previous conversation.
  useEffect(() => {
    try {
      const ctx = (cray as any).toolContext;
      if (ctx?.messages?.length) {
        setShowWelcome(false);
        setMessages(ctx.messages);
      }
    } catch {
      // Best-effort
    }
  }, [cray]);

  // ─── Plugin manager overlay ────────────────────────────────────
  const [showPluginManager, setShowPluginManager] = useState(false);

  // ─── Side question (/btw) state ──────────────────────────────────
  const [sideQActive, setSideQActive] = useState(false);
  const [sideQResponse, setSideQResponse] = useState<string | null>(null);
  const [sideQError, setSideQError] = useState<string | null>(null);
  const [sideQQuestion, setSideQQuestion] = useState('');
  const sideQAbortRef = useRef<AbortController | null>(null);

  // Historical tool sections: collapsed by default, toggle with 'e'
  const [toolsExpanded, setToolsExpanded] = useState(false);
  // Thinking blocks: collapsed by default, toggle with 'o'
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  // Diff blocks in summary: collapsed by default, toggle with 'o'
  const [diffsExpanded, setDiffsExpanded] = useState(false);
  // Live tool progress (shown dynamically, cleared on done)
  type ToolProgress = { name: string; input: Record<string, unknown>; label: string; status: string; diff?: import('../utils/diff.js').DiffResult };
  const [toolProgresses, setToolProgresses] = useState<Map<string, ToolProgress>>(new Map());
  // Task summary — accumulated across tool calls, shown after done
  type FileEdit = { file: string; tool: string; detail: string };
  const [taskSummary, setTaskSummary] = useState<{ files: SummaryFile[]; description: string; duration?: string; totalTurns?: number; totalInputTokens?: number; totalOutputTokens?: number; thinkingElapsed?: number } | null>(null);
  const taskSummaryRef = useRef(taskSummary);
  useEffect(() => { taskSummaryRef.current = taskSummary; }, [taskSummary]);
  /** Previous task summary, folded into a collapsed line during the next query */
  const prevTaskSummaryRef = useRef<typeof taskSummary>(null);

  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  /**
   * Streaming text buffer — accumulated during onText, displayed in dynamic
   * zone.  At done, it goes null and the real assistant message enters Static.
   */
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const streamTextRef = useRef<string>('');
  /** Throttle timer for streaming text — limits re-render rate during rapid output */
  const streamThrottleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Tool progress buffer — batched updates to avoid flickering from rapid
   * tool_start/tool_end events.  Changes go to the ref immediately but only
   * flush to React state every ~250ms via throttle.
   */
  const toolProgressBufRef = useRef<Map<string, ToolProgress>>(new Map());
  const toolProgressThrottleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushToolProgress = useCallback(() => {
    if (toolProgressThrottleRef.current) {
      clearTimeout(toolProgressThrottleRef.current);
      toolProgressThrottleRef.current = null;
    }
    setToolProgresses(new Map(toolProgressBufRef.current));
  }, []);

  const touchedFilesRef = useRef<Map<string, FileEdit>>(new Map());
  const thinkingStartRef = useRef<number>(0); // Track when thinking started (ms)
  const thinkingElapsedRef = useRef<number>(0); // Total elapsed (ms) from thinking_done
  const lastThinkingUpdateRef = useRef<number>(0); // Throttle for live thinking updates
  const { exit } = useApp();

  const handleCancel = useCallback(() => {
    if (!loadingRef.current || cancelling) return;
    setCancelling(true);
    // Resolve any pending permission prompt with 'deny' so the query loop unblocks
    askStateRef.current?.resolve('deny');
    setAskState(null);
    setToolProgresses(new Map());
    abortRef.current?.abort();
  }, [cancelling]);

  const handleForceExit = useCallback(() => {
    // Sync-flush session data before process.exit(0)
    try {
      const sId = getCurrentSessionId();
      if (sId) {
        flushSessionStorageSync();
        const cwd = (cray as any).toolContext?.cwd ?? process.cwd();
        saveLastSessionSync({ sessionId: sId, cwd, updatedAt: new Date().toISOString() });
      }
    } catch { /* best-effort */ }
    process.exit(0);
  }, [cray]);

  // ─── Side question (/btw) submission ─────────────────────────────
  const submitSideQuestion = useCallback(async (question: string) => {
    if (!question.trim() || sideQActive) return;

    setSideQActive(true);
    setSideQResponse(null);
    setSideQError(null);
    setSideQQuestion(question);

    const ctx = (cray as any).toolContext as any;
    if (!ctx) {
      setSideQError('Context not initialized');
      setSideQActive(false);
      return;
    }

    // Build cache-safe params from current context
    const systemPrompt = ctx.systemPromptParts?.join('\n') ?? '';
    const userContext = `Working directory: ${ctx.cwd}\nDate: ${new Date().toISOString().split('T')[0]}`;
    const systemContext = `Platform: ${process.platform}`;

    const cacheSafeParams: CacheSafeParams = {
      systemPrompt,
      userContext,
      systemContext,
      toolUseContext: ctx,
      forkContextMessages: [...(ctx.messages ?? [])],
    };

    try {
      const result = await runSideQuestion({
        question,
        cacheSafeParams,
      });
      setSideQResponse(result.response ?? '(No response received)');
    } catch (err: any) {
      setSideQError(err.message || 'Side question failed');
    } finally {
      setSideQActive(false);
    }
  }, [cray, sideQActive]);

  // Dismiss side question result
  const dismissSideQuestion = useCallback(() => {
    setSideQResponse(null);
    setSideQError(null);
    setSideQQuestion('');
  }, []);

  const sendMessage = useCallback(async (userInput: string) => {
    if (loadingRef.current || (!userInput.trim() && attachments.length === 0)) return;
    if (userInput.trim()) push(userInput);
    setShowWelcome(false);
    loadingRef.current = true;
    executionStartRef.current = Date.now();
    setLoading(true); setCancelling(false); setVerifying(false); setError(null);
    setThinking(false);
    setThinkingSummary(null);
    setStreamingText(null);
    streamTextRef.current = '';
    setToolProgresses(new Map());
    setPlanItems(null);
    // Fold the previous task summary — save to ref before clearing
    if (taskSummaryRef.current) prevTaskSummaryRef.current = taskSummaryRef.current;
    setTaskSummary(null);
    setDiffBlocks([]);
    setDiffsExpanded(false);
    toolInputsRef.current = new Map();
    diffCacheRef.current = new Map();
    fileToolIdRef.current = new Map();

    // Build user message content: text + image blocks
    const currentAtts = [...attachments];
    setAttachments([]); // clear after capturing

    let userContent: string | ContentBlock[] = userInput;
    if (currentAtts.length > 0) {
      const blocks: ContentBlock[] = [];
      if (userInput.trim()) {
        blocks.push({ type: 'text', text: userInput });
      }
      for (const att of currentAtts) {
        const ext = att.path.split('.').pop()?.toLowerCase() ?? '';
        if (IMAGE_EXT_MAP[ext]) {
          try {
            const img = readImageAsBase64(att.path);
            blocks.push({ type: 'text', text: `Image file: ${att.path}` });
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: img.mediaType, data: img.data },
            } as ContentBlock);
            continue;
          } catch { /* fall through to text */ }
        }
        // Non-image file: read as text attachment with full path
        try {
          const content = readFileSync(att.path, 'utf-8');
          blocks.push({ type: 'text', text: `\n--- File: ${att.path} ---\n${content}\n--- End ${att.displayName} ---\n` });
        } catch {
          blocks.push({ type: 'text', text: `\n[Failed to load: ${att.path}]` });
        }
      }
      userContent = blocks;
    }

    const userMsg: Message = { role: 'user', id: `u-${Date.now()}`, timestamp: Date.now(), content: userContent };
    setMessages((prev) => [...prev, userMsg]);

    // Persist user message immediately
    const sId = getCurrentSessionId();
    if (sId) {
      recordMessages(
        (cray as any).toolContext?.cwd ?? process.cwd(),
        sId,
        [userMsg],
      );
    }

    const ctx = (cray as any).toolContext;
    if (!ctx) { setError('Context not initialized'); setLoading(false); return; }
    // historyToConversation in queryStream builds the conversation from
    // ctx.messages + the user prompt. Don't reset ctx.messages here —
    // it was accumulated correctly by prior done handlers including all
    // tool_use/tool_result pairs. Resetting from messagesRef.current
    // and slicing the last message would orphan the last tool_result,
    // causing 'insufficient tool messages' API 400 errors.
    ctx.permissionContext.mode = permissionMode;

    const ac = new AbortController();
    abortRef.current = ac;
    ctx.abortSignal = ac.signal;

    // Wire up permission resolver (called from inside queryStream)
    setPermissionResolver(async (toolName, message) => {
      return new Promise<'allow' | 'deny' | 'allowAll'>((resolve) => {
        setAskState({ toolName, message, resolve });
      });
    });

    // Streaming callbacks — show progress in real-time
    let thinkingStarted = false;
    let thinkingAccum = '';
    thinkingStartRef.current = 0;
    thinkingElapsedRef.current = 0;
    const cbs: StreamCallbacks = {
      onThinking(text, _turn) {
        setThinking(true);
        if (!thinkingStartRef.current) thinkingStartRef.current = Date.now();
        thinkingAccum += text;
        if (!thinkingStarted && thinkingAccum.trim()) {
          thinkingStarted = true;
          const thinkingId = `thinking-${_turn}`;
            const streamingElapsed = thinkingStartRef.current > 0 ? (Date.now() - thinkingStartRef.current) / 1000 : 0;
          setMessages((prevMsgs) => {
            if (prevMsgs.some((m) => m.id === thinkingId)) return prevMsgs;
            return [...prevMsgs, {
              role: 'assistant' as const,
              id: thinkingId,
              timestamp: Date.now(),
              model: '',
              stopReason: 'end_turn' as any,
              usage: { inputTokens: 0, outputTokens: 0 },
              content: [{ type: 'thinking' as const, thinking: thinkingAccum.trim(), signature: '' }],
              _thinkingStart: thinkingStartRef.current,
            }];
          });
        } else if (thinkingStarted) {
          // Throttled update every 250ms for live elapsed time and token count
          const now = Date.now();
          if (!lastThinkingUpdateRef.current) lastThinkingUpdateRef.current = now;
          if (now - lastThinkingUpdateRef.current >= 250) {
            lastThinkingUpdateRef.current = now;
            const thinkingId = `thinking-${_turn}`;
            const streamingElapsed = thinkingStartRef.current > 0 ? (Date.now() - thinkingStartRef.current) / 1000 : 0;
            setMessages((prevMsgs) =>
              prevMsgs.map((m) => {
                if (m.id === thinkingId) {
                  return {
                    ...m,
                    content: [{ type: 'thinking' as const, thinking: thinkingAccum, signature: '' }],
                    _thinkingElapsed: streamingElapsed,
                  } as const as any;
                }
                return m;
              })
            );
          }
        }
      },
      onText(text, _turn) {
        // Accumulate text in ref (always captured, no data loss).
        streamTextRef.current += text;
        // Throttle React state updates to ~500ms to minimize flickering.
        // During verification, skip setStreamingText entirely — verification
        // boilerplate is not useful to display live, and suppressing state
        // updates eliminates the main source of re-renders in verify phase.
        if (!streamThrottleRef.current) {
          streamThrottleRef.current = setTimeout(() => {
            streamThrottleRef.current = null;
            if (!verifyingRef.current) {
              setStreamingText(streamTextRef.current);
            }
          }, 500);
        }
      },
    };

    try {
      // ─── Async generator: for-await event loop (Claude Code pattern) ──
      const queryInput: any = { prompt: userInput, context: ctx, maxTurns: 200 };
      if (currentAtts.length > 0) {
        queryInput.userContent = userContent;
      }
      for await (const event of queryStream(queryInput, cbs)) {
        if (ac.signal.aborted) break;
        onQueryEvent(event);
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        setError('Operation cancelled.');
      } else {
        setError(err.message);
      }
    } finally {
      loadingRef.current = false; setLoading(false); setCancelling(false); setVerifying(false);
      setThinking(false); 
      abortRef.current = null;
      setPermissionResolver(null as any);
    }
  }, [cray, push, permissionMode, attachments]);

  // ─── onQueryEvent: show progress in real-time ──
  const onQueryEvent = useCallback((event: QueryEvent) => {
    switch (event.type) {
      case 'tool_start': {
        const label = getToolDisplayName(event.toolName, event.input);
        // Write to ref immediately, flush to React state via throttle
        toolProgressBufRef.current.set(event.toolId, { name: event.toolName, input: event.input, label, status: 'running' });
        if (!toolProgressThrottleRef.current) {
          toolProgressThrottleRef.current = setTimeout(() => {
            toolProgressThrottleRef.current = null;
            flushToolProgress();
          }, 200);
        }

        // ── Capture TodoWrite plan items for inline display ──
        if (event.toolName === 'TodoWrite') {
          const todos = (event.input as any)?.todos;
          if (Array.isArray(todos)) setPlanItems(todos);
        }

        // ── Store tool input in ref (fresh data, no stale closure) ──
        toolInputsRef.current.set(event.toolId, { ...event.input });

        // Track files touched by write/edit tools for the summary.
        // Skip entries with empty old_string (edit tool) — they would fail
        // at execution time and produce misleading "Edit "" → "" in the summary.
        const fileChangingTools = ['write', 'edit', 'create', 'modify', 'replace'];
        if (fileChangingTools.includes(event.toolName)) {
          const fp = event.input?.file_path || event.input?.notebook_path;
          if (fp && typeof fp === 'string') {
            const cwd = (cray as any).toolContext?.cwd ?? '';
            const short = fp.startsWith(cwd) ? fp.slice(cwd.length + 1) : fp;
            const fn = short.split(/[/\\]/).pop() || short;
            let detail = '';
            if (event.toolName === 'edit') {
              const old = String(event.input?.old_string ?? '').slice(0, 40);
              const nw = String(event.input?.new_string ?? '').slice(0, 40);
              // Skip edit tracking when old_string is empty — would fail anyway
              if (old) {
                detail = `Edit "${old}" → "${nw}"`;
              }
            } else if (event.toolName === 'write' || event.toolName === 'create') {
              const lines = String(event.input?.content ?? '').split('\n').length;
              detail = `Write ${lines} lines`;
            }
            if (detail) {
              // Store file info with the toolId so we can match diffs later
              touchedFilesRef.current.set(fp, { file: short, tool: event.toolName, detail });
              fileToolIdRef.current.set(fp, event.toolId);
            }
          }
        }
        break;
      }

      case 'tool_end': {
        // ── Generate diff from ref data (avoids stale closure on toolProgresses) ──
        let diffResult: DiffResult | undefined;
        const isEditTool = ['edit', 'modify', 'replace'].includes(event.toolName);
        const isWriteTool = ['write', 'create'].includes(event.toolName);
        let diffFilePath: string | undefined;

        if (!event.isError && (isEditTool || isWriteTool)) {
          // Read input from the ref (always fresh)
          const input = toolInputsRef.current.get(event.toolId);

          if (input) {
            // Get the file path for display
            const fp = String(input.file_path ?? '');
            const fn = fp.split(/[/\\]/).pop() || fp;
            diffFilePath = fn;

            if (isEditTool && input.old_string && input.new_string) {
              diffResult = generateDiff(
                String(input.old_string),
                String(input.new_string),
              );
            } else if (isWriteTool && input.content) {
              diffResult = writeDiff(String(input.content));
            }

            if (diffResult) {
              diffCacheRef.current.set(event.toolId, diffResult);

              // ── Push to persistent diffBlocks (NOT cleared on done) ──
              const op = isWriteTool ? 'write' : 'edit';
              const entry: DiffBlockEntry = { id: `diff-${event.toolId}`, filePath: fn, operation: op, diff: diffResult! };
              setDiffBlocks((prev) => [...prev, entry]);
            }
          }
        }

        // Update buffered ref — throttle will flush to React state ~200ms later.
        // NO immediate flushToolProgress() here — that would force a full dynamic-zone
        // re-render on EVERY tool call, causing flickering in long-running tasks.
        const storedInput = toolInputsRef.current.get(event.toolId) ?? {};
        toolProgressBufRef.current.set(event.toolId, { name: event.toolName, input: storedInput, label: getToolDisplayName(event.toolName, storedInput), status: event.isError ? 'error' : 'done', diff: diffResult });
        break;
      }

      case 'thinking_done': {
        thinkingElapsedRef.current = event.elapsed;

        // Extract thinking summary: first meaningful line
        const fullText = event.fullText;
        let thinkingSummary: string | undefined;
        if (fullText && fullText.trim()) {
          const firstLine = fullText.split('\n')[0]?.trim() || '';
          if (firstLine) {
            thinkingSummary = firstLine.length > 120 ? firstLine.slice(0, 117) + '...' : firstLine;
          }
        }

        setMessages((prev) =>
          prev.map((m) => {
            if (m.id.startsWith('thinking-') && m.role === 'assistant' && (m as any).content?.[0]?.type === 'thinking') {
              return {
                ...m,
                content: [{ type: 'thinking' as const, thinking: fullText, signature: '' }],
                _thinkingElapsed: event.elapsed,
                _thinkingSummary: thinkingSummary,
              } as any;
            }
            return m;
          }),
        );
        break;
      }

      case 'turn_end':
        setTurns(event.turn);
        break;

      case 'error':
        setError(event.message);
        break;

      case 'verification':
        if (event.phase === 'start') {
          setVerifying(true);
        } else {
          setVerifying(false);
        }
        break;

      case 'done': {
        // ── Build task summary from touched files ──
        const touched = touchedFilesRef.current;
        const diffCache = diffCacheRef.current;
        const files: SummaryFile[] = [];
        let totalAdded = 0;
        let totalRemoved = 0;

        if (touched.size > 0) {
          for (const [fp, ft] of touched) {
            // Look up the matching diff via toolId
            const toolId = fileToolIdRef.current.get(fp);
            const fileDiff = toolId ? diffCache.get(toolId) : undefined;
            if (fileDiff) {
              totalAdded += fileDiff.added;
              totalRemoved += fileDiff.removed;
            }
            files.push({ ...ft, diff: fileDiff });
          }
        }

        // Compute duration
        let durationStr: string | undefined;
        const doneEvent = event as unknown as DoneEvent;
        if (doneEvent.elapsedMs != null) {
          const totalSec = Math.round(doneEvent.elapsedMs / 1000);
          if (totalSec >= 60) {
            const m = Math.floor(totalSec / 60);
            const s = totalSec % 60;
            durationStr = `${m}m ${s}s`;
          } else {
            durationStr = `${totalSec}s`;
          }
        } else if (executionStartRef.current > 0) {
          const totalSec = Math.round((Date.now() - executionStartRef.current) / 1000);
          if (totalSec >= 60) {
            const m = Math.floor(totalSec / 60);
            const s = totalSec % 60;
            durationStr = `${m}m ${s}s`;
          } else {
            durationStr = `${totalSec}s`;
          }
        }

        // Compute thinking elapsed for summary
        // thinkingElapsedRef.current is in seconds from queryStream's thinking_done
        const thoughtFor = thinkingElapsedRef.current > 0 ? thinkingElapsedRef.current : undefined;

        // Always show a summary (even for non-file tasks like Q&A)
        setTaskSummary({
          files,
          description: files.length > 0
            ? `${files.length} file${files.length > 1 ? 's' : ''} modified`
            : '',
          duration: durationStr,
          totalTurns: (event as any).totalTurns ?? undefined,
          totalInputTokens: (event as any).totalInputTokens,
          totalOutputTokens: (event as any).totalOutputTokens,
          thinkingElapsed: thoughtFor,
        });
        // Set done stats for StatusLine (elapsed + token count)
        const doneEventAny = event as any;
        const elMs = doneEventAny.elapsedMs ?? 0;
        const toks = (doneEventAny.totalInputTokens ?? 0) + (doneEventAny.totalOutputTokens ?? 0);
        setDoneStats({ elapsed: elMs, tokens: toks });
        touchedFilesRef.current = new Map();
        // Cancel any pending throttle and clear streaming text — static zone takes over
        if (streamThrottleRef.current) {
          clearTimeout(streamThrottleRef.current);
          streamThrottleRef.current = null;
        }
        // Cancel tool progress throttle and flush final state
        if (toolProgressThrottleRef.current) {
          clearTimeout(toolProgressThrottleRef.current);
          toolProgressThrottleRef.current = null;
        }
        // Flush final tool progress state before clearing
        flushToolProgress();
        setStreamingText(null);
        streamTextRef.current = '';
        toolProgressBufRef.current = new Map();
        setToolProgresses(new Map());
        setPlanItems(null);
        const newMsgs = event.messages;
        const realMsgs = newMsgs.filter((m) => m.role === 'assistant' || m.role === 'user');
        setMessages((prev) => {
          const cleaned = prev.filter(
            (m) => !m.id.startsWith('tool-') && !m.id.startsWith('tr-') && !m.id.startsWith('thinking-'),
          );
          const ids = new Set(cleaned.map((m) => m.id));
          return [...cleaned, ...realMsgs.filter((m) => !ids.has(m.id))];
        });
        setTurns(event.totalTurns);

        if (newMsgs.length > 0) {
          const ctx = (cray as any).toolContext;
          if (ctx) {
            const existingIds = new Set(ctx.messages.map((m: Message) => m.id));
            ctx.messages.push(...newMsgs.filter((m: Message) => !existingIds.has(m.id)));
          }
        }

        const sid = getCurrentSessionId();
        if (sid && newMsgs.length > 0) {
          const cwd = (cray as any).toolContext?.cwd ?? process.cwd();
          recordMessages(cwd, sid, newMsgs);
        }
        // Persist last-session pointer so next startup auto-resumes
        if (sid) {
          try {
            const cwd = (cray as any).toolContext?.cwd ?? process.cwd();
            saveLastSessionSync({ sessionId: sid, cwd, updatedAt: new Date().toISOString() });
          } catch { /* best-effort */ }
        }
        break;
      }

      default:
        break;
    }
  }, [cray]);


  // ─── Enter handler for InputArea ─────────────────────────────────
  const handleEnter = useCallback((val: string) => {
    setShowWelcome(false);

    // Clear side question on any new input
    if (sideQResponse || sideQError) dismissSideQuestion();

    // /btw
    if (isBtwInput(val)) {
      const question = extractBtwQuestion(val);
      if (question) { push(val); submitSideQuestion(question); }
      return;
    }

    // /plugin overlays
    if (val === '/plugin' || val === '/plugins' || val === '/marketplace') {
      setShowPluginManager(true);
      return;
    }

    // /compact
    if (val === '/compact' || val.startsWith('/compact ')) {
      const keepArg = val.split(/\s+/)[1];
      const keepTurns = keepArg ? parseInt(keepArg, 10) || 3 : 3;
      const result = cray.compact({ keepLastTurns: keepTurns });
      setMessages(result.messages);
      const msg = `Context compacted: ${result.removedCount} msgs → ${result.keptCount} kept (saved ~${result.estimatedTokensSaved} tokens). Keeping last ${keepTurns} turns.`;
      setMessages((p) => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: msg }]);
      return;
    }

    // /upload <path>
    if (val.startsWith('/upload ')) {
      const path = val.slice(8).trim();
      if (path) {
        const resolved = checkImagePath(path);
        if (resolved) {
          attachFile(resolved);
          return;
        }
        // Try relative to cwd
        const cwd = (cray as any).toolContext?.cwd ?? process.cwd();
        const absPath = join(cwd, path);
        const resolvedAbs = checkImagePath(absPath);
        if (resolvedAbs) {
          attachFile(resolvedAbs);
          return;
        }
        setMessages((p) => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: `File not found or not an image: ${path}` }]);
      }
      return;
    }

    // Slash commands
    if (isSingleSlash(val)) {
      if (val === '/exit' || val === '/quit' || val === '/q') { handleForceExit(); return; }
      cray.executeCommand(val).then((r) => {
        if (r.message) setMessages((p) => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: r.message }]);
      });
      return;
    }

    // Normal message (with or without attachments)
    sendMessage(val);
  }, [cray, sendMessage, push, submitSideQuestion, dismissSideQuestion, sideQResponse, sideQError, exit, attachFile, handleForceExit]);

  // Auto-send initial prompt
  useEffect(() => {
    if (initialPrompt && !loading && messages.length === 0) {
      const t = setTimeout(() => sendMessage(initialPrompt), 100);
      return () => clearTimeout(t);
    }
  }, [initialPrompt]);

  // ─── Render ──────────────────────────────────────────────────────

  // Stable arrays for Static and dynamic sections — prevents Ink reconciler
  // from re-rendering all Static children on every keystroke.
  const staticItemKeys = useMemo(
    () => [
      ...(showWelcome ? ['cray-logo-header'] : []),
      ...messages.filter(m => !m.id.startsWith('thinking-')).map(m => m.id),
    ],
    [messages, showWelcome],
  );
  const thinkingMsgs = useMemo(
    () => messages.filter(m => m.id.startsWith('thinking-')),
    [messages],
  );

  // ─── Trust guard: render ONLY the dialog until confirmed ──────
  if (!trustConfirmed) {
    if (trustChecking) {
      return (
        <Box flexDirection="column" padding={1}>
          <Text color="#6C5CE7">{WELCOME_MESSAGE}</Text>
          <Box marginTop={1}><Text dimColor>  Initializing...</Text></Box>
        </Box>
      );
    }
    return (
      <TrustDialog
        cwd={cwd}
        onAccept={() => { trustDirectory(cwd); setTrustConfirmed(true); }}
        onReject={() => { cray.shutdown().then(() => exit()); }}
      />
    );
  }

  return (
    <Box flexDirection="column" padding={1}>
      {/* ─── STATIC ZONE — history in Static buffer, no re-render on keystroke ─── */}
      {/* Thinking messages excluded — they render dynamically below for live updates */}
      <Static key={`static-${refreshEpoch}`} items={staticItemKeys}>
        {(key: string) => {
          if (key === 'cray-logo-header') {
            return (
              <Box key="cray-logo-header" flexDirection="column" marginBottom={1}>
                <Text color="#6C5CE7">{WELCOME_MESSAGE}</Text>
                <Box width={contentWidth} overflowX="hidden"><Text dimColor>{'─'.repeat(Math.max(4, contentWidth))}</Text></Box>
              </Box>
            );
          }
          const msg = messages.find(m => m.id === key);
          if (!msg) return null;

          // Skip empty assistant messages (all tool_use/thinking blocks hidden in compact mode)
          // and tool_result-only user messages — they'd produce blank lines from empty wrappers.
          const isToolResultMsg = msg.role === 'user' && Array.isArray(msg.content) && (msg.content as any[])[0]?.type === 'tool_result';
          const hasUserText = msg.role === 'user' && !isToolResultMsg && (
            typeof msg.content === 'string'
              ? msg.content.trim().length > 0
              : (msg.content as any[]).some((c: any) => c.type === 'text' && String(c.text ?? '').trim())
          );
          const assistantContent = msg.role === 'assistant'
            ? renderAssistantContent(msg.content, msg, thinkingExpanded, true)
            : null;
          const hasAssistantContent = assistantContent && assistantContent.some(Boolean);
          if ((msg.role === 'assistant' && !hasAssistantContent) || (isToolResultMsg && !hasUserText)) return null;

          return (
            <Box key={key} flexDirection="column" marginBottom={1}>
              {msg.role === 'user' && (
                <Box flexDirection="column" width={76}>
                  <Text bold color="#A29BFE" wrap="wrap">
                    {typeof msg.content === 'string'
                      ? msg.content
                      : (msg.content as any[]).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('')}
                  </Text>
                  {Array.isArray(msg.content) && (msg.content as any[]).filter(c => c.type === 'image').length > 0 && (
                    <Box marginTop={1}>
                      <Text color="#00B894">
                        📷 {(msg.content as any[]).filter(c => c.type === 'image').length} image(s) attached
                      </Text>
                    </Box>
                  )}
                </Box>
              )}
              {hasAssistantContent && (
                <>
                  {assistantContent}
                </>
              )}
              {msg.role === 'user' && Array.isArray(msg.content) && (msg.content as any[])[0]?.type === 'tool_result' &&
                <Box marginLeft={2}>
                  {renderToolResult(msg.content)}
                </Box>
              }
              {msg.role === 'system' && (
                <Box marginBottom={1}>
                  <Text dimColor>
                    {typeof msg.content === 'string' ? msg.content : '[system]'}
                  </Text>
                </Box>
              )}
              {/* Model · timestamp: only shown when info expanded (Ctrl+O) */}
              {msg.role === 'assistant' && msg.model && msg.timestamp && thinkingExpanded && (
                <Box flexDirection="row" justifyContent="flex-end" marginTop={1}>
                  <Text color={CRAY_THEME.dimmed}>
                    {msg.model.split('-').slice(1).join('-')} · {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </Text>
                </Box>
              )}
            </Box>
          );
        }}
      </Static>

      {/* ─── DYNAMIC ZONE ──────────────────────────────────────── */}

      {/* Error banner */}
      {error && <Box marginY={1}><Text color="#E17055" bold>Error: {error}</Text></Box>}

      {/* Side question (/btw) */}
      {(sideQResponse || sideQError) && (
        <Box flexDirection="column" marginBottom={1} borderStyle="single" borderColor="#FDCB6E" paddingLeft={1} paddingRight={1}>
          <Box>
            <Text bold color="#FDCB6E">/btw </Text>
            <Text dimColor>{sideQQuestion}</Text>
          </Box>
          {sideQError ? (
            <Box><Text color="#E17055">Error: {sideQError}</Text></Box>
          ) : (
            <Box><Text color="#00B894">{sideQResponse}</Text></Box>
          )}
          <Box><Text dimColor>Esc to dismiss</Text></Box>
        </Box>
      )}
      {sideQActive && (
        <Box marginBottom={1}>
          <Text color="#FDCB6E">  /btw{sideQQuestion ? ` ${sideQQuestion}` : ''} — answering…</Text>
        </Box>
      )}

      {/* Plugin Manager overlay */}
      {showPluginManager && (
        <Box flexDirection="column" marginBottom={1}>
          <PluginManager onDone={() => setShowPluginManager(false)} />
        </Box>
      )}

      {/* Tool progress — live tool calls during execution (show last 20 only) */}
      {toolProgresses.size > 0 && (
        <Box flexDirection="column" marginBottom={1}>
          {Array.from(toolProgresses.values()).slice(-20).map((tp, i) => (
            <ToolCallBlock
              key={i}
              toolName={tp.name}
              input={tp.input}
              status={tp.status as any}
              label={tp.label}
              diff={(tp as any).diff}
            />
          ))}
        </Box>
      )}

      {/* ─── PROCESSING ANIMATION — typewriter effect above thinking ─── */}
      <ThinkingSpinner visible={thinking && loading} />

      {/* ─── DYNAMIC THINKING — live thinking with elapsed/token, below tool progress ─── */}
      {/* Updates come via onThinking callback → setMessages (~250ms). No local ticker needed. */}
      {thinkingMsgs.map(msg => (
        <Box key={msg.id} flexDirection="column" marginBottom={1}>
          {renderAssistantContent(msg.content, msg, thinkingExpanded)}
        </Box>
      ))}

      {/* ─── PLAN ITEMS — TodoWrite plan list shown during execution ─── */}
      {planItems && planItems.length > 0 && loading && (
        <Box flexDirection="column" marginBottom={1} marginLeft={2}>
          {planItems.map((item, i) => {
            const isDone = item.status === 'completed';
            const isInProgress = item.status === 'in_progress';
            return (
              <Box key={i}>
                <Box minWidth={2}>
                  <Text color={isDone ? '#00B894' : isInProgress ? '#6C5CE7' : '#636e72'}>
                    {isDone ? '✔' : isInProgress ? '⠋' : '○'}
                  </Text>
                </Box>
                <Text
                  dimColor={!isInProgress && !isDone}
                  color={isDone ? '#00B894' : isInProgress ? '#6C5CE7' : undefined}
                  strikethrough={isDone}
                >
                  {item.content || item.name || ''}
                </Text>
                {isInProgress && <Text color="#6C5CE7"> …</Text>}
              </Box>
            );
          })}
        </Box>
      )}


      {/* ─── LIVE STREAMING TEXT — dynamic zone, cleared at done when real message enters Static ─── */}
      {/* Suppressed during verification — verification boilerplate isn't useful to see live,
          and hiding it eliminates the main source of re-renders during the verify phase. */}
      {streamingText && !verifying && (
        <Box flexDirection="row" marginBottom={1}>
          <Box minWidth={2}><Text color={CRAY_THEME.text}>{BLACK_CIRCLE}</Text></Box>
          <Text>{streamingText}</Text>
        </Box>
      )}

      {/* Persistent diff blocks — shown during execution, hidden after summary replaces them (show last 8 only) */}
      {diffBlocks.length > 0 && !(taskSummary && !loading) && (
        <Box flexDirection="column" marginBottom={1}>
          {diffBlocks.slice(-8).map((db) => (
            <DiffBlock
              key={db.id}
              diff={db.diff}
              filePath={db.filePath}
              operation={db.operation}
              terminalWidth={contentWidth}
              expanded={diffsExpanded}
            />
          ))}
        </Box>
      )}

      {/* Permission prompt — right above status line */}
      {askState && (
        <PermissionPrompt
          toolName={askState.toolName}
          message={askState.message}
        />
      )}

      {/* Folded previous task summary — single dim line, no margins */}
      {prevTaskSummaryRef.current?.description && (
        <Box><Text dimColor italic>
          {prevTaskSummaryRef.current.description}
          {prevTaskSummaryRef.current.duration ? `  (${prevTaskSummaryRef.current.duration})` : ''}
        </Text></Box>
      )}

      {/* Task summary — shown after completion with embedded code change diffs */}
      {taskSummary && !loading && (
        <TaskSummary
          data={taskSummary}
          terminalWidth={contentWidth}
          diffsExpanded={diffsExpanded}
        />
      )}

      {/* Status line: standalone component with internal 100ms timer.
          Isolated so spinner ticks don't re-render the entire ReplScreen. */}
      <StatusLine
        loading={loading}
        verifying={verifying}
        cancelling={cancelling}
        doneStats={doneStats}
      />

      {/* Isolated InputArea — keystrokes only re-render this subtree */}
      <InputArea
        loadingRef={loadingRef}
        askStateRef={askStateRef}
        setAskState={(v) => setAskState(v)}
        onEnter={handleEnter}
        onEscape={handleCancel}
        onCancel={handleCancel}
        onToggleTools={() => setToolsExpanded(p => !p)}
        onToggleThinking={() => {
          setThinkingExpanded(p => !p);
          setDiffsExpanded(p => !p);
        }}
        onTogglePermission={() => setPermissionMode(prev => nextPermissionMode(prev))}
        onSideQuestion={(val) => { push(val); submitSideQuestion(extractBtwQuestion(val) || ''); }}
        onForceExit={handleForceExit}
        onSuggestionsClosed={handleForceRefresh}
        permissionMode={permissionMode}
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

/**
 * Render assistant message content blocks in Claude Code style:
 *   ● text…                    (text block with ● prefix + Markdown)
 *   ∴ Thinking  (o to expand)  (thinking block, collapsed by default)
 *   ● ToolName (args…)          (tool call one-liner)
 */
/** Get human-readable tool call display label from tool name + input */
function getToolDisplayName(name: string, input: any): string {
  switch (name) {
    case 'read': {
      const fp = String(input?.file_path ?? '');
      const offset = input?.offset;
      const limit = input?.limit;
      let lineInfo = '';
      if (offset != null) {
        lineInfo = limit != null ? `  L${offset}-${offset + limit}` : `  L${offset}+`;
      }
      return (fp || 'file') + lineInfo;
    }
    case 'write': {
      const fp = String(input?.file_path ?? '');
      return fp || 'file';
    }
    case 'edit': {
      const fp = String(input?.file_path ?? '');
      const old = String(input?.old_string ?? '').replace(/\n/g, ' ').slice(0, 30);
      return old ? `${fp}: "${old}"` : (fp || 'file');
    }
    case 'bash': {
      let cmd = String(input?.command ?? '').replace(/\n/g, '; ');
      cmd = cmd.replace(/^powershell\s+-Command\s+"/, '').replace(/"$/, '');
      cmd = cmd.replace(/^cmd\s+\/c\s+/, '');
      cmd = cmd.replace(/^cd\s+"[^"]*"\s*&&\s*/, '');
      cmd = cmd.replace(/^cd\s+'[^']*'\s*&&\s*/, '');
      return cmd.slice(0, 40) + (cmd.length > 40 ? '…' : '');
    }
    case 'glob': return `${input?.pattern || ''}`;
    case 'grep': return `"${(input?.pattern || '').slice(0, 40)}"`;
    case 'web_search': return `"${(input?.query || '').slice(0, 40)}"`;
    case 'web_fetch': return (input?.url || '').slice(0, 50);
    case 'agent': return (input?.description || '').slice(0, 50);
    case 'todo_write':
    case 'todos': {
      const count = (input?.todos as any[])?.length ?? 0;
      return `${count} items`;
    }
    case 'ask_user':
    case 'ask': {
      const count = (input?.questions as any[])?.length ?? 0;
      return `${count} questions`;
    }
    case 'skill': return input?.skill || 'skill';
    case 'task': return input?.description?.slice(0, 50) || '';
    case 'notebook_read': {
      const fp = String(input?.file_path ?? '');
      return fp.split(/[/\\\\]/).pop() || 'notebook';
    }
    case 'notebook_edit': {
      const fp = String(input?.notebook_path ?? '');
      const fn = fp.split(/[/\\\\]/).pop() || 'notebook';
      const mode = input?.edit_mode === 'delete' ? 'del' : input?.edit_mode === 'insert' ? 'add' : 'edit';
      return `${fn} (${mode})`;
    }
    default: return '';
  }
}

function renderAssistantContent(
  content: any,
  msg: any,
  thinkingExpanded: boolean,
  hideExtras?: boolean,
): React.ReactNode[] {
  const blocks = Array.isArray(content) ? (content as any[]) : [];
  const nodes: React.ReactNode[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];

    if (b.type === 'thinking') {
      // In compact mode (static history, not expanded), hide thinking blocks.
      // Press Ctrl+O to expand and reveal them.
      if (hideExtras && !thinkingExpanded) continue;

      const msgElapsed = (msg as any)._thinkingElapsed as number | undefined;
      const thinkingSummary = (msg as any)._thinkingSummary as string | undefined;
      // Elapsed is computed in onThinking callback and stored on the message.
      // NO Date.now() here — it would change on every render, defeating React.memo.

      // Show thinking summary before the thinking block (Claude Code style)
      if (thinkingSummary) {
        nodes.push(
          <Box key={`ts-${i}`} flexDirection="row" marginBottom={1}>
            <Box flexShrink={0} minWidth={2} marginRight={1}>
              <Text color={CRAY_THEME.text}>{BLACK_CIRCLE}</Text>
            </Box>
            <Box flexShrink={1}>
              <Text dimColor italic>{thinkingSummary}</Text>
            </Box>
          </Box>
        );
      }

      nodes.push(
        <ThinkingBlock
          key={`t-${i}`}
          thinking={b.thinking ?? ''}
          expanded={thinkingExpanded}
          elapsed={msgElapsed}
        />
      );
      continue;
    }

    if (b.type === 'text') {
      const text = b.text?.trim();
      if (!text) continue;
      // Skip verification/status placeholders — they're noise in the final output
      if (/^Verification\s*(completed|complete|done|passed|ok)\.?$/i.test(text)) continue;

      nodes.push(
        <Box key={`x-${i}`} flexDirection="row">
          <Box flexShrink={0} minWidth={2} marginRight={1}>
            <Text color={CRAY_THEME.text}>{BLACK_CIRCLE}</Text>
          </Box>
          <Box flexShrink={1}>
            <Markdown>{text}</Markdown>
          </Box>
        </Box>
      );
      continue;
    }

    if (b.type === 'tool_use') {
      // Hide tool execution records in compact mode.
      // Press Ctrl+O to expand and reveal them.
      if (hideExtras && !thinkingExpanded) continue;

      const status = (msg as any)._toolStatus || 'done';
      const label = (msg as any)._toolLabel || getToolDisplayName(b.name, b.input) || b.name;
      nodes.push(
        <ToolCallBlock
          key={`tu-${i}`}
          toolName={b.name}
          input={b.input}
          status={status}
          label={label}
        />
      );
      continue;
    }
  }

  return nodes;
}

/**
 * Render tool_result user messages. Only show on error — normal results are noise.
 */
function renderToolResult(content: any): React.ReactNode {
  const blocks = Array.isArray(content) ? (content as any[]) : [];
  if (blocks.length === 0) return null;

  const tr = blocks[0];
  if (tr?.type !== 'tool_result') return null;

  // Only show error results
  if (!tr.is_error) return null;

  const resultText = typeof tr.content === 'string'
    ? tr.content
    : Array.isArray(tr.content)
      ? tr.content.map((c: any) => c.text ?? '').join('')
      : '';

  if (!resultText) return null;

  return (
    <Box marginLeft={4}>
      <Text color={CRAY_THEME.error}>
        {resultText.slice(0, 120).replace(/\n/g, ' ')}
      </Text>
    </Box>
  );
}

// ─── Extract image path from clipboard paste data ────────────────────
function extractPastedImage(input: string): string | null {
  // data:image/png;base64,... → save to temp dir, return path
  const dataUriMatch = input.match(/^data:(image\/\w+);base64,(.+)$/);
  if (dataUriMatch) {
    try {
      const ext = dataUriMatch[1].split('/')[1] || 'png';
      const tmpDir = join(homedir(), '.cray', 'pasted');
      mkdirSync(tmpDir, { recursive: true });
      const filename = `paste-${Date.now()}.${ext}`;
      const filepath = join(tmpDir, filename);
      const buffer = Buffer.from(dataUriMatch[2], 'base64');
      writeFileSync(filepath, buffer);
      return filepath;
    } catch { return null; }
  }
  return null;
}

export default ReplScreen;

export function mountReplScreen(cray: CrayCode, initialPrompt?: string) {
  // `clear` (Ink's erase-tracker reset) only exists after render() returns, so
  // capture it in a closure the component can reach via onForceRefresh.
  let inkClear: (() => void) | null = null;
  const { unmount, clear } = render(React.createElement(ReplScreen, {
    cray,
    initialPrompt,
    onForceRefresh: () => {
      try {
        inkClear?.();
        // Wipe the screen and home the cursor. The component's refreshEpoch
        // bump remounts <Static>, so Ink re-emits the full static + dynamic
        // frame from the top — scrubbing any residual from the erase path.
        (globalThis as any).process?.stdout?.write('\x1b[2J\x1b[3J\x1b[H');
      } catch { /* ignore */ }
    },
  }), { exitOnCtrlC: false });
  inkClear = clear;
  return { unmount };
}
