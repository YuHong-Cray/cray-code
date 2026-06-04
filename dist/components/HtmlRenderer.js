import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Box, Text } from 'ink';
function tokenize(html) {
    const tokens = [];
    let i = 0;
    while (i < html.length) {
        // Tag
        if (html[i] === '<') {
            const end = html.indexOf('>', i + 1);
            if (end === -1) {
                // Unclosed '<' — treat as text
                tokens.push({ kind: 'text', value: html.slice(i) });
                break;
            }
            const inner = html.slice(i + 1, end).trim();
            // Closing tag
            if (inner.startsWith('/')) {
                tokens.push({ kind: 'close', tag: inner.slice(1).toLowerCase() });
            }
            // Self-closing (br, hr, or ends with /)
            else if (inner.endsWith('/') || inner === 'br' || inner === 'hr') {
                tokens.push({ kind: 'selfclose', tag: inner.replace(/\/$/, '').trim().toLowerCase() });
            }
            // Opening tag
            else {
                const tag = inner.split(/\s+/)[0].toLowerCase();
                tokens.push({ kind: 'open', tag });
            }
            i = end + 1;
            continue;
        }
        // Text
        const nextOpen = html.indexOf('<', i);
        const value = nextOpen === -1 ? html.slice(i) : html.slice(i, nextOpen);
        if (value) {
            tokens.push({ kind: 'text', value });
        }
        i = nextOpen === -1 ? html.length : nextOpen;
    }
    return tokens;
}
// ─── Tree Builder ─────────────────────────────────────────────────────
function buildTree(tokens) {
    const root = [];
    const stack = [root];
    for (const token of tokens) {
        switch (token.kind) {
            case 'open': {
                const node = { type: 'element', tag: token.tag, children: [] };
                stack[stack.length - 1].push(node);
                stack.push(node.children);
                break;
            }
            case 'close': {
                // Pop the stack if we have matching open/close
                // (skip mismatched closing tags gracefully)
                if (stack.length > 1) {
                    // Verify it matches the current open element
                    const parent = stack[stack.length - 2];
                    const lastChild = parent?.[parent.length - 1];
                    if (lastChild?.type === 'element' && lastChild.tag === token.tag) {
                        stack.pop();
                    }
                }
                break;
            }
            case 'selfclose': {
                stack[stack.length - 1].push({ type: 'element', tag: token.tag, children: [] });
                break;
            }
            case 'text': {
                stack[stack.length - 1].push({ type: 'text', text: token.value });
                break;
            }
        }
    }
    return root;
}
// ─── Parser (compose) ────────────────────────────────────────────────
function parseHtml(html) {
    return buildTree(tokenize(html));
}
// ─── Helper: extract summary text from <details> ─────────────────────
function findSummaryText(nodes) {
    for (const node of nodes) {
        if (node.type === 'element' && node.tag === 'summary') {
            return collectText(node.children);
        }
    }
    return null;
}
function collectText(nodes) {
    return nodes.map(n => (n.type === 'text' ? n.text : collectText(n.children))).join('');
}
/** Render an AST node to Ink React elements */
function renderNode(node, key, ctx = {}) {
    switch (node.type) {
        case 'text': {
            const text = node.text;
            if (ctx.inPre) {
                // In <pre>: render lines with dim styling
                return _jsx(Text, { dimColor: true, children: text }, key);
            }
            if (ctx.inCode) {
                return _jsx(Text, { color: "#00B894", children: text }, key);
            }
            return _jsx(Text, { children: text }, key);
        }
        case 'element': {
            switch (node.tag) {
                // ── <details> ────────────────────────────────────────────
                case 'details': {
                    const summary = findSummaryText(node.children);
                    const body = node.children.filter(n => !(n.type === 'element' && n.tag === 'summary'));
                    return (_jsxs(Box, { flexDirection: "column", borderStyle: "round", borderColor: "#636E72", paddingLeft: 1, paddingRight: 1, marginBottom: 1, children: [summary && (_jsx(Box, { marginBottom: body.length > 0 ? 1 : 0, children: _jsx(Text, { bold: true, color: "#6C5CE7", children: summary }) })), body.length > 0 && (_jsx(Box, { flexDirection: "column", marginLeft: 1, children: body.map((child, i) => renderNode(child, i, ctx)) }))] }, key));
                }
                // ── <pre> — bordered code block ─────────────────────────
                case 'pre': {
                    return (_jsx(Box, { flexDirection: "column", borderStyle: "round", borderColor: "#444", paddingLeft: 1, paddingRight: 1, marginBottom: 1, children: node.children.length > 0
                            ? node.children.map((child, i) => renderNode(child, i, { ...ctx, inPre: true }))
                            : _jsx(Text, { dimColor: true, children: "(empty)" }) }, key));
                }
                // ── <code> — inline or block code ──────────────────────
                case 'code': {
                    const text = collectText(node.children);
                    // Multi-line code → render as a bordered block
                    if (text.includes('\n') || text.length > 60) {
                        return (_jsx(Box, { flexDirection: "column", borderStyle: "round", borderColor: "#444", paddingLeft: 1, paddingRight: 1, marginBottom: 1, children: node.children.map((child, i) => renderNode(child, i, { ...ctx, inCode: true })) }, key));
                    }
                    // Inline code
                    return (_jsxs(Text, { color: "#00B894", backgroundColor: "#1a1a2e", children: [' ', text, ' '] }, key));
                }
                // ── <b> / <strong> ──────────────────────────────────────
                case 'b':
                case 'strong':
                    return (_jsx(Text, { bold: true, children: node.children.map((child, i) => renderNode(child, i, ctx)) }, key));
                // ── <i> / <em> ──────────────────────────────────────────
                case 'i':
                case 'em':
                    return (_jsx(Text, { italic: true, children: node.children.map((child, i) => renderNode(child, i, ctx)) }, key));
                // ── <hr> — horizontal rule ──────────────────────────────
                case 'hr':
                    return (_jsx(Box, { children: _jsx(Text, { dimColor: true, children: '─'.repeat(80) }) }, key));
                // ── <br> — line break ───────────────────────────────────
                case 'br':
                    return _jsx(Text, { children: '\n' }, key);
                // ── <summary> — handled inside <details>, but standalone safe ─
                case 'summary':
                    return (_jsx(Text, { bold: true, color: "#6C5CE7", children: node.children.map((child, i) => renderNode(child, i, ctx)) }, key));
                // ── <span> / unknown — pass through ─────────────────────
                default:
                    return (_jsx(Text, { children: node.children.map((child, i) => renderNode(child, i, ctx)) }, key));
            }
        }
    }
}
/**
 * Renders a safe HTML subset to Ink components.
 * Usage: <HtmlRenderer text="<b>hello</b> <i>world</i>" />
 */
const HtmlRenderer = ({ text }) => {
    // Quick check: if no HTML tags, skip parsing entirely (fast path)
    if (!text.includes('<') || !text.includes('>')) {
        return _jsx(Text, { children: text });
    }
    const ast = parseHtml(text);
    // If only one text node, skip overhead
    if (ast.length === 1 && ast[0]?.type === 'text') {
        return _jsx(Text, { children: ast[0].text });
    }
    return (_jsx(Box, { flexDirection: "column", children: ast.map((node, i) => renderNode(node, i)) }));
};
export default HtmlRenderer;
//# sourceMappingURL=HtmlRenderer.js.map