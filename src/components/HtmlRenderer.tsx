/**
 * HtmlRenderer — Lightweight HTML→Ink renderer for assistant responses.
 *
 * Parses a safe subset of HTML and renders it with Ink React components.
 * No third-party dependencies — pure recursive descent parser.
 *
 * Supported tags:
 *   <details><summary>Title</summary>...  →  Bordered collapsible section
 *   <pre>...</pre>                         →  Bordered code block
 *   <code>...</code>                       →  Inline code style
 *   <b>/<strong>...</b>                    →  Bold
 *   <i>/<em>...</i>                        →  Italic (terminal-dependent)
 *   <br>                                   →  Line break
 *   <span>...</span>                       →  Pass-through
 *   <hr>                                   →  Horizontal rule
 */

import React from 'react';
import { Box, Text } from 'ink';

// ─── AST Node Types ──────────────────────────────────────────────────

interface TextNode {
  type: 'text';
  text: string;
}

interface ElementNode {
  type: 'element';
  tag: string;
  children: AstNode[];
}

type AstNode = TextNode | ElementNode;

// ─── Tokenizer ────────────────────────────────────────────────────────

interface Token {
  kind: 'text' | 'open' | 'close' | 'selfclose';
  tag?: string;
  value?: string;
}

function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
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
        const tag = inner.split(/\s+/)[0]!.toLowerCase();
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

function buildTree(tokens: Token[]): AstNode[] {
  const root: AstNode[] = [];
  const stack: AstNode[][] = [root];

  for (const token of tokens) {
    switch (token.kind) {
      case 'open': {
        const node: ElementNode = { type: 'element', tag: token.tag!, children: [] };
        stack[stack.length - 1]!.push(node);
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
        stack[stack.length - 1]!.push({ type: 'element', tag: token.tag!, children: [] });
        break;
      }
      case 'text': {
        stack[stack.length - 1]!.push({ type: 'text', text: token.value! });
        break;
      }
    }
  }

  return root;
}

// ─── Parser (compose) ────────────────────────────────────────────────

function parseHtml(html: string): AstNode[] {
  return buildTree(tokenize(html));
}

// ─── Helper: extract summary text from <details> ─────────────────────

function findSummaryText(nodes: AstNode[]): string | null {
  for (const node of nodes) {
    if (node.type === 'element' && node.tag === 'summary') {
      return collectText(node.children);
    }
  }
  return null;
}

function collectText(nodes: AstNode[]): string {
  return nodes.map(n => (n.type === 'text' ? n.text : collectText(n.children))).join('');
}

// ─── Ink Renderer ────────────────────────────────────────────────────

interface RenderContext {
  inCode?: boolean;
  inPre?: boolean;
}

/** Render an AST node to Ink React elements */
function renderNode(node: AstNode, key: number, ctx: RenderContext = {}): React.ReactNode {
  switch (node.type) {
    case 'text': {
      const text = node.text;
      if (ctx.inPre) {
        // In <pre>: render lines with dim styling
        return <Text key={key} dimColor>{text}</Text>;
      }
      if (ctx.inCode) {
        return <Text key={key} color="#00B894">{text}</Text>;
      }
      return <Text key={key}>{text}</Text>;
    }

    case 'element': {
      switch (node.tag) {
        // ── <details> ────────────────────────────────────────────
        case 'details': {
          const summary = findSummaryText(node.children);
          const body = node.children.filter(
            n => !(n.type === 'element' && n.tag === 'summary'),
          );
          return (
            <Box
              key={key}
              flexDirection="column"
              borderStyle="round"
              borderColor="#636E72"
              paddingLeft={1}
              paddingRight={1}
              marginBottom={1}
            >
              {summary && (
                <Box marginBottom={body.length > 0 ? 1 : 0}>
                  <Text bold color="#6C5CE7">{summary}</Text>
                </Box>
              )}
              {body.length > 0 && (
                <Box flexDirection="column" marginLeft={1}>
                  {body.map((child, i) => renderNode(child, i, ctx))}
                </Box>
              )}
            </Box>
          );
        }

        // ── <pre> — bordered code block ─────────────────────────
        case 'pre': {
          return (
            <Box
              key={key}
              flexDirection="column"
              borderStyle="round"
              borderColor="#444"
              paddingLeft={1}
              paddingRight={1}
              marginBottom={1}
            >
              {node.children.length > 0
                ? node.children.map((child, i) => renderNode(child, i, { ...ctx, inPre: true }))
                : <Text dimColor>(empty)</Text>
              }
            </Box>
          );
        }

        // ── <code> — inline or block code ──────────────────────
        case 'code': {
          const text = collectText(node.children);
          // Multi-line code → render as a bordered block
          if (text.includes('\n') || text.length > 60) {
            return (
              <Box
                key={key}
                flexDirection="column"
                borderStyle="round"
                borderColor="#444"
                paddingLeft={1}
                paddingRight={1}
                marginBottom={1}
              >
                {node.children.map((child, i) => renderNode(child, i, { ...ctx, inCode: true }))}
              </Box>
            );
          }
          // Inline code
          return (
            <Text key={key} color="#00B894" backgroundColor="#1a1a2e">
              {' '}{text}{' '}
            </Text>
          );
        }

        // ── <b> / <strong> ──────────────────────────────────────
        case 'b':
        case 'strong':
          return (
            <Text key={key} bold>
              {node.children.map((child, i) => renderNode(child, i, ctx))}
            </Text>
          );

        // ── <i> / <em> ──────────────────────────────────────────
        case 'i':
        case 'em':
          return (
            <Text key={key} italic>
              {node.children.map((child, i) => renderNode(child, i, ctx))}
            </Text>
          );

        // ── <hr> — horizontal rule ──────────────────────────────
        case 'hr':
          return (
            <Box key={key}>
              <Text dimColor>{'─'.repeat(80)}</Text>
            </Box>
          );

        // ── <br> — line break ───────────────────────────────────
        case 'br':
          return <Text key={key}>{'\n'}</Text>;

        // ── <summary> — handled inside <details>, but standalone safe ─
        case 'summary':
          return (
            <Text key={key} bold color="#6C5CE7">
              {node.children.map((child, i) => renderNode(child, i, ctx))}
            </Text>
          );

        // ── <span> / unknown — pass through ─────────────────────
        default:
          return (
            <Text key={key}>
              {node.children.map((child, i) => renderNode(child, i, ctx))}
            </Text>
          );
      }
    }
  }
}

// ─── Public Component ─────────────────────────────────────────────────

interface HtmlRendererProps {
  text: string;
}

/**
 * Renders a safe HTML subset to Ink components.
 * Usage: <HtmlRenderer text="<b>hello</b> <i>world</i>" />
 */
const HtmlRenderer: React.FC<HtmlRendererProps> = ({ text }) => {
  // Quick check: if no HTML tags, skip parsing entirely (fast path)
  if (!text.includes('<') || !text.includes('>')) {
    return <Text>{text}</Text>;
  }

  const ast = parseHtml(text);

  // If only one text node, skip overhead
  if (ast.length === 1 && ast[0]?.type === 'text') {
    return <Text>{ast[0].text}</Text>;
  }

  return (
    <Box flexDirection="column">
      {ast.map((node, i) => renderNode(node, i))}
    </Box>
  );
};

export default HtmlRenderer;
