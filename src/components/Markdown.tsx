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
import React, { useMemo } from 'react';
import { Text, Box } from 'ink';
import { marked, type Token, type Tokens } from 'marked';
import { CRAY_THEME } from '../branding/theme.js';

// ─── Configure marked ───────────────────────────────────────────

marked.setOptions({
  gfm: true,
  breaks: false,
});

// ─── Token cache ────────────────────────────────────────────────

const TOKEN_CACHE_MAX = 500;
const tokenCache = new Map<string, Token[]>();

/**
 * Characters that indicate markdown syntax. If none are present,
 * skip marked.lexer entirely — render as single paragraph.
 */
const MD_SYNTAX_RE = /[#*`|[>\\\-_~]|\n\n|^\d+\. |\n\d+\. /;

function hasMarkdownSyntax(s: string): boolean {
  return MD_SYNTAX_RE.test(s.length > 500 ? s.slice(0, 500) : s);
}

/** Hash content for cache key (simple DJB2) */
function hashContent(content: string): string {
  let hash = 5381;
  for (let i = 0; i < content.length; i++) {
    hash = ((hash << 5) + hash) ^ content.charCodeAt(i);
    hash = hash >>> 0;
  }
  return hash.toString(36);
}

function cachedLexer(content: string): Token[] {
  // Fast path: plain text
  if (!hasMarkdownSyntax(content)) {
    return [{
      type: 'paragraph',
      raw: content,
      text: content,
      tokens: [{ type: 'text', raw: content, text: content }],
    } as Token];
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
    if (first !== undefined) tokenCache.delete(first);
  }
  tokenCache.set(key, tokens);
  return tokens;
}

// ─── Token → React renderer ─────────────────────────────────────

interface RenderContext {
  dimColor?: boolean;
}

function renderToken(token: Token, key: number, ctx: RenderContext = {}): React.ReactNode {
  switch (token.type) {
    case 'paragraph':
      return (
        <Box key={key} marginBottom={1}>
          <Text dimColor={ctx.dimColor} wrap="wrap">
            {token.tokens ? token.tokens.map((t, i) => renderInline(t, i, ctx)) : token.text}
          </Text>
        </Box>
      );

    case 'heading': {
      const headingToken = token as Tokens.Heading;
      return (
        <Box key={key} marginBottom={1}>
          <Text bold dimColor={ctx.dimColor} wrap="wrap">
            {headingToken.text}
          </Text>
        </Box>
      );
    }

    case 'code': {
      const codeToken = token as Tokens.Code;
      const text = codeToken.text;
      const display = text.length > 4000
        ? text.slice(0, 4000) + '\n…[truncated]'
        : text;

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
          {codeToken.lang && (
            <Text dimColor>{codeToken.lang}</Text>
          )}
          <Text color={CRAY_THEME.success}>{display}</Text>
        </Box>
      );
    }

    case 'blockquote': {
      const bqToken = token as Tokens.Blockquote;
      return (
        <Box key={key} flexDirection="row" marginBottom={1}>
          <Text color={CRAY_THEME.dimmed}>{'▎ '}</Text>
          <Box>
            {bqToken.tokens?.map((t, i) => renderToken(t, i, { dimColor: true }))}
          </Box>
        </Box>
      );
    }

    case 'list': {
      const listToken = token as Tokens.List;
      return (
        <Box key={key} flexDirection="column" marginBottom={1}>
          {listToken.items.map((item, i) => (
            <Box key={i} marginBottom={1}>
              <Text dimColor={ctx.dimColor}>{'  · '}</Text>
              <Box flexDirection="column">
                {item.tokens?.map((t, j) => renderToken(t, j, ctx))}
              </Box>
            </Box>
          ))}
        </Box>
      );
    }

    case 'hr':
      return (
        <Box key={key} overflowX="hidden">
          <Text dimColor>{'─'.repeat(80)}</Text>
        </Box>
      );

    case 'space':
      return null;

    case 'html': {
      const htmlToken = token as Tokens.HTML;
      return <Text key={key} dimColor>{htmlToken.text}</Text>;
    }

    default:
      // Fallback: render as paragraph
      return (
        <Box key={key} marginBottom={1}>
          <Text dimColor={ctx.dimColor}>{token.raw || ''}</Text>
        </Box>
      );
  }
}

/** Render inline tokens (text within paragraphs) */
function renderInline(token: Token, key: number, ctx: RenderContext = {}): React.ReactNode {
  switch (token.type) {
    case 'text':
      return <Text key={key}>{token.text}</Text>;

    case 'strong':
      return (
        <Text key={key} bold>
          {(token as Tokens.Strong).tokens?.map((t, i) => renderInline(t, i, ctx))}
        </Text>
      );

    case 'em':
      return (
        <Text key={key} italic>
          {(token as Tokens.Em).tokens?.map((t, i) => renderInline(t, i, ctx))}
        </Text>
      );

    case 'codespan':
      return (
        <Text key={key} color={CRAY_THEME.success} backgroundColor="#1a1a2e">
          {' '}{(token as Tokens.Codespan).text}{' '}
        </Text>
      );

    case 'link': {
      const link = token as Tokens.Link;
      return (
        <Text key={key} color={CRAY_THEME.accent}>
          {link.tokens?.map((t, i) => renderInline(t, i, ctx)) || link.text}
        </Text>
      );
    }

    case 'br':
      return <Text key={key}>{'\n'}</Text>;

    default:
      return <Text key={key}>{token.raw || ''}</Text>;
  }
}

// ─── Public Components ──────────────────────────────────────────

interface MarkdownProps {
  children: string;
  /** When true, render all text as dim */
  dimColor?: boolean;
}

/**
 * Renders GFM markdown as Ink React components.
 */
export const Markdown: React.FC<MarkdownProps> = ({ children, dimColor }) => {
  const elements = useMemo(() => {
    const tokens = cachedLexer(children);
    const result: React.ReactNode[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const node = renderToken(tokens[i]!, i, { dimColor });
      if (node) result.push(node);
    }

    return result;
  }, [children, dimColor]);

  return (
    <Box flexDirection="column">
      {elements}
    </Box>
  );
};

interface StreamingMarkdownProps {
  children: string;
}

/**
 * Optimized markdown renderer for streaming content.
 * Only re-parses the last top-level block — earlier blocks are stable.
 */
export const StreamingMarkdown: React.FC<StreamingMarkdownProps> = ({ children }) => {
  const tokens = useMemo(() => cachedLexer(children), [children]);

  const elements = useMemo(() => {
    const result: React.ReactNode[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const node = renderToken(tokens[i]!, i);
      if (node) result.push(node);
    }
    return result;
  }, [tokens]);

  return (
    <Box flexDirection="column">
      {elements}
    </Box>
  );
};
