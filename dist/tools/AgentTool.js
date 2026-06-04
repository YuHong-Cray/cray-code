/**
 * AgentTool — Sub-agent spawning and management for Cray Code.
 * This is the most powerful tool: it creates child agents that run their own
 * query loops with restricted tool sets, enabling parallel task execution.
 *
 * Architecture:
 * - Foreground agents run inline, streaming results back to the caller
 * - Background agents run asynchronously with progress notification
 * - Worktree isolation supported for safe parallel filesystem operations
 * - Built-in agent types: general-purpose, explore, plan, code-review
 */
import { z } from 'zod';
import { buildTool } from '../Tool.js';
import { runSubAgent } from '../services/agentRunner.js';
export const AGENT_TOOL_NAME = 'agent';
export const LEGACY_AGENT_TOOL_NAME = 'task'; // Backwards compat
const inputSchema = z.object({
    description: z.string().describe('A short (3-5 word) description of the task'),
    prompt: z.string().describe('The task for the agent to perform'),
    subagent_type: z.string().optional().describe('The type of specialized agent to use'),
    model: z.enum(['sonnet', 'opus', 'haiku']).optional().describe('Model override for this agent'),
    run_in_background: z.boolean().optional().default(false).describe('Run agent in the background'),
    isolation: z.enum(['worktree']).optional().describe('Isolation mode for the agent'),
});
/** Built-in agent type definitions */
export const BUILT_IN_AGENTS = {
    'general-purpose': {
        name: 'general-purpose',
        description: 'General-purpose agent for research, code search, and multi-step tasks.',
        allowedTools: ['read', 'glob', 'grep', 'web_fetch', 'web_search', 'bash'],
    },
    explore: {
        name: 'explore',
        description: 'Fast read-only search agent for locating code. Use for finding files, symbols, or answering "where is X defined."',
        allowedTools: ['read', 'glob', 'grep', 'web_search'],
    },
    'code-review': {
        name: 'code-review',
        description: 'Reviews code for bugs, logic errors, security vulnerabilities, and code quality issues.',
        allowedTools: ['read', 'glob', 'grep'],
    },
    plan: {
        name: 'plan',
        description: 'Software architect agent for designing implementation plans.',
        allowedTools: ['read', 'glob', 'grep', 'web_fetch', 'web_search'],
    },
};
export const AgentTool = buildTool({
    name: AGENT_TOOL_NAME,
    aliases: [LEGACY_AGENT_TOOL_NAME],
    searchHint: 'agent sub-agent parallel task delegate',
    inputSchema,
    async description(input) {
        return `Agent: ${input.description}`;
    },
    userFacingName() {
        return 'Agent';
    },
    isReadOnly() {
        return false;
    },
    isConcurrencySafe() {
        return true; // Sub-agents are isolated
    },
    async prompt() {
        return [
            'Use this tool to delegate work to sub-agents. Sub-agents are independent — they have their own tool loop and context.',
            '',
            'WHEN to use a sub-agent:',
            '  - Multi-file research: let an "explore" agent search code while you continue working',
            '  - Code review: delegate review to a "code-review" agent for an independent perspective',
            '  - Background work: set run_in_background=true for long tasks that don\'t need immediate results',
            '  - Parallel tasks: spawn multiple agents for independent sub-tasks',
            '',
            'WHEN NOT to use: trivial operations, single-file changes, anything simpler than doing it directly.',
            '',
            'Available agent types:',
            '  - general-purpose: full tool access (default)',
            '  - explore: read-only search (glob, grep, read, web_search)',
            '  - code-review: reads files and finds bugs',
            '  - plan: explores code and designs implementation approaches',
            'Set subagent_type to the most specific type for the task.',
        ].join('\n');
    },
    async checkPermissions(input, context) {
        const mode = context?.permissionContext?.mode ?? context?.mode ?? 'default';
        if (mode === 'bypass')
            return { behavior: 'allow' };
        return {
            behavior: 'ask',
            message: `Spawn sub-agent for: "${input.description}"?`,
        };
    },
    async call(input, context) {
        try {
            const agentDef = input.subagent_type && input.subagent_type in BUILT_IN_AGENTS
                ? BUILT_IN_AGENTS[input.subagent_type]
                : BUILT_IN_AGENTS['general-purpose'];
            if (input.run_in_background) {
                // Background agent: start and return a handle
                const taskId = await runSubAgent({
                    description: input.description,
                    prompt: input.prompt,
                    agentType: agentDef.name,
                    model: input.model,
                    context,
                    background: true,
                });
                return {
                    data: `Background agent started: ${taskId}`,
                    content: `Agent "${input.description}" running in background.\nTask ID: ${taskId}\nThe agent will notify when complete.`,
                    title: `Agent (background): ${input.description}`,
                };
            }
            // Foreground agent: run and stream results
            const messages = await runSubAgent({
                description: input.description,
                prompt: input.prompt,
                agentType: agentDef.name,
                model: input.model,
                context,
                background: false,
            });
            const textResponse = messages
                .filter((m) => m.role === 'assistant')
                .flatMap((m) => m.content)
                .filter((c) => c.type === 'text')
                .map((c) => c.text)
                .join('\n');
            const truncated = textResponse.length > 100_000;
            const output = truncated ? textResponse.slice(0, 100_000) + '\n... [truncated]' : textResponse;
            return {
                data: output,
                content: output,
                truncated,
                title: `Agent: ${input.description}`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Agent error: ${err.message}`,
                isError: true,
                title: `Agent Error: ${input.description}`,
            };
        }
    },
    renderToolUseMessage(input) {
        const tag = input.run_in_background ? ' [background]' : '';
        return `Spawning agent: ${input.description}${tag}`;
    },
});
//# sourceMappingURL=AgentTool.js.map