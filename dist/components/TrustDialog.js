import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * TrustDialog — Working directory trust confirmation.
 *
 * Mirrors Claude Code's TrustDialog: on first launch in a directory,
 * asks the user to confirm they trust this folder before the agent is
 * allowed to read, edit, or execute files within it.
 *
 * Trust is persisted to ~/.cray/trusted_projects.json.
 */
import { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir as osHomedir } from 'os';
import { WELCOME_MESSAGE } from '../branding/logo.js';
// ─── Trust persistence ───────────────────────────────────────────────
const TRUST_FILE = join(osHomedir(), '.cray', 'trusted_projects.json');
function normalizeDir(dir) {
    return dir
        .replace(/\\/g, '/') // Windows backslash → forward slash
        .replace(/\/$/, '') // Strip trailing slash
        .replace(/\/+/g, '/'); // Collapse multiple slashes
}
export function isDirectoryTrusted(dir) {
    try {
        if (existsSync(TRUST_FILE)) {
            const trusted = JSON.parse(readFileSync(TRUST_FILE, 'utf-8'));
            const needle = normalizeDir(dir);
            return trusted.some(d => normalizeDir(d) === needle);
        }
    }
    catch { /* disk error = not trusted */ }
    return false;
}
export function trustDirectory(dir) {
    const normalized = normalizeDir(dir);
    const dirs = new Set();
    try {
        if (existsSync(TRUST_FILE)) {
            for (const d of JSON.parse(readFileSync(TRUST_FILE, 'utf-8'))) {
                dirs.add(normalizeDir(d));
            }
        }
    }
    catch { /* start fresh */ }
    dirs.add(normalized);
    mkdirSync(join(osHomedir(), '.cray'), { recursive: true, mode: 0o700 });
    writeFileSync(TRUST_FILE, JSON.stringify([...dirs], null, 2), { encoding: 'utf-8', mode: 0o600 });
}
export const TrustDialog = ({ cwd, onAccept, onReject }) => {
    const [selected, setSelected] = useState(0); // 0 = "Yes", 1 = "No"
    const isHomeDir = cwd.replace(/\\/g, '/') === osHomedir().replace(/\\/g, '/');
    useInput((input, key) => {
        if (key.upArrow || key.downArrow || key.tab) {
            setSelected(prev => prev === 0 ? 1 : 0);
            return;
        }
        if (key.return) {
            if (selected === 0)
                onAccept();
            else
                onReject();
            return;
        }
        if (input.toLowerCase() === 'y') {
            onAccept();
            return;
        }
        if (input.toLowerCase() === 'n') {
            onReject();
            return;
        }
    });
    const lineSep = '─'.repeat(60);
    return (_jsxs(Box, { flexDirection: "column", padding: 1, children: [_jsx(Box, { flexDirection: "column", marginBottom: 1, children: _jsx(Text, { color: "#6C5CE7", children: WELCOME_MESSAGE }) }), _jsx(Box, { overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: lineSep }) }), _jsxs(Box, { flexDirection: "column", marginY: 1, children: [_jsx(Box, { children: _jsx(Text, { bold: true, color: "#FDCB6E", children: "Accessing workspace:" }) }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { bold: true, children: cwd }) })] }), _jsx(Box, { overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: lineSep }) }), _jsxs(Box, { marginTop: 1, flexDirection: "column", children: [_jsx(Box, { children: _jsx(Text, { children: "Quick safety check: Is this a project you created or one you trust?" }) }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: isHomeDir
                                ? '⚠ You are in your HOME directory. Cray Code can access ALL your files.'
                                : 'Cray Code will be able to read, edit, and execute files here.' }) }), isHomeDir && (_jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "Consider launching cray from a project folder instead." }) }))] }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: lineSep }) }), _jsxs(Box, { marginTop: 1, flexDirection: "column", children: [_jsx(Box, { children: _jsxs(Text, { color: selected === 0 ? '#FDCB6E' : undefined, bold: selected === 0, children: [selected === 0 ? '▶' : ' ', "  Yes, I trust this folder"] }) }), _jsx(Box, { children: _jsxs(Text, { color: selected === 1 ? '#FDCB6E' : undefined, bold: selected === 1, children: [selected === 1 ? '▶' : ' ', "  No, exit"] }) })] }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "\u2191\u2193 navigate  \u00B7  Enter confirm  \u00B7  Y/N quick select" }) })] }));
};
//# sourceMappingURL=TrustDialog.js.map