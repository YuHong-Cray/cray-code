import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
/** Custom hook: track terminal width reactively (follows resize) */
function useTerminalWidth() {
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
import { ThinkingBlock } from '../components/ThinkingBlock.js';
import { ToolCallBlock } from '../components/ToolCallBlock.js';
import StatusLine from '../components/StatusLine.js';
import ThinkingSpinner from '../components/ThinkingSpinner.js';
import { Markdown } from '../components/Markdown.js';
import { DiffBlock } from '../components/DiffBlock.js';
import { TaskSummary } from '../components/TaskSummary.js';
import { PermissionPrompt } from '../components/PermissionPrompt.js';
import { WELCOME_MESSAGE } from '../branding/logo.js';
import { BLACK_CIRCLE } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';
import { getAllCommands } from '../commands/registry.js';
import { modeSymbol, modeLabel, nextPermissionMode } from '../types/permission.js';
import { isBtwInput, extractBtwQuestion, runSideQuestion } from '../utils/sideQuestion.js';
import { queryStream, setPermissionResolver } from '../queryStream.js';
import { PluginManager } from '../components/PluginManager.js';
import { TrustDialog, isDirectoryTrusted, trustDirectory } from '../components/TrustDialog.js';
import { recordMessages, getCurrentSessionId, flushSessionStorageSync, saveLastSessionSync } from '../services/sessionStorage.js';
import { openFileDialog } from '../utils/fileDialog.js';
import { generateDiff, writeDiff } from '../utils/diff.js';
const IMAGE_EXT_MAP = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
};
function detectMediaType(filePath) {
    const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
    return IMAGE_EXT_MAP[ext] ?? 'image/png';
}
/** Check if a file path points to an existing image file */
function checkImagePath(text) {
    let filePath = text.trim().replace(/^["']|["']$/g, '');
    if (!filePath)
        return null;
    const ext = filePath.split('.').pop()?.toLowerCase();
    if (!ext || !IMAGE_EXT_MAP[ext])
        return null;
    try {
        // Resolve and validate against CWD to prevent path traversal
        const resolved = resolve(filePath);
        const cwd = resolve(process.cwd());
        const real = realpathSync(resolved);
        const realCwd = realpathSync(cwd);
        if (!real.startsWith(realCwd + sep) && real !== realCwd)
            return null;
        if (existsSync(real) && statSync(real).isFile())
            return filePath;
    }
    catch { /* not found or symlink dead */ }
    return null;
}
/** Read an image file and return base64 data */
function readImageAsBase64(filePath) {
    const buffer = readFileSync(filePath);
    return {
        data: buffer.toString('base64'),
        mediaType: detectMediaType(filePath),
    };
}
function getPastedTextRefNumLines(text) {
    return (text.match(/\r\n|\r|\n/g) || []).length;
}
function formatPastedTextRef(id, numLines) {
    if (numLines === 0)
        return `[Pasted text #${id}]`;
    return `[Pasted text #${id} +${numLines} lines]`;
}
function parsePasteReferences(input) {
    const refPattern = /\[Pasted text #(\d+)(?:\s+\+(\d+)\s+lines)?\]/g;
    const matches = [...input.matchAll(refPattern)];
    return matches.map(m => ({
        id: parseInt(m[1]),
        match: m[0],
        index: m.index,
        numLines: m[2] ? parseInt(m[2]) : 0,
    })).filter(m => m.id > 0);
}
function expandPastedTextRefs(input, pastedContents) {
    const refs = parsePasteReferences(input);
    let expanded = input;
    for (let i = refs.length - 1; i >= 0; i--) {
        const ref = refs[i];
        const content = pastedContents[ref.id];
        if (content?.type !== 'text')
            continue;
        expanded = expanded.slice(0, ref.index) + content.content + expanded.slice(ref.index + ref.match.length);
    }
    return expanded;
}
/** True when val starts with '/' and has exactly ONE slash — valid slash command input */
function isSingleSlash(val) {
    return val.startsWith('/') && val.split('/').length - 1 === 1;
}
/** True when val looks like a partial slash command — the suggestion box is shown */
function isSlashPartial(val) {
    return val.startsWith('/') && val.split('/').length - 1 <= 1 && !val.includes(' ');
}
const InputArea = React.memo(({ loadingRef, askStateRef, onEnter, onEscape, onCancel, onSideQuestion, setAskState, onToggleTools, onToggleThinking, onTogglePermission, onForceExit, onSuggestionsClosed, attachments, onAttach, onRemoveAttachment, permissionMode, history, histIdx, draftBeforeNav, setHistIdx, setDraftBeforeNav }) => {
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
    const [pastedContents, setPastedContents] = useState({});
    const pastedContentsRef = useRef({});
    const nextPasteIdRef = useRef(1);
    // During multi-event paste: accumulates raw content. insertStart marks where
    // the *paste* portion begins in s.val – reset on first \r of each burst.
    const pasteAccumRef = useRef(null);
    const pasteTimerRef = useRef(null);
    const cancelPasteTimer = () => {
        if (pasteTimerRef.current !== null) {
            clearTimeout(pasteTimerRef.current);
            pasteTimerRef.current = null;
        }
    };
    /** Fold accumulated paste content into a [Pasted text #N] ref.
     *  Only the pasted portion (from the first \r) is replaced — text typed
     *  before the paste that was fast enough to trigger burst timing is preserved. */
    const flushPasteAccum = useCallback(() => {
        cancelPasteTimer();
        const accum = pasteAccumRef.current;
        if (!accum || !accum.content) {
            pasteAccumRef.current = null;
            return;
        }
        const s = stateRef.current;
        const text = accum.content;
        const numLines = getPastedTextRefNumLines(text);
        if (numLines > 0 || text.length > PASTE_FOLD_CHAR) {
            const ref = formatPastedTextRef(accum.id, numLines);
            setPastedContents(prev => {
                const next = { ...prev, [accum.id]: { id: accum.id, type: 'text', content: text } };
                pastedContentsRef.current = next;
                return next;
            });
            if (accum.insertStart >= 0 && accum.insertStart <= s.cursor) {
                s.val = s.val.slice(0, accum.insertStart) + ref + s.val.slice(s.cursor);
                s.cursor = accum.insertStart + ref.length;
            }
            else {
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
            if (pasteAccumRef.current?.content)
                flushPasteAccum();
            else
                pasteAccumRef.current = null;
        }, 200);
    };
    /** Fold a string containing newlines – used for single-event pastes.
     *  Inserts up to the first \n as literal text, folds the rest into a ref. */
    const foldPastedString = useCallback((raw) => {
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
            const next = { ...prev, [id]: { id, type: 'text', content: after } };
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
    const [suggestions, setSuggestions] = useState([]);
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
    const debounceRef = useRef();
    useEffect(() => {
        // Immediate clear when val no longer looks like a slash-command partial
        if (!isSlashPartial(val)) {
            clearSuggestions();
            return;
        }
        // Debounced recompute
        clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
            let items;
            if (val === '/')
                items = cmds.current.filter(c => c.userInvocable).map(c => c.name);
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
            if (key.escape) {
                setAskState(null);
                curAsk.resolve('deny');
                return;
            }
            const ch = input.toLowerCase();
            if (ch === 'y') {
                setAskState(null);
                curAsk.resolve('allow');
                return;
            }
            if (ch === 'a') {
                setAskState(null);
                curAsk.resolve('allowAll');
                return;
            }
            if (ch === 'n') {
                setAskState(null);
                curAsk.resolve('deny');
                return;
            }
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
            if (pasteAccumRef.current) {
                cancelPasteTimer();
                pasteAccumRef.current = null;
            }
            if (suggestions.length > 0) {
                clearSuggestions();
                s.val = '';
                s.cursor = 0;
                forceRender(n => n + 1);
                return;
            }
            if (s.val) {
                s.val = '';
                s.cursor = 0;
                forceRender(n => n + 1);
                return;
            }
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
            if (histIdx === -1) {
                setDraftBeforeNav(s.val);
            }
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
            }
            else {
                s.val = draftBeforeNav;
                s.cursor = s.val.length;
                setHistIdx(-1);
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
                if (histIdx !== -1)
                    setHistIdx(-1);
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
            }
            else if (input === '\n' || input === '\r') {
                // Bare LF/CR — skip, already handled by key.return above
            }
            else if (pasteAccumRef.current) {
                // Already inside a paste burst — accumulate or backspace
                if (key.backspace && pasteAccumRef.current.content.length > 0) {
                    pasteAccumRef.current.content = pasteAccumRef.current.content.slice(0, -1);
                    if (s.cursor > 0) {
                        s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor);
                        s.cursor--;
                    }
                }
                else if (input && !key.ctrl && !key.meta) {
                    pasteAccumRef.current.content += input;
                    s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
                    s.cursor += input.length;
                }
            }
            else {
                // Fast typing before paste: just insert normally
                if (input && !key.ctrl && !key.meta) {
                    s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
                    s.cursor += input.length;
                }
            }
            if (pasteAccumRef.current)
                schedulePasteFlush();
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
                    s.val = '';
                    s.cursor = 0;
                    forceRender(n => n + 1);
                    if (isBtwInput(cmd)) {
                        onSideQuestion(cmd);
                        return;
                    }
                    onEnter(cmd);
                    return;
                }
                return;
            }
            if (key.leftArrow) {
                s.cursor = Math.max(0, s.cursor - 1);
                forceRender(n => n + 1);
                return;
            }
            if (key.rightArrow) {
                s.cursor = Math.min(s.val.length, s.cursor + 1);
                forceRender(n => n + 1);
                return;
            }
            if (key.backspace || key.delete) {
                if (key.delete && s.cursor === 0) {
                    if (s.cursor < s.val.length) {
                        s.val = s.val.slice(0, s.cursor) + s.val.slice(s.cursor + 1);
                        forceRender(n => n + 1);
                    }
                }
                else {
                    if (s.cursor > 0) {
                        s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor);
                        s.cursor--;
                        forceRender(n => n + 1);
                    }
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
                if (pasteAccumRef.current) {
                    cancelPasteTimer();
                    flushPasteAccum();
                }
                const expanded = expandPastedTextRefs(s.val, pastedContentsRef.current);
                setPastedContents({});
                pastedContentsRef.current = {};
                clearSuggestions();
                onEnter(expanded);
                s.val = '';
                s.cursor = 0;
                setHistIdx(-1);
            }
            forceRender(n => n + 1);
            return;
        }
        // Left/Right arrows — cursor movement
        if (key.leftArrow) {
            s.cursor = Math.max(0, s.cursor - 1);
            forceRender(n => n + 1);
            return;
        }
        if (key.rightArrow) {
            s.cursor = Math.min(s.val.length, s.cursor + 1);
            forceRender(n => n + 1);
            return;
        }
        // Home (Ctrl+A) / End (Ctrl+E)
        if ((key.ctrl && input === 'a')) {
            s.cursor = 0;
            forceRender(n => n + 1);
            return;
        }
        if ((key.ctrl && input === 'e')) {
            s.cursor = s.val.length;
            forceRender(n => n + 1);
            return;
        }
        // Backspace / Delete — unified
        if (key.backspace || key.delete) {
            if (key.delete && s.cursor === 0) {
                if (s.cursor < s.val.length) {
                    s.val = s.val.slice(0, s.cursor) + s.val.slice(s.cursor + 1);
                    forceRender(n => n + 1);
                }
            }
            else if (s.cursor > 0) {
                s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor);
                s.cursor--;
                forceRender(n => n + 1);
            }
            else if (s.val.length === 0 && attachments.length > 0) {
                onRemoveAttachment(attachments.length - 1);
            }
            return;
        }
        // Toggle collapsed tool sections
        if (input === 'e' && !loading && s.val === '') {
            onToggleTools();
            return;
        }
        if (input === 'o' && !loading && s.val === '') {
            onToggleThinking();
            return;
        }
        if (input === '+' && !loading && s.val === '') {
            try {
                const p = openFileDialog('all');
                if (p)
                    onAttach(p);
            }
            catch { }
            return;
        }
        if ((input === 's' || input === 'S') && !loading && s.val === '') {
            onTogglePermission();
            return;
        }
        // Single-event paste: input contains \n or \r — fold immediately
        if (input && (input.includes('\n') || input.includes('\r')) && !key.ctrl && !key.meta) {
            if (histIdx !== -1)
                setHistIdx(-1);
            foldPastedString(input);
            return;
        }
        // Normal text input (single char)
        if (input && !key.ctrl && !key.meta) {
            if (histIdx !== -1)
                setHistIdx(-1);
            s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
            s.cursor += input.length;
            forceRender(n => n + 1);
            const words = s.val.split(/[\s,;]+/);
            const lastWord = words[words.length - 1];
            if (lastWord && lastWord.length > 3) {
                const imgPath = checkImagePath(lastWord);
                if (imgPath && !attachments.some(a => a.path === imgPath)) {
                    onAttach(imgPath);
                }
            }
        }
    });
    return (_jsxs(Box, { flexDirection: "column", children: [_jsx(Box, { flexDirection: "column", children: _jsx(Box, { flexDirection: "column", borderStyle: boxVisible ? 'round' : undefined, borderColor: boxVisible ? '#636E72' : undefined, paddingLeft: boxVisible ? 1 : 0, paddingRight: boxVisible ? 1 : 0, marginBottom: boxVisible ? 1 : 0, children: boxVisible && (_jsxs(_Fragment, { children: [_jsx(Box, { marginBottom: 1, children: _jsxs(Text, { dimColor: true, bold: true, children: ["Commands (", suggestions.length, ")"] }) }), visibleSuggestions.map((name, i) => {
                                const cmd = cmds.current.find(c => c.name === name);
                                const hint = cmd?.argumentHint ? ` ${cmd.argumentHint}` : '';
                                const desc = cmd?.description ?? '';
                                return (_jsxs(Box, { children: [_jsxs(Text, { color: i === selIdx ? '#00B894' : '#A29BFE', bold: true, children: [i === selIdx ? '> ' : '  ', "/", name, hint] }), _jsxs(Text, { dimColor: true, children: ["  \u2014 ", desc] })] }, name));
                            }), hiddenCount > 0 && (_jsx(Box, { marginTop: 1, children: _jsxs(Text, { dimColor: true, italic: true, children: ["\u2026 ", hiddenCount, " more"] }) }))] })) }) }), attachments.length > 0 && (_jsxs(Box, { flexDirection: "column", marginBottom: 1, borderStyle: "round", borderColor: "#FDCB6E", paddingLeft: 1, paddingRight: 1, children: [_jsx(Box, { marginBottom: 1, children: _jsxs(Text, { bold: true, color: "#FDCB6E", children: ["Attachments (", attachments.length, ")"] }) }), attachments.map((att, i) => (_jsxs(Box, { children: [_jsxs(Text, { color: "#00B894", children: ["  \uD83D\uDCCE ", att.displayName] }), _jsxs(Text, { dimColor: true, children: ["  (", (att.size / 1024).toFixed(1), "KB)"] }), _jsx(Text, { color: "#E17055", bold: true, children: "  [x]" }), _jsx(Text, { dimColor: true, children: "  remove" })] }, i)))] })), _jsx(Box, { width: inputWidth, overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: '─'.repeat(Math.max(4, inputWidth)) }) }), _jsxs(Box, { children: [_jsxs(Box, { flexGrow: 1, children: [_jsx(Text, { color: "#6C5CE7", bold: true, children: "Cray> " }), val.length === 0 && attachments.length === 0 ? (_jsx(Text, { color: "#636E72", dimColor: true, children: "Type a message\u2026 (Ctrl+E to exit)" })) : (() => {
                                const refs = parsePasteReferences(val);
                                if (refs.length > 0) {
                                    // Walk val segment by segment. Text before/between/after refs is
                                    // dim; refs are gold bold. Cursor falls through one of the segments.
                                    const segments = [];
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
                                    const parts = [];
                                    for (const seg of segments) {
                                        if (cursor >= seg.start && cursor < seg.start + seg.text.length) {
                                            const local = cursor - seg.start;
                                            const refColor = seg.isRef ? '#FDCB6E' : undefined;
                                            parts.push(_jsx(Text, { dimColor: !seg.isRef, color: refColor, children: seg.text.slice(0, local) }, `s-${seg.start}`), _jsx(Text, { inverse: true, color: refColor, children: seg.text[local] || ' ' }, `cur-${seg.start}`), _jsx(Text, { dimColor: !seg.isRef, color: refColor, children: seg.text.slice(local + 1) }, `sa-${seg.start}`));
                                        }
                                        else {
                                            parts.push(_jsx(Text, { color: seg.isRef ? '#FDCB6E' : undefined, bold: seg.isRef, dimColor: !seg.isRef, children: seg.text }, `seg-${seg.start}`));
                                        }
                                    }
                                    if (cursor >= val.length) {
                                        parts.push(_jsx(Text, { inverse: true, children: " " }, "end-cur"));
                                    }
                                    return _jsx(Text, { children: parts });
                                }
                                return (_jsxs(_Fragment, { children: [_jsx(Text, { children: val.slice(0, cursor) }), _jsx(Text, { inverse: true, children: val[cursor] || ' ' }), _jsx(Text, { children: val.slice(cursor + 1) })] }));
                            })()] }), _jsxs(Text, { dimColor: true, children: ["  ", modeSymbol(permissionMode), " ", modeLabel(permissionMode), " [S]"] })] }), _jsx(Box, { width: inputWidth, overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: '─'.repeat(Math.max(4, inputWidth)) }) })] }));
});
/** Persistent history across sessions — saved to ~/.cray/history.json */
function useHistory() {
    const historyPath = join(homedir(), '.cray', 'history.json');
    // Load existing
    let saved = [];
    if (existsSync(historyPath)) {
        try {
            saved = JSON.parse(readFileSync(historyPath, 'utf-8'));
        }
        catch {
            saved = [];
        }
    }
    const [history, setHistory] = useState(saved);
    const [histIdx, setHistIdx] = useState(-1); // -1 = at bottom, typing fresh
    const [draftBeforeNav, setDraftBeforeNav] = useState('');
    const push = useCallback((entry) => {
        if (!entry.trim())
            return;
        setHistory((prev) => {
            const next = [entry, ...prev.filter((h) => h !== entry)].slice(0, 200);
            // Persist
            try {
                mkdirSync(join(homedir(), '.cray'), { recursive: true, mode: 0o700 });
                writeFileSync(historyPath, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
            }
            catch { /* non-fatal */ }
            return next;
        });
    }, []);
    return { history, histIdx, draftBeforeNav, push, setHistIdx, setDraftBeforeNav };
}
const ReplScreen = ({ cray, initialPrompt, onForceRefresh }) => {
    // Bumped whenever the terminal is force-refreshed (suggestion box closed).
    // Changing the <Static> key remounts it so Ink re-emits the full static
    // frame from the top after the screen was wiped.
    const [refreshEpoch, setRefreshEpoch] = useState(0);
    const handleForceRefresh = useCallback(() => {
        setRefreshEpoch(e => e + 1);
        onForceRefresh?.();
    }, [onForceRefresh]);
    const [messages, setMessages] = useState([]);
    const [loading, setLoading] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [error, setError] = useState(null);
    const [turns, setTurns] = useState(0);
    const [showWelcome, setShowWelcome] = useState(true);
    const [verifying, setVerifying] = useState(false);
    const verifyingRef = useRef(false);
    verifyingRef.current = verifying;
    // ─── Attachment state ─────────────────────────────────────────────
    const [attachments, setAttachments] = useState([]);
    const attachFile = useCallback((filePath) => {
        try {
            if (!existsSync(filePath))
                return;
            const st = statSync(filePath);
            if (!st.isFile())
                return;
            setAttachments(prev => {
                if (prev.some(a => a.path === filePath))
                    return prev; // dedup
                return [...prev, {
                        path: filePath,
                        mediaType: detectMediaType(filePath),
                        displayName: basename(filePath),
                        size: st.size,
                    }];
            });
        }
        catch { /* skip invalid */ }
    }, []);
    const removeAttachment = useCallback((index) => {
        setAttachments(prev => prev.filter((_, i) => i !== index));
    }, []);
    // ─── History ──────────────────────────────────────────────────────
    const { history, histIdx, draftBeforeNav, push, setHistIdx, setDraftBeforeNav } = useHistory();
    // ─── Permission state ──────────────────────────────────────────────
    const [permissionMode, setPermissionMode] = useState('default');
    const [askState, setAskState] = useState(null);
    // Ref to avoid stale-closure issues during heavy re-rendering (streaming)
    const askStateRef = useRef(askState);
    const loadingRef = useRef(false);
    askStateRef.current = askState;
    // Live streaming state — minimal, no per-token updates to avoid flickering
    const [thinking, setThinking] = useState(false);
    // ─── TodoWrite plan list — show todo items during execution ──
    const [planItems, setPlanItems] = useState(null);
    // Elapsed time for thinking updates naturally via onThinking → setMessages (~250ms).
    // No separate ticker needed — it would only cause unnecessary full-component re-renders.
    // ─── Execution time tracking ────────────────────────────────────
    const executionStartRef = useRef(0);
    // ─── Thinking summary (first sentence extracted, shown before thinking block) ──
    const [thinkingSummary, setThinkingSummary] = useState(null);
    // ─── Diff cache (ref-based to avoid stale closures) ──
    // toolId → tool input (captured at tool_start, read at tool_end)
    const toolInputsRef = useRef(new Map());
    // toolId → DiffResult (generated at tool_end, used at done)
    const diffCacheRef = useRef(new Map());
    // filePath → toolId mapping (so done handler can match diffs to files)
    const fileToolIdRef = useRef(new Map());
    const [diffBlocks, setDiffBlocks] = useState([]);
    // ─── Task done stats (passed to StatusLine for one-line display after completion) ──
    const [doneStats, setDoneStats] = useState(null);
    // ─── Trust dialog at startup ────────────────────────────────────
    const cwd = cray.toolContext?.cwd ?? process.cwd();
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
            const ctx = cray.toolContext;
            if (ctx?.messages?.length) {
                setShowWelcome(false);
                setMessages(ctx.messages);
            }
        }
        catch {
            // Best-effort
        }
    }, [cray]);
    // ─── Plugin manager overlay ────────────────────────────────────
    const [showPluginManager, setShowPluginManager] = useState(false);
    // ─── Side question (/btw) state ──────────────────────────────────
    const [sideQActive, setSideQActive] = useState(false);
    const [sideQResponse, setSideQResponse] = useState(null);
    const [sideQError, setSideQError] = useState(null);
    const [sideQQuestion, setSideQQuestion] = useState('');
    const sideQAbortRef = useRef(null);
    // Historical tool sections: collapsed by default, toggle with 'e'
    const [toolsExpanded, setToolsExpanded] = useState(false);
    // Thinking blocks: collapsed by default, toggle with 'o'
    const [thinkingExpanded, setThinkingExpanded] = useState(false);
    // Diff blocks in summary: collapsed by default, toggle with 'o'
    const [diffsExpanded, setDiffsExpanded] = useState(false);
    const [toolProgresses, setToolProgresses] = useState(new Map());
    const [taskSummary, setTaskSummary] = useState(null);
    const taskSummaryRef = useRef(taskSummary);
    useEffect(() => { taskSummaryRef.current = taskSummary; }, [taskSummary]);
    /** Previous task summary, folded into a collapsed line during the next query */
    const prevTaskSummaryRef = useRef(null);
    const abortRef = useRef(null);
    const messagesRef = useRef([]);
    messagesRef.current = messages;
    /**
     * Streaming text buffer — accumulated during onText, displayed in dynamic
     * zone.  At done, it goes null and the real assistant message enters Static.
     */
    const [streamingText, setStreamingText] = useState(null);
    const streamTextRef = useRef('');
    /** Throttle timer for streaming text — limits re-render rate during rapid output */
    const streamThrottleRef = useRef(null);
    /**
     * Tool progress buffer — batched updates to avoid flickering from rapid
     * tool_start/tool_end events.  Changes go to the ref immediately but only
     * flush to React state every ~250ms via throttle.
     */
    const toolProgressBufRef = useRef(new Map());
    const toolProgressThrottleRef = useRef(null);
    const flushToolProgress = useCallback(() => {
        if (toolProgressThrottleRef.current) {
            clearTimeout(toolProgressThrottleRef.current);
            toolProgressThrottleRef.current = null;
        }
        setToolProgresses(new Map(toolProgressBufRef.current));
    }, []);
    const touchedFilesRef = useRef(new Map());
    const thinkingStartRef = useRef(0); // Track when thinking started (ms)
    const thinkingElapsedRef = useRef(0); // Total elapsed (ms) from thinking_done
    const lastThinkingUpdateRef = useRef(0); // Throttle for live thinking updates
    const { exit } = useApp();
    const handleCancel = useCallback(() => {
        if (!loadingRef.current || cancelling)
            return;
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
                const cwd = cray.toolContext?.cwd ?? process.cwd();
                saveLastSessionSync({ sessionId: sId, cwd, updatedAt: new Date().toISOString() });
            }
        }
        catch { /* best-effort */ }
        process.exit(0);
    }, [cray]);
    // ─── Side question (/btw) submission ─────────────────────────────
    const submitSideQuestion = useCallback(async (question) => {
        if (!question.trim() || sideQActive)
            return;
        setSideQActive(true);
        setSideQResponse(null);
        setSideQError(null);
        setSideQQuestion(question);
        const ctx = cray.toolContext;
        if (!ctx) {
            setSideQError('Context not initialized');
            setSideQActive(false);
            return;
        }
        // Build cache-safe params from current context
        const systemPrompt = ctx.systemPromptParts?.join('\n') ?? '';
        const userContext = `Working directory: ${ctx.cwd}\nDate: ${new Date().toISOString().split('T')[0]}`;
        const systemContext = `Platform: ${process.platform}`;
        const cacheSafeParams = {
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
        }
        catch (err) {
            setSideQError(err.message || 'Side question failed');
        }
        finally {
            setSideQActive(false);
        }
    }, [cray, sideQActive]);
    // Dismiss side question result
    const dismissSideQuestion = useCallback(() => {
        setSideQResponse(null);
        setSideQError(null);
        setSideQQuestion('');
    }, []);
    const sendMessage = useCallback(async (userInput) => {
        if (loadingRef.current || (!userInput.trim() && attachments.length === 0))
            return;
        if (userInput.trim())
            push(userInput);
        setShowWelcome(false);
        loadingRef.current = true;
        executionStartRef.current = Date.now();
        setLoading(true);
        setCancelling(false);
        setVerifying(false);
        setError(null);
        setThinking(false);
        setThinkingSummary(null);
        setStreamingText(null);
        streamTextRef.current = '';
        setToolProgresses(new Map());
        setPlanItems(null);
        // Fold the previous task summary — save to ref before clearing
        if (taskSummaryRef.current)
            prevTaskSummaryRef.current = taskSummaryRef.current;
        setTaskSummary(null);
        setDiffBlocks([]);
        setDiffsExpanded(false);
        toolInputsRef.current = new Map();
        diffCacheRef.current = new Map();
        fileToolIdRef.current = new Map();
        // Build user message content: text + image blocks
        const currentAtts = [...attachments];
        setAttachments([]); // clear after capturing
        let userContent = userInput;
        if (currentAtts.length > 0) {
            const blocks = [];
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
                        });
                        continue;
                    }
                    catch { /* fall through to text */ }
                }
                // Non-image file: read as text attachment with full path
                try {
                    const content = readFileSync(att.path, 'utf-8');
                    blocks.push({ type: 'text', text: `\n--- File: ${att.path} ---\n${content}\n--- End ${att.displayName} ---\n` });
                }
                catch {
                    blocks.push({ type: 'text', text: `\n[Failed to load: ${att.path}]` });
                }
            }
            userContent = blocks;
        }
        const userMsg = { role: 'user', id: `u-${Date.now()}`, timestamp: Date.now(), content: userContent };
        setMessages((prev) => [...prev, userMsg]);
        // Persist user message immediately
        const sId = getCurrentSessionId();
        if (sId) {
            recordMessages(cray.toolContext?.cwd ?? process.cwd(), sId, [userMsg]);
        }
        const ctx = cray.toolContext;
        if (!ctx) {
            setError('Context not initialized');
            setLoading(false);
            return;
        }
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
            return new Promise((resolve) => {
                setAskState({ toolName, message, resolve });
            });
        });
        // Streaming callbacks — show progress in real-time
        let thinkingStarted = false;
        let thinkingAccum = '';
        thinkingStartRef.current = 0;
        thinkingElapsedRef.current = 0;
        const cbs = {
            onThinking(text, _turn) {
                setThinking(true);
                if (!thinkingStartRef.current)
                    thinkingStartRef.current = Date.now();
                thinkingAccum += text;
                if (!thinkingStarted && thinkingAccum.trim()) {
                    thinkingStarted = true;
                    const thinkingId = `thinking-${_turn}`;
                    const streamingElapsed = thinkingStartRef.current > 0 ? (Date.now() - thinkingStartRef.current) / 1000 : 0;
                    setMessages((prevMsgs) => {
                        if (prevMsgs.some((m) => m.id === thinkingId))
                            return prevMsgs;
                        return [...prevMsgs, {
                                role: 'assistant',
                                id: thinkingId,
                                timestamp: Date.now(),
                                model: '',
                                stopReason: 'end_turn',
                                usage: { inputTokens: 0, outputTokens: 0 },
                                content: [{ type: 'thinking', thinking: thinkingAccum.trim(), signature: '' }],
                                _thinkingStart: thinkingStartRef.current,
                            }];
                    });
                }
                else if (thinkingStarted) {
                    // Throttled update every 250ms for live elapsed time and token count
                    const now = Date.now();
                    if (!lastThinkingUpdateRef.current)
                        lastThinkingUpdateRef.current = now;
                    if (now - lastThinkingUpdateRef.current >= 250) {
                        lastThinkingUpdateRef.current = now;
                        const thinkingId = `thinking-${_turn}`;
                        const streamingElapsed = thinkingStartRef.current > 0 ? (Date.now() - thinkingStartRef.current) / 1000 : 0;
                        setMessages((prevMsgs) => prevMsgs.map((m) => {
                            if (m.id === thinkingId) {
                                return {
                                    ...m,
                                    content: [{ type: 'thinking', thinking: thinkingAccum, signature: '' }],
                                    _thinkingElapsed: streamingElapsed,
                                };
                            }
                            return m;
                        }));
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
            const queryInput = { prompt: userInput, context: ctx, maxTurns: 200 };
            if (currentAtts.length > 0) {
                queryInput.userContent = userContent;
            }
            for await (const event of queryStream(queryInput, cbs)) {
                if (ac.signal.aborted)
                    break;
                onQueryEvent(event);
            }
        }
        catch (err) {
            if (err.name === 'AbortError') {
                setError('Operation cancelled.');
            }
            else {
                setError(err.message);
            }
        }
        finally {
            loadingRef.current = false;
            setLoading(false);
            setCancelling(false);
            setVerifying(false);
            setThinking(false);
            abortRef.current = null;
            setPermissionResolver(null);
        }
    }, [cray, push, permissionMode, attachments]);
    // ─── onQueryEvent: show progress in real-time ──
    const onQueryEvent = useCallback((event) => {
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
                    const todos = event.input?.todos;
                    if (Array.isArray(todos))
                        setPlanItems(todos);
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
                        const cwd = cray.toolContext?.cwd ?? '';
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
                        }
                        else if (event.toolName === 'write' || event.toolName === 'create') {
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
                let diffResult;
                const isEditTool = ['edit', 'modify', 'replace'].includes(event.toolName);
                const isWriteTool = ['write', 'create'].includes(event.toolName);
                let diffFilePath;
                if (!event.isError && (isEditTool || isWriteTool)) {
                    // Read input from the ref (always fresh)
                    const input = toolInputsRef.current.get(event.toolId);
                    if (input) {
                        // Get the file path for display
                        const fp = String(input.file_path ?? '');
                        const fn = fp.split(/[/\\]/).pop() || fp;
                        diffFilePath = fn;
                        if (isEditTool && input.old_string && input.new_string) {
                            diffResult = generateDiff(String(input.old_string), String(input.new_string));
                        }
                        else if (isWriteTool && input.content) {
                            diffResult = writeDiff(String(input.content));
                        }
                        if (diffResult) {
                            diffCacheRef.current.set(event.toolId, diffResult);
                            // ── Push to persistent diffBlocks (NOT cleared on done) ──
                            const op = isWriteTool ? 'write' : 'edit';
                            const entry = { id: `diff-${event.toolId}`, filePath: fn, operation: op, diff: diffResult };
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
                let thinkingSummary;
                if (fullText && fullText.trim()) {
                    const firstLine = fullText.split('\n')[0]?.trim() || '';
                    if (firstLine) {
                        thinkingSummary = firstLine.length > 120 ? firstLine.slice(0, 117) + '...' : firstLine;
                    }
                }
                setMessages((prev) => prev.map((m) => {
                    if (m.id.startsWith('thinking-') && m.role === 'assistant' && m.content?.[0]?.type === 'thinking') {
                        return {
                            ...m,
                            content: [{ type: 'thinking', thinking: fullText, signature: '' }],
                            _thinkingElapsed: event.elapsed,
                            _thinkingSummary: thinkingSummary,
                        };
                    }
                    return m;
                }));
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
                }
                else {
                    setVerifying(false);
                }
                break;
            case 'done': {
                // ── Build task summary from touched files ──
                const touched = touchedFilesRef.current;
                const diffCache = diffCacheRef.current;
                const files = [];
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
                let durationStr;
                const doneEvent = event;
                if (doneEvent.elapsedMs != null) {
                    const totalSec = Math.round(doneEvent.elapsedMs / 1000);
                    if (totalSec >= 60) {
                        const m = Math.floor(totalSec / 60);
                        const s = totalSec % 60;
                        durationStr = `${m}m ${s}s`;
                    }
                    else {
                        durationStr = `${totalSec}s`;
                    }
                }
                else if (executionStartRef.current > 0) {
                    const totalSec = Math.round((Date.now() - executionStartRef.current) / 1000);
                    if (totalSec >= 60) {
                        const m = Math.floor(totalSec / 60);
                        const s = totalSec % 60;
                        durationStr = `${m}m ${s}s`;
                    }
                    else {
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
                    totalTurns: event.totalTurns ?? undefined,
                    totalInputTokens: event.totalInputTokens,
                    totalOutputTokens: event.totalOutputTokens,
                    thinkingElapsed: thoughtFor,
                });
                // Set done stats for StatusLine (elapsed + token count)
                const doneEventAny = event;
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
                    const cleaned = prev.filter((m) => !m.id.startsWith('tool-') && !m.id.startsWith('tr-') && !m.id.startsWith('thinking-'));
                    const ids = new Set(cleaned.map((m) => m.id));
                    return [...cleaned, ...realMsgs.filter((m) => !ids.has(m.id))];
                });
                setTurns(event.totalTurns);
                if (newMsgs.length > 0) {
                    const ctx = cray.toolContext;
                    if (ctx) {
                        const existingIds = new Set(ctx.messages.map((m) => m.id));
                        ctx.messages.push(...newMsgs.filter((m) => !existingIds.has(m.id)));
                    }
                }
                const sid = getCurrentSessionId();
                if (sid && newMsgs.length > 0) {
                    const cwd = cray.toolContext?.cwd ?? process.cwd();
                    recordMessages(cwd, sid, newMsgs);
                }
                // Persist last-session pointer so next startup auto-resumes
                if (sid) {
                    try {
                        const cwd = cray.toolContext?.cwd ?? process.cwd();
                        saveLastSessionSync({ sessionId: sid, cwd, updatedAt: new Date().toISOString() });
                    }
                    catch { /* best-effort */ }
                }
                break;
            }
            default:
                break;
        }
    }, [cray]);
    // ─── Enter handler for InputArea ─────────────────────────────────
    const handleEnter = useCallback((val) => {
        setShowWelcome(false);
        // Clear side question on any new input
        if (sideQResponse || sideQError)
            dismissSideQuestion();
        // /btw
        if (isBtwInput(val)) {
            const question = extractBtwQuestion(val);
            if (question) {
                push(val);
                submitSideQuestion(question);
            }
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
                const cwd = cray.toolContext?.cwd ?? process.cwd();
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
            if (val === '/exit' || val === '/quit' || val === '/q') {
                handleForceExit();
                return;
            }
            cray.executeCommand(val).then((r) => {
                if (r.message)
                    setMessages((p) => [...p, { role: 'system', id: `sys-${Date.now()}`, timestamp: Date.now(), content: r.message }]);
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
    const staticItemKeys = useMemo(() => [
        ...(showWelcome ? ['cray-logo-header'] : []),
        ...messages.filter(m => !m.id.startsWith('thinking-')).map(m => m.id),
    ], [messages, showWelcome]);
    const thinkingMsgs = useMemo(() => messages.filter(m => m.id.startsWith('thinking-')), [messages]);
    // ─── Trust guard: render ONLY the dialog until confirmed ──────
    if (!trustConfirmed) {
        if (trustChecking) {
            return (_jsxs(Box, { flexDirection: "column", padding: 1, children: [_jsx(Text, { color: "#6C5CE7", children: WELCOME_MESSAGE }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "  Initializing..." }) })] }));
        }
        return (_jsx(TrustDialog, { cwd: cwd, onAccept: () => { trustDirectory(cwd); setTrustConfirmed(true); }, onReject: () => { cray.shutdown().then(() => exit()); } }));
    }
    return (_jsxs(Box, { flexDirection: "column", padding: 1, children: [_jsx(Static, { items: staticItemKeys, children: (key) => {
                    if (key === 'cray-logo-header') {
                        return (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [_jsx(Text, { color: "#6C5CE7", children: WELCOME_MESSAGE }), _jsx(Box, { width: contentWidth, overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: '─'.repeat(Math.max(4, contentWidth)) }) })] }, "cray-logo-header"));
                    }
                    const msg = messages.find(m => m.id === key);
                    if (!msg)
                        return null;
                    // Skip empty assistant messages (all tool_use/thinking blocks hidden in compact mode)
                    // and tool_result-only user messages — they'd produce blank lines from empty wrappers.
                    const isToolResultMsg = msg.role === 'user' && Array.isArray(msg.content) && msg.content[0]?.type === 'tool_result';
                    const hasUserText = msg.role === 'user' && !isToolResultMsg && (typeof msg.content === 'string'
                        ? msg.content.trim().length > 0
                        : msg.content.some((c) => c.type === 'text' && String(c.text ?? '').trim()));
                    const assistantContent = msg.role === 'assistant'
                        ? renderAssistantContent(msg.content, msg, thinkingExpanded, true)
                        : null;
                    const hasAssistantContent = assistantContent && assistantContent.some(Boolean);
                    if ((msg.role === 'assistant' && !hasAssistantContent) || (isToolResultMsg && !hasUserText))
                        return null;
                    return (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [msg.role === 'user' && (_jsxs(Box, { flexDirection: "column", width: 76, children: [_jsx(Text, { bold: true, color: "#A29BFE", wrap: "wrap", children: typeof msg.content === 'string'
                                            ? msg.content
                                            : msg.content.filter((c) => c.type === 'text').map((c) => c.text).join('') }), Array.isArray(msg.content) && msg.content.filter(c => c.type === 'image').length > 0 && (_jsx(Box, { marginTop: 1, children: _jsxs(Text, { color: "#00B894", children: ["\uD83D\uDCF7 ", msg.content.filter(c => c.type === 'image').length, " image(s) attached"] }) }))] })), hasAssistantContent && (_jsx(_Fragment, { children: assistantContent })), msg.role === 'user' && Array.isArray(msg.content) && msg.content[0]?.type === 'tool_result' &&
                                _jsx(Box, { marginLeft: 2, children: renderToolResult(msg.content) }), msg.role === 'system' && (_jsx(Box, { marginBottom: 1, children: _jsx(Text, { dimColor: true, children: typeof msg.content === 'string' ? msg.content : '[system]' }) })), msg.role === 'assistant' && msg.model && msg.timestamp && thinkingExpanded && (_jsx(Box, { flexDirection: "row", justifyContent: "flex-end", marginTop: 1, children: _jsxs(Text, { color: CRAY_THEME.dimmed, children: [msg.model.split('-').slice(1).join('-'), " \u00B7 ", new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })] }) }))] }, key));
                } }, `static-${refreshEpoch}`), error && _jsx(Box, { marginY: 1, children: _jsxs(Text, { color: "#E17055", bold: true, children: ["Error: ", error] }) }), (sideQResponse || sideQError) && (_jsxs(Box, { flexDirection: "column", marginBottom: 1, borderStyle: "single", borderColor: "#FDCB6E", paddingLeft: 1, paddingRight: 1, children: [_jsxs(Box, { children: [_jsx(Text, { bold: true, color: "#FDCB6E", children: "/btw " }), _jsx(Text, { dimColor: true, children: sideQQuestion })] }), sideQError ? (_jsx(Box, { children: _jsxs(Text, { color: "#E17055", children: ["Error: ", sideQError] }) })) : (_jsx(Box, { children: _jsx(Text, { color: "#00B894", children: sideQResponse }) })), _jsx(Box, { children: _jsx(Text, { dimColor: true, children: "Esc to dismiss" }) })] })), sideQActive && (_jsx(Box, { marginBottom: 1, children: _jsxs(Text, { color: "#FDCB6E", children: ["  /btw", sideQQuestion ? ` ${sideQQuestion}` : '', " \u2014 answering\u2026"] }) })), showPluginManager && (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: _jsx(PluginManager, { onDone: () => setShowPluginManager(false) }) })), toolProgresses.size > 0 && (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: Array.from(toolProgresses.values()).slice(-20).map((tp, i) => (_jsx(ToolCallBlock, { toolName: tp.name, input: tp.input, status: tp.status, label: tp.label, diff: tp.diff }, i))) })), _jsx(ThinkingSpinner, { visible: thinking && loading }), thinkingMsgs.map(msg => (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: renderAssistantContent(msg.content, msg, thinkingExpanded) }, msg.id))), planItems && planItems.length > 0 && loading && (_jsx(Box, { flexDirection: "column", marginBottom: 1, marginLeft: 2, children: planItems.map((item, i) => {
                    const isDone = item.status === 'completed';
                    const isInProgress = item.status === 'in_progress';
                    return (_jsxs(Box, { children: [_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: isDone ? '#00B894' : isInProgress ? '#6C5CE7' : '#636e72', children: isDone ? '✔' : isInProgress ? '⠋' : '○' }) }), _jsx(Text, { dimColor: !isInProgress && !isDone, color: isDone ? '#00B894' : isInProgress ? '#6C5CE7' : undefined, strikethrough: isDone, children: item.content || item.name || '' }), isInProgress && _jsx(Text, { color: "#6C5CE7", children: " \u2026" })] }, i));
                }) })), streamingText && !verifying && (_jsxs(Box, { flexDirection: "row", marginBottom: 1, children: [_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Text, { children: streamingText })] })), diffBlocks.length > 0 && !(taskSummary && !loading) && (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: diffBlocks.slice(-8).map((db) => (_jsx(DiffBlock, { diff: db.diff, filePath: db.filePath, operation: db.operation, terminalWidth: contentWidth, expanded: diffsExpanded }, db.id))) })), askState && (_jsx(PermissionPrompt, { toolName: askState.toolName, message: askState.message })), prevTaskSummaryRef.current?.description && (_jsx(Box, { children: _jsxs(Text, { dimColor: true, italic: true, children: [prevTaskSummaryRef.current.description, prevTaskSummaryRef.current.duration ? `  (${prevTaskSummaryRef.current.duration})` : ''] }) })), taskSummary && !loading && (_jsx(TaskSummary, { data: taskSummary, terminalWidth: contentWidth, diffsExpanded: diffsExpanded })), _jsx(StatusLine, { loading: loading, verifying: verifying, cancelling: cancelling, doneStats: doneStats }), _jsx(InputArea, { loadingRef: loadingRef, askStateRef: askStateRef, setAskState: (v) => setAskState(v), onEnter: handleEnter, onEscape: handleCancel, onCancel: handleCancel, onToggleTools: () => setToolsExpanded(p => !p), onToggleThinking: () => {
                    setThinkingExpanded(p => !p);
                    setDiffsExpanded(p => !p);
                }, onTogglePermission: () => setPermissionMode(prev => nextPermissionMode(prev)), onSideQuestion: (val) => { push(val); submitSideQuestion(extractBtwQuestion(val) || ''); }, onForceExit: handleForceExit, onSuggestionsClosed: handleForceRefresh, permissionMode: permissionMode, history: history, histIdx: histIdx, draftBeforeNav: draftBeforeNav, setHistIdx: setHistIdx, setDraftBeforeNav: setDraftBeforeNav, attachments: attachments, onAttach: attachFile, onRemoveAttachment: removeAttachment })] }));
};
/**
 * Render assistant message content blocks in Claude Code style:
 *   ● text…                    (text block with ● prefix + Markdown)
 *   ∴ Thinking  (o to expand)  (thinking block, collapsed by default)
 *   ● ToolName (args…)          (tool call one-liner)
 */
/** Get human-readable tool call display label from tool name + input */
function getToolDisplayName(name, input) {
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
            const count = input?.todos?.length ?? 0;
            return `${count} items`;
        }
        case 'ask_user':
        case 'ask': {
            const count = input?.questions?.length ?? 0;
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
function renderAssistantContent(content, msg, thinkingExpanded, hideExtras) {
    const blocks = Array.isArray(content) ? content : [];
    const nodes = [];
    for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (b.type === 'thinking') {
            // In compact mode (static history, not expanded), hide thinking blocks.
            // Press Ctrl+O to expand and reveal them.
            if (hideExtras && !thinkingExpanded)
                continue;
            const msgElapsed = msg._thinkingElapsed;
            const thinkingSummary = msg._thinkingSummary;
            // Elapsed is computed in onThinking callback and stored on the message.
            // NO Date.now() here — it would change on every render, defeating React.memo.
            // Show thinking summary before the thinking block (Claude Code style)
            if (thinkingSummary) {
                nodes.push(_jsxs(Box, { flexDirection: "row", marginBottom: 1, children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Text, { dimColor: true, italic: true, children: thinkingSummary }) })] }, `ts-${i}`));
            }
            nodes.push(_jsx(ThinkingBlock, { thinking: b.thinking ?? '', expanded: thinkingExpanded, elapsed: msgElapsed }, `t-${i}`));
            continue;
        }
        if (b.type === 'text') {
            const text = b.text?.trim();
            if (!text)
                continue;
            // Skip verification/status placeholders — they're noise in the final output
            if (/^Verification\s*(completed|complete|done|passed|ok)\.?$/i.test(text))
                continue;
            nodes.push(_jsxs(Box, { flexDirection: "row", children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Markdown, { children: text }) })] }, `x-${i}`));
            continue;
        }
        if (b.type === 'tool_use') {
            // Hide tool execution records in compact mode.
            // Press Ctrl+O to expand and reveal them.
            if (hideExtras && !thinkingExpanded)
                continue;
            const status = msg._toolStatus || 'done';
            const label = msg._toolLabel || getToolDisplayName(b.name, b.input) || b.name;
            nodes.push(_jsx(ToolCallBlock, { toolName: b.name, input: b.input, status: status, label: label }, `tu-${i}`));
            continue;
        }
    }
    return nodes;
}
/**
 * Render tool_result user messages. Only show on error — normal results are noise.
 */
function renderToolResult(content) {
    const blocks = Array.isArray(content) ? content : [];
    if (blocks.length === 0)
        return null;
    const tr = blocks[0];
    if (tr?.type !== 'tool_result')
        return null;
    // Only show error results
    if (!tr.is_error)
        return null;
    const resultText = typeof tr.content === 'string'
        ? tr.content
        : Array.isArray(tr.content)
            ? tr.content.map((c) => c.text ?? '').join('')
            : '';
    if (!resultText)
        return null;
    return (_jsx(Box, { marginLeft: 4, children: _jsx(Text, { color: CRAY_THEME.error, children: resultText.slice(0, 120).replace(/\n/g, ' ') }) }));
}
// ─── Extract image path from clipboard paste data ────────────────────
function extractPastedImage(input) {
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
        }
        catch {
            return null;
        }
    }
    return null;
}
export default ReplScreen;
export function mountReplScreen(cray, initialPrompt) {
    // `clear` (Ink's erase-tracker reset) only exists after render() returns, so
    // capture it in a closure the component can reach via onForceRefresh.
    let inkClear = null;
    const { unmount, clear } = render(React.createElement(ReplScreen, {
        cray,
        initialPrompt,
        onForceRefresh: () => {
            try {
                inkClear?.();
                // Wipe the screen and home the cursor. The component's refreshEpoch
                // bump remounts <Static>, so Ink re-emits the full static + dynamic
                // frame from the top — scrubbing any residual from the erase path.
                globalThis.process?.stdout?.write('\x1b[2J\x1b[3J\x1b[H');
            }
            catch { /* ignore */ }
        },
    }), { exitOnCtrlC: false });
    inkClear = clear;
    return { unmount };
}
//# sourceMappingURL=ReplScreen.js.map