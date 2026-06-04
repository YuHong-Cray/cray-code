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
interface HtmlRendererProps {
    text: string;
}
/**
 * Renders a safe HTML subset to Ink components.
 * Usage: <HtmlRenderer text="<b>hello</b> <i>world</i>" />
 */
declare const HtmlRenderer: React.FC<HtmlRendererProps>;
export default HtmlRenderer;
//# sourceMappingURL=HtmlRenderer.d.ts.map