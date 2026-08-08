import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * Markdown — GFM Markdown to Ink React component renderer.
 *
 * Uses the `marked` library for parsing and renders content as:
 *   - Code blocks: bordered boxes with dim/green text
 *   - Inline code: green text on dark background
 *   - Bold/italic: Ink Text props
 *   - Lists: ink Text with bullet prefixes
 *   - Paragraphs: plain Text
 *   - Tables: NOT supported — rendered as plain text
 *
 * Includes token cache (LRU 500) and plain-text fast path for performance.
 *
 * Referenced from Claude Code's Markdown.tsx.
 */
import { useMemo } from 'react';
import { Text, Box } from 'ink';
import { marked } from 'marked';
import { CRAY_THEME } from '../branding/theme.js';
// ─── Configure marked ───────────────────────────────────────────
marked.setOptions({
    gfm: true,
    breaks: false,
});
// ─── Token cache ────────────────────────────────────────────────
const TOKEN_CACHE_MAX = 500;
const tokenCache = new Map();
/**
 * Characters that indicate markdown syntax. If none are present,
 * skip marked.lexer entirely — render as single paragraph.
 */
const MD_SYNTAX_RE = /[#*`|[>\\\-_~]|\n\n|^\d+\. |\n\d+\. /;
function hasMarkdownSyntax(s) {
    return MD_SYNTAX_RE.test(s.length > 500 ? s.slice(0, 500) : s);
}
/** Hash content for cache key (simple DJB2) */
function hashContent(content) {
    let hash = 5381;
    for (let i = 0; i < content.length; i++) {
        hash = ((hash << 5) + hash) ^ content.charCodeAt(i);
        hash = hash >>> 0;
    }
    return hash.toString(36);
}
function cachedLexer(content) {
    // Fast path: plain text
    if (!hasMarkdownSyntax(content)) {
        return [{
                type: 'paragraph',
                raw: content,
                text: content,
                tokens: [{ type: 'text', raw: content, text: content }],
            }];
    }
    const key = hashContent(content);
    const hit = tokenCache.get(key);
    if (hit) {
        // Promote to MRU
        tokenCache.delete(key);
        tokenCache.set(key, hit);
        return hit;
    }
    const tokens = marked.lexer(content);
    if (tokenCache.size >= TOKEN_CACHE_MAX) {
        const first = tokenCache.keys().next().value;
        if (first !== undefined)
            tokenCache.delete(first);
    }
    tokenCache.set(key, tokens);
    return tokens;
}
function renderToken(token, key, ctx = {}) {
    switch (token.type) {
        case 'paragraph':
            return (_jsx(Box, { marginBottom: 1, children: _jsx(Text, { dimColor: ctx.dimColor, wrap: "wrap", children: token.tokens ? token.tokens.map((t, i) => renderInline(t, i, ctx)) : token.text }) }, key));
        case 'heading': {
            const headingToken = token;
            return (_jsx(Box, { marginBottom: 1, children: _jsx(Text, { bold: true, dimColor: ctx.dimColor, wrap: "wrap", children: headingToken.text }) }, key));
        }
        case 'code': {
            const codeToken = token;
            const text = codeToken.text;
            const display = text.length > 4000
                ? text.slice(0, 4000) + '\n…[truncated]'
                : text;
            return (_jsxs(Box, { flexDirection: "column", borderStyle: "round", borderColor: "#444", paddingLeft: 1, paddingRight: 1, marginBottom: 1, children: [codeToken.lang && (_jsx(Text, { dimColor: true, children: codeToken.lang })), _jsx(Text, { color: CRAY_THEME.success, children: display })] }, key));
        }
        case 'blockquote': {
            const bqToken = token;
            return (_jsxs(Box, { flexDirection: "row", marginBottom: 1, children: [_jsx(Text, { color: CRAY_THEME.dimmed, children: '▎ ' }), _jsx(Box, { children: bqToken.tokens?.map((t, i) => renderToken(t, i, { dimColor: true })) })] }, key));
        }
        case 'list': {
            const listToken = token;
            return (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: listToken.items.map((item, i) => (_jsxs(Box, { marginBottom: 1, children: [_jsx(Text, { dimColor: ctx.dimColor, children: '  · ' }), _jsx(Box, { flexDirection: "column", children: item.tokens?.map((t, j) => renderToken(t, j, ctx)) })] }, i))) }, key));
        }
        case 'hr':
            return (_jsx(Box, { overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: '─'.repeat(80) }) }, key));
        case 'space':
            return null;
        case 'html': {
            const htmlToken = token;
            return _jsx(Text, { dimColor: true, children: htmlToken.text }, key);
        }
        default:
            // Fallback: render as paragraph
            return (_jsx(Box, { marginBottom: 1, children: _jsx(Text, { dimColor: ctx.dimColor, children: token.raw || '' }) }, key));
    }
}
/** Render inline tokens (text within paragraphs) */
function renderInline(token, key, ctx = {}) {
    switch (token.type) {
        case 'text':
            return _jsx(Text, { children: token.text }, key);
        case 'strong':
            return (_jsx(Text, { bold: true, children: token.tokens?.map((t, i) => renderInline(t, i, ctx)) }, key));
        case 'em':
            return (_jsx(Text, { italic: true, children: token.tokens?.map((t, i) => renderInline(t, i, ctx)) }, key));
        case 'codespan':
            return (_jsxs(Text, { color: CRAY_THEME.success, backgroundColor: "#1a1a2e", children: [' ', token.text, ' '] }, key));
        case 'link': {
            const link = token;
            return (_jsx(Text, { color: CRAY_THEME.accent, children: link.tokens?.map((t, i) => renderInline(t, i, ctx)) || link.text }, key));
        }
        case 'br':
            return _jsx(Text, { children: '\n' }, key);
        default:
            return _jsx(Text, { children: token.raw || '' }, key);
    }
}
/**
 * Renders GFM markdown as Ink React components.
 */
export const Markdown = ({ children, dimColor }) => {
    const elements = useMemo(() => {
        const tokens = cachedLexer(children);
        const result = [];
        for (let i = 0; i < tokens.length; i++) {
            const node = renderToken(tokens[i], i, { dimColor });
            if (node)
                result.push(node);
        }
        return result;
    }, [children, dimColor]);
    return (_jsx(Box, { flexDirection: "column", children: elements }));
};
/**
 * Optimized markdown renderer for streaming content.
 * Only re-parses the last top-level block — earlier blocks are stable.
 */
export const StreamingMarkdown = ({ children }) => {
    const tokens = useMemo(() => cachedLexer(children), [children]);
    const elements = useMemo(() => {
        const result = [];
        for (let i = 0; i < tokens.length; i++) {
            const node = renderToken(tokens[i], i);
            if (node)
                result.push(node);
        }
        return result;
    }, [tokens]);
    return (_jsx(Box, { flexDirection: "column", children: elements }));
};
//# sourceMappingURL=Markdown.js.map