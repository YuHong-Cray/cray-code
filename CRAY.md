# Cray Code — Project Context

Cray Code is an AI agent framework inspired by Claude Code's architecture.
It provides a unified tool interface with MCP, Skills, and Sub-agent support.

## Architecture

- **Tool System**: All operations (files, shell, MCP, agent) use a uniform tool interface
- **MCP Integration**: Full Model Context Protocol support (stdio, SSE, WebSocket transports)
- **Skills System**: Bundled + disk-based skills with tool restrictions
- **Sub-Agent**: AgentTool for spawning specialized child agents
- **Plugin Architecture**: Extensible plugin system for commands, skills, and MCP servers

## Key Design Decisions

- No authentication (simplified vs Claude Code)
- Pure TypeScript framework (no React/Ink terminal UI dependency)
- Provider-agnostic API layer (default: Anthropic, extensible)
- Permission system with four modes (default, acceptEdits, bypass, plan)

## Code Change Presentation

This project MUST follow the "Present Changes with Diff" rules in the How to Work section.
The terminal supports rendering HTML tags for code change presentation.

### Supported HTML Tags

| Tag | Renders as |
|-----|-----------|
| `<details>` / `<summary>` | Bordered collapsible section with colored title |
| `<pre>` | Bordered code block |
| `<code>text</code>` | Inline or block code style (green) |
| `<b>` / `<strong>` | Bold text |
| `<i>` / `<em>` | Italic text |
| `<br>` | Line break |
| `<span>` | Pass-through |
| `<hr>` | Horizontal rule |

## Development

```bash
npm install          # Install dependencies
npm run build        # Build TypeScript
npm run dev          # Development mode with tsx
node dist/index.js   # Run
```
