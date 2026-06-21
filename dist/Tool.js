/**
 * Tool.ts — Core Tool Abstraction for Cray Code
 *
 * Every tool in Cray Code follows the same interface, making them uniformly
 * usable by LLMs. This is the central design pattern inherited from Claude Code.
 *
 * Key design principles:
 * 1. Unified interface — all tools (files, shell, MCP, agent, skill) conform
 * 2. Schema-driven — Zod schemas for input validation + JSON Schema for LLM
 * 3. Permission-aware — every tool declares its permission requirements
 * 4. Progress-reporting — long-running tools can stream progress
 * 5. Composable — tools can be wrapped (MCPTool wraps external tools)
 */
// ─── Tool Builder ────────────────────────────────────────────────────────
/**
 * Build a tool from a definition. This is the standard factory function.
 * Wraps common logic: permission checks, input validation, result formatting.
 */
export function buildTool(overrides) {
    const defaults = {
        maxResultSizeChars: 100_000,
        isEnabled: () => true,
        isConcurrencySafe: () => true,
        isReadOnly: () => false,
        isDestructive: () => false,
        aliases: [],
        async description(_input) {
            return overrides.name;
        },
        userFacingName(_input) {
            return overrides.name;
        },
        isTransparentWrapper() {
            return false;
        },
        isSearchOrReadCommand() {
            return { isSearch: false, isRead: false };
        },
        async checkPermissions() {
            return { behavior: 'allow' };
        },
        getToolUseSummary(input) {
            return overrides.name;
        },
        mapToolResultToContentBlocks(result, toolUseId) {
            const content = result.content ?? JSON.stringify(result.data, null, 2);
            return [
                {
                    type: 'tool_result',
                    tool_use_id: toolUseId,
                    content,
                    is_error: result.isError,
                },
            ];
        },
        renderToolUseMessage(input) {
            return overrides.name;
        },
        renderToolResultMessage(result) {
            if (result.isError)
                return `Error: ${result.content}`;
            if (result.truncated)
                return `${result.content}\n... [truncated]`;
            return result.content ?? 'Done.';
        },
        renderToolUseTag() {
            return null;
        },
    };
    return { ...defaults, ...overrides };
}
// ─── Tool Matching ───────────────────────────────────────────────────────
/** Check if a tool name matches the given name or aliases */
export function toolMatchesName(tool, name) {
    if (tool.name === name)
        return true;
    return tool.aliases?.includes(name) ?? false;
}
/** Find a tool by name in a tool collection */
export function findTool(tools, name) {
    return tools.find((t) => toolMatchesName(t, name));
}
/**
 * Assemble the final tool pool from built-in tools + MCP tools.
 * Built-in tools take precedence; MCP tools fill gaps.
 * Permission rules filter the final result.
 */
export function assembleToolPool(input) {
    const { builtinTools, mcpTools, permissionContext } = input;
    const builtinNames = new Set(builtinTools.map((t) => t.name));
    const filteredMCP = mcpTools.filter((t) => !builtinNames.has(t.name));
    let pool = [...builtinTools, ...filteredMCP];
    // Apply deny rules
    const denyNames = new Set(permissionContext.alwaysDenyRules
        .filter((r) => r.behavior === 'deny')
        .map((r) => r.toolName));
    pool = pool.filter((t) => !denyNames.has(t.name));
    pool = pool.filter((t) => t.isEnabled?.() ?? true);
    return pool;
}
//# sourceMappingURL=Tool.js.map