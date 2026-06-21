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
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { render, Text, Box, useInput, useApp, Static, useStdout } from 'ink';
import { existsSync, readFileSync, mkdirSync, writeFileSync, statSync, realpathSync } from 'fs';
import { join, basename, resolve, sep } from 'path';
import { homedir } from 'os';
import { ThinkingBlock } from '../components/ThinkingBlock.js';
import { ToolCallBlock, tickSpinner } from '../components/ToolCallBlock.js';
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
const InputArea = ({ loadingRef, askStateRef, onEnter, onEscape, onCancel, onSideQuestion, setAskState, onToggleTools, onToggleThinking, onTogglePermission, onForceExit, attachments, onAttach, onRemoveAttachment, permissionMode, history, histIdx, draftBeforeNav, setHistIdx, setDraftBeforeNav }) => {
    const cmds = useRef(getAllCommands());
    const inputWidth = useTerminalWidth() - 2; // Account for root padding
    // ─── Mutable ref for input state — ALWAYS reads latest, no stale closure ──
    const stateRef = useRef({ val: '', cursor: 0 });
    const [, forceRender] = useState(0);
    const { val, cursor } = stateRef.current;
    // ─── Debounced suggestions: only recompute 100ms after typing stops ──
    const [suggestions, setSuggestions] = useState([]);
    const [selIdx, setSelIdx] = useState(-1);
    const debounceRef = useRef();
    useEffect(() => {
        clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
            let items;
            if (val === '/')
                items = cmds.current.filter(c => c.userInvocable).map(c => c.name);
            else if (val.startsWith('/') && !val.includes(' ')) {
                const partial = val.slice(1);
                items = cmds.current.filter(c => c.userInvocable && c.name.startsWith(partial)).map(c => c.name);
            }
            else
                items = [];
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
        const loading = loadingRef.current;
        const s = stateRef.current; // always the latest
        // Escape — clear input or cancel
        if (key.escape) {
            if (suggestions.length > 0) {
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
                // Restore draft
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
        // During loading: slash commands and /btw are dispatched immediately
        if (loading) {
            if (key.return) {
                if (s.val.trim() && s.val.trim().startsWith('/')) {
                    // All slash commands work during loading — dispatch to onEnter
                    const cmd = s.val.trim();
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
                const candidate = s.val + input;
                if (candidate.startsWith('/')) {
                    s.val = candidate;
                    s.cursor = candidate.length;
                    forceRender(n => n + 1);
                }
                return;
            }
            return;
        }
        // Enter
        if (key.return) {
            if (suggestions.length > 0 && selIdx >= 0) {
                const line = s.val.trim();
                const exactMatch = line.startsWith('/') && cmds.current.some(cmd => cmd.userInvocable && `/${cmd.name}` === line);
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
            const trimmed = s.val.trim();
            if (trimmed) {
                onEnter(trimmed);
                s.val = '';
                s.cursor = 0;
                setHistIdx(-1);
                forceRender(n => n + 1);
            }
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
        // Backspace / Delete — unified to handle Windows terminals where Backspace
        // sends Delete sequence (\x1b[3~) instead of \x7f, causing Ink to set
        // key.delete=true instead of key.backspace=true for the physical Backspace key.
        if (key.backspace || key.delete) {
            if (key.delete && s.cursor === 0) {
                // At position 0 with explicit Delete key — delete forward
                if (s.cursor < s.val.length) {
                    s.val = s.val.slice(0, s.cursor) + s.val.slice(s.cursor + 1);
                    forceRender(n => n + 1);
                }
            }
            else if (s.cursor > 0) {
                // Default: delete character before cursor (backspace behavior)
                // Handles both actual Backspace and Windows-mapped Backspace->Delete
                s.val = s.val.slice(0, s.cursor - 1) + s.val.slice(s.cursor);
                s.cursor--;
                forceRender(n => n + 1);
            }
            else if (s.val.length === 0 && attachments.length > 0) {
                // Empty input + attachments: remove the last attachment
                onRemoveAttachment(attachments.length - 1);
            }
            return;
        }
        // Toggle collapsed tool sections
        if (input === 'e' && !loading && s.val === '') {
            onToggleTools();
            return;
        }
        // Toggle thinking blocks
        if (input === 'o' && !loading && s.val === '') {
            onToggleThinking();
            return;
        }
        // Open file dialog (press + with empty input)
        if (input === '+' && !loading && s.val === '') {
            try {
                const p = openFileDialog('all');
                if (p)
                    onAttach(p);
            }
            catch { }
            return;
        }
        // Cycle permission mode (press s with empty input)
        if ((input === 's' || input === 'S') && !loading && s.val === '') {
            onTogglePermission();
            return;
        }
        // Normal text input — insert at cursor position (into ref, always latest)
        if (input && !key.ctrl && !key.meta) {
            // If navigating history, typing resets to fresh input state
            if (histIdx !== -1)
                setHistIdx(-1);
            s.val = s.val.slice(0, s.cursor) + input + s.val.slice(s.cursor);
            s.cursor += input.length;
            forceRender(n => n + 1);
            // Auto-detect pasted file paths that point to existing image files.
            // Check the last "word" in the buffer (after a space or the whole string).
            const words = s.val.split(/[\s,;]+/);
            const lastWord = words[words.length - 1];
            if (lastWord && lastWord.length > 3) {
                const imgPath = checkImagePath(lastWord);
                if (imgPath && !attachments.some(a => a.path === imgPath)) {
                    onAttach(imgPath);
                    // Remove the path text from buffer since it's now an attachment
                    const lastIdx = s.val.lastIndexOf(lastWord);
                    if (lastIdx >= 0) {
                        s.val = s.val.slice(0, lastIdx) + s.val.slice(lastIdx + lastWord.length);
                        s.cursor = Math.min(s.cursor, s.val.length);
                    }
                }
            }
        }
    });
    return (_jsxs(Box, { flexDirection: "column", children: [suggestions.length > 0 && (_jsxs(Box, { flexDirection: "column", marginBottom: 1, borderStyle: "round", borderColor: "#636E72", paddingLeft: 1, paddingRight: 1, children: [_jsx(Box, { marginBottom: 1, children: _jsxs(Text, { dimColor: true, bold: true, children: ["Commands (", suggestions.length, ")"] }) }), suggestions.map((name, i) => {
                        const cmd = cmds.current.find(c => c.name === name);
                        const hint = cmd?.argumentHint ? ` ${cmd.argumentHint}` : '';
                        const desc = cmd?.description ?? '';
                        return (_jsxs(Box, { children: [_jsxs(Text, { color: i === selIdx ? '#00B894' : '#A29BFE', bold: true, children: [i === selIdx ? '> ' : '  ', "/", name, hint] }), _jsxs(Text, { dimColor: true, children: ["  \u2014 ", desc] })] }, name));
                    })] })), attachments.length > 0 && (_jsxs(Box, { flexDirection: "column", marginBottom: 1, borderStyle: "round", borderColor: "#FDCB6E", paddingLeft: 1, paddingRight: 1, children: [_jsx(Box, { marginBottom: 1, children: _jsxs(Text, { bold: true, color: "#FDCB6E", children: ["Attachments (", attachments.length, ")"] }) }), attachments.map((att, i) => (_jsxs(Box, { children: [_jsxs(Text, { color: "#00B894", children: ["  \uD83D\uDCCE ", att.displayName] }), _jsxs(Text, { dimColor: true, children: ["  (", (att.size / 1024).toFixed(1), "KB)"] }), _jsx(Text, { color: "#E17055", bold: true, children: "  [x]" }), _jsx(Text, { dimColor: true, children: "  remove" })] }, i)))] })), _jsx(Box, { children: _jsx(Text, { dimColor: true, children: "─".repeat(Math.max(4, inputWidth)) }) }), _jsxs(Box, { children: [_jsxs(Box, { flexGrow: 1, children: [_jsx(Text, { color: "#6C5CE7", bold: true, children: "Cray> " }), val.length === 0 && attachments.length === 0 ? (_jsx(Text, { color: "#636E72", dimColor: true, children: "Type a message\u2026 (Ctrl+E to exit)" })) : (_jsxs(_Fragment, { children: [_jsx(Text, { children: val.slice(0, cursor) }), _jsx(Text, { inverse: true, children: val[cursor] || ' ' }), _jsx(Text, { children: val.slice(cursor + 1) })] }))] }), _jsxs(Text, { dimColor: true, children: ["  ", modeSymbol(permissionMode), " ", modeLabel(permissionMode), " [S]"] })] }), _jsx(Box, { children: _jsx(Text, { dimColor: true, children: "─".repeat(Math.max(4, inputWidth)) }) }), _jsx(Box, { marginTop: 0, children: _jsx(Text, { dimColor: true, children: "  [+] " }) })] }));
};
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
                mkdirSync(join(homedir(), '.cray'), { recursive: true });
                writeFileSync(historyPath, JSON.stringify(next, null, 2), 'utf-8');
            }
            catch { /* non-fatal */ }
            return next;
        });
    }, []);
    return { history, histIdx, draftBeforeNav, push, setHistIdx, setDraftBeforeNav };
}
const ReplScreen = ({ cray, initialPrompt }) => {
    const [messages, setMessages] = useState([]);
    const [loading, setLoading] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [error, setError] = useState(null);
    const [turns, setTurns] = useState(0);
    const [showWelcome, setShowWelcome] = useState(true);
    const [verifying, setVerifying] = useState(false);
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
    const [toolCount, setToolCount] = useState(0);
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
    // ─── Spinner animation — typewriter-style status + braille spinner ──
    const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    const [spinnerTick, setSpinnerTick] = useState(0);
    const idleRef = useRef(true);
    useEffect(() => {
        const active = loading || verifying || cancelling;
        if (!active) {
            idleRef.current = true;
            setSpinnerTick(0);
            return;
        }
        idleRef.current = false;
        const iv = setInterval(() => { setSpinnerTick(t => t + 1); tickSpinner(); }, 100);
        return () => clearInterval(iv);
    }, [loading, verifying, cancelling]);
    // Build the full status text
    const fullStatusText = useMemo(() => {
        if (cancelling)
            return 'Cancelling…';
        if (verifying)
            return 'Verifying…';
        if (!loading)
            return '';
        const tools = toolCount > 0 ? `${toolCount} tools` : '';
        return tools ? `Processing… (${tools})` : 'Processing…';
    }, [loading, verifying, cancelling, toolCount]);
    // Typewriter effect: reveal one more character every 100ms tick, loop back to 0
    const typewriterIdx = idleRef.current || !fullStatusText ? -1 : (spinnerTick % (fullStatusText.length + 10));
    const visibleText = typewriterIdx < 0 ? '' : fullStatusText.slice(0, typewriterIdx + 1);
    const spinner = idleRef.current ? ' ' : SPINNER_FRAMES[spinnerTick % SPINNER_FRAMES.length];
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
    const streamTextsRef = useRef({});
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
        setToolCount(0);
        setThinking(false);
        setThinkingSummary(null);
        setToolProgresses(new Map());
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
                        setMessages((prevMsgs) => prevMsgs.map((m) => {
                            if (m.id === thinkingId) {
                                return {
                                    ...m,
                                    content: [{ type: 'thinking', thinking: thinkingAccum, signature: '' }],
                                };
                            }
                            return m;
                        }));
                    }
                }
            },
            onText(text, _turn) {
                // Accumulate streaming text, add as assistant message every ~200 chars
                const accKey = `stream-text-${_turn}`;
                const prev = streamTextsRef.current[accKey] || '';
                streamTextsRef.current[accKey] = prev + text;
                const accumulated = streamTextsRef.current[accKey];
                if (accumulated.length >= 200 || (text.includes('\n') && accumulated.trim())) {
                    const id = `msg-${accKey}`;
                    setMessages((prevMsgs) => {
                        if (prevMsgs.some((m) => m.id === id))
                            return prevMsgs;
                        return [...prevMsgs, {
                                role: 'assistant',
                                id,
                                timestamp: Date.now(),
                                model: '',
                                stopReason: 'end_turn',
                                usage: { inputTokens: 0, outputTokens: 0 },
                                content: [{ type: 'text', text: accumulated }],
                            }];
                    });
                    delete streamTextsRef.current[accKey];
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
            setToolCount(0);
            abortRef.current = null;
            setPermissionResolver(null);
        }
    }, [cray, push, permissionMode, attachments]);
    // ─── onQueryEvent: show progress in real-time ──
    const onQueryEvent = useCallback((event) => {
        switch (event.type) {
            case 'tool_start': {
                setToolCount((prev) => prev + 1);
                const label = getToolDisplayName(event.toolName, event.input);
                setToolProgresses((prev) => {
                    const next = new Map(prev);
                    next.set(event.toolId, { name: event.toolName, input: event.input, label, status: 'running' });
                    return next;
                });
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
                setToolProgresses((prev) => {
                    const next = new Map(prev);
                    const tp = next.get(event.toolId);
                    if (tp) {
                        next.set(event.toolId, { ...tp, status: event.isError ? 'error' : 'done', diff: diffResult });
                    }
                    return next;
                });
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
                        : 'Analysis complete',
                    duration: durationStr,
                    totalTurns: event.totalTurns ?? undefined,
                    thinkingElapsed: thoughtFor,
                });
                touchedFilesRef.current = new Map();
                // Flush any short streaming text not yet displayed (<200 chars threshold in onText)
                const flushKeys = Object.keys(streamTextsRef.current);
                if (flushKeys.length > 0) {
                    setMessages((prev) => {
                        let updated = [...prev];
                        for (const k of flushKeys) {
                            const text = streamTextsRef.current[k]?.trim();
                            if (text) {
                                const exists = updated.some((m) => m.id === `msg-stream-text-final-${k}`);
                                if (!exists) {
                                    updated.push({
                                        role: 'assistant',
                                        id: `msg-stream-text-final-${k}`,
                                        timestamp: Date.now(),
                                        model: '',
                                        stopReason: 'end_turn',
                                        usage: { inputTokens: 0, outputTokens: 0 },
                                        content: [{ type: 'text', text }],
                                    });
                                }
                            }
                            delete streamTextsRef.current[k];
                        }
                        return updated;
                    });
                }
                // Clear all live tool progress
                setToolProgresses(new Map());
                const newMsgs = event.messages;
                const realMsgs = newMsgs.filter((m) => m.role === 'assistant' || m.role === 'user');
                setMessages((prev) => {
                    const cleaned = prev.filter((m) => !m.id.startsWith('tool-') && !m.id.startsWith('tr-') && !m.id.startsWith('msg-stream-text-') && !m.id.startsWith('thinking-') && !m.id.startsWith('msg-stream-text-final-'));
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
        if (val.startsWith('/')) {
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
    const staticItemKeys = useMemo(() => ['cray-logo-header', ...messages.filter(m => !m.id.startsWith('thinking-')).map(m => m.id)], [messages]);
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
                        return (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [_jsx(Text, { color: "#6C5CE7", children: WELCOME_MESSAGE }), _jsx(Box, { children: _jsx(Text, { dimColor: true, children: "─".repeat(Math.max(4, contentWidth)) }) })] }, "cray-logo-header"));
                    }
                    const msg = messages.find(m => m.id === key);
                    if (!msg)
                        return null;
                    return (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [msg.role === 'user' && (_jsxs(Box, { flexDirection: "column", width: 76, children: [_jsx(Text, { bold: true, color: "#A29BFE", wrap: "wrap", children: typeof msg.content === 'string'
                                            ? msg.content
                                            : msg.content.filter((c) => c.type === 'text').map((c) => c.text).join('') }), Array.isArray(msg.content) && msg.content.filter(c => c.type === 'image').length > 0 && (_jsx(Box, { marginTop: 1, children: _jsxs(Text, { color: "#00B894", children: ["\uD83D\uDCF7 ", msg.content.filter(c => c.type === 'image').length, " image(s) attached"] }) }))] })), msg.role === 'assistant' &&
                                _jsx(_Fragment, { children: renderAssistantContent(msg.content, msg, thinkingExpanded) }), msg.role === 'user' && Array.isArray(msg.content) && msg.content[0]?.type === 'tool_result' &&
                                _jsx(Box, { marginLeft: 2, children: renderToolResult(msg.content) }), msg.role === 'system' && (_jsx(Box, { marginBottom: 1, children: _jsx(Text, { dimColor: true, children: typeof msg.content === 'string' ? msg.content : '[system]' }) })), msg.role === 'assistant' && msg.model && msg.timestamp && (_jsx(Box, { flexDirection: "row", justifyContent: "flex-end", marginTop: 1, children: _jsxs(Text, { color: CRAY_THEME.dimmed, children: [msg.model.split('-').slice(1).join('-'), " \u00B7 ", new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })] }) }))] }, key));
                } }), error && _jsx(Box, { marginY: 1, children: _jsxs(Text, { color: "#E17055", bold: true, children: ["Error: ", error] }) }), (sideQResponse || sideQError) && (_jsxs(Box, { flexDirection: "column", marginBottom: 1, borderStyle: "single", borderColor: "#FDCB6E", paddingLeft: 1, paddingRight: 1, children: [_jsxs(Box, { children: [_jsx(Text, { bold: true, color: "#FDCB6E", children: "/btw " }), _jsx(Text, { dimColor: true, children: sideQQuestion })] }), sideQError ? (_jsx(Box, { children: _jsxs(Text, { color: "#E17055", children: ["Error: ", sideQError] }) })) : (_jsx(Box, { children: _jsx(Text, { color: "#00B894", children: sideQResponse }) })), _jsx(Box, { children: _jsx(Text, { dimColor: true, children: "Esc to dismiss" }) })] })), sideQActive && (_jsx(Box, { marginBottom: 1, children: _jsxs(Text, { color: "#FDCB6E", children: ["  /btw", sideQQuestion ? ` ${sideQQuestion}` : '', " \u2014 answering\u2026"] }) })), showPluginManager && (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: _jsx(PluginManager, { onDone: () => setShowPluginManager(false) }) })), toolProgresses.size > 0 && (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: Array.from(toolProgresses.values()).map((tp, i) => (_jsx(ToolCallBlock, { toolName: tp.name, input: tp.input, status: tp.status, label: tp.label, diff: tp.diff }, i))) })), thinkingMsgs.map(msg => (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: renderAssistantContent(msg.content, msg, thinkingExpanded) }, msg.id))), diffBlocks.length > 0 && !(taskSummary && !loading) && (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: diffBlocks.map((db) => (_jsx(DiffBlock, { diff: db.diff, filePath: db.filePath, operation: db.operation, terminalWidth: contentWidth, expanded: diffsExpanded }, db.id))) })), askState && (_jsx(PermissionPrompt, { toolName: askState.toolName, message: askState.message })), prevTaskSummaryRef.current && (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [_jsxs(Box, { marginLeft: 2, marginBottom: 1, children: [_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: CRAY_THEME.success, children: BLACK_CIRCLE }) }), _jsxs(Text, { dimColor: true, italic: true, children: [prevTaskSummaryRef.current.description || 'Analysis complete', prevTaskSummaryRef.current.duration ? `  (${prevTaskSummaryRef.current.duration})` : ''] })] }), _jsx(Box, { marginLeft: 2, marginBottom: 1, children: _jsx(Text, { dimColor: true, children: '─'.repeat(Math.max(4, contentWidth)) }) })] })), taskSummary && !loading && (_jsx(TaskSummary, { data: taskSummary, terminalWidth: contentWidth, diffsExpanded: diffsExpanded })), _jsx(Box, { height: 1, children: _jsx(Text, { color: "#6C5CE7", children: loading || verifying || cancelling ? `${spinner} ${visibleText}` : ' ' }) }), _jsx(InputArea, { loadingRef: loadingRef, askStateRef: askStateRef, setAskState: (v) => setAskState(v), onEnter: handleEnter, onEscape: handleCancel, onCancel: handleCancel, onToggleTools: () => setToolsExpanded(p => !p), onToggleThinking: () => {
                    setThinkingExpanded(p => !p);
                    setDiffsExpanded(p => !p);
                }, onTogglePermission: () => setPermissionMode(prev => nextPermissionMode(prev)), onSideQuestion: (val) => { push(val); submitSideQuestion(extractBtwQuestion(val) || ''); }, onForceExit: handleForceExit, permissionMode: permissionMode, history: history, histIdx: histIdx, draftBeforeNav: draftBeforeNav, setHistIdx: setHistIdx, setDraftBeforeNav: setDraftBeforeNav, attachments: attachments, onAttach: attachFile, onRemoveAttachment: removeAttachment })] }));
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
            return fp.split(/[/\\\\]/).pop() || 'file';
        }
        case 'write': {
            const fp = String(input?.file_path ?? '');
            return fp.split(/[/\\\\]/).pop() || 'file';
        }
        case 'edit': {
            const fp = String(input?.file_path ?? '');
            const fn = fp.split(/[/\\\\]/).pop() || 'file';
            const old = String(input?.old_string ?? '').replace(/\n/g, ' ').slice(0, 30);
            return old ? `${fn}: "${old}"` : fn;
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
function renderAssistantContent(content, msg, thinkingExpanded) {
    const blocks = Array.isArray(content) ? content : [];
    const nodes = [];
    for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (b.type === 'thinking') {
            const msgElapsed = msg._thinkingElapsed;
            const thinkingSummary = msg._thinkingSummary;
            let elapsed;
            if (msgElapsed != null) {
                elapsed = msgElapsed;
            }
            else if (msg._thinkingStart) {
                elapsed = (Date.now() - msg._thinkingStart) / 1000;
            }
            // Show thinking summary before the thinking block (Claude Code style)
            if (thinkingSummary) {
                nodes.push(_jsxs(Box, { flexDirection: "row", marginBottom: 1, children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Text, { dimColor: true, italic: true, children: thinkingSummary }) })] }, `ts-${i}`));
            }
            nodes.push(_jsx(ThinkingBlock, { thinking: b.thinking ?? '', expanded: thinkingExpanded, elapsed: elapsed }, `t-${i}`));
            continue;
        }
        if (b.type === 'text') {
            const text = b.text?.trim();
            if (!text)
                continue;
            // Skip empty/placeholder text like "(Verification completed…)" — they're noise
            if (text === 'Verification completed.' || text === 'Verification complete')
                continue;
            nodes.push(_jsxs(Box, { flexDirection: "row", children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Markdown, { children: text }) })] }, `x-${i}`));
            continue;
        }
        if (b.type === 'tool_use') {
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
    const { unmount } = render(React.createElement(ReplScreen, { cray, initialPrompt }), { exitOnCtrlC: false });
    return { unmount };
}
//# sourceMappingURL=ReplScreen.js.map