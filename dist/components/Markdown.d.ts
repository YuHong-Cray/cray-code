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
import React from 'react';
interface MarkdownProps {
    children: string;
    /** When true, render all text as dim */
    dimColor?: boolean;
}
/**
 * Renders GFM markdown as Ink React components.
 */
export declare const Markdown: React.FC<MarkdownProps>;
interface StreamingMarkdownProps {
    children: string;
}
/**
 * Optimized markdown renderer for streaming content.
 * Only re-parses the last top-level block — earlier blocks are stable.
 */
export declare const StreamingMarkdown: React.FC<StreamingMarkdownProps>;
export {};
//# sourceMappingURL=Markdown.d.ts.map