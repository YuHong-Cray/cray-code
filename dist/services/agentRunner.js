/**
 * Agent Runner — Sub-agent execution service for Cray Code.
 *
 * Handles spawning and managing sub-agents with:
 * - Tool pool filtering per agent type
 * - Background/foreground execution modes
 * - Context isolation
 * - Progress reporting
 */
import { BUILT_IN_AGENTS } from '../tools/AgentTool.js';
import { query } from '../query.js';
// In-memory tracking of active sub-agents
const activeAgents = new Map();
let agentCounter = 0;
/** Generate unique agent ID */
function generateAgentId() {
    agentCounter++;
    const timestamp = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 10);
    return `cray-agent-${timestamp}-${rand}-${agentCounter}`;
}
/** Get all active sub-agent contexts */
export function getActiveAgents() {
    return [...activeAgents.values()];
}
/** Get a specific agent by ID */
export function getAgent(id) {
    return activeAgents.get(id);
}
/**
 * Run a sub-agent (foreground or background).
 * Returns messages for foreground, task ID for background.
 */
export async function runSubAgent(input) {
    const agentId = generateAgentId();
    const agentDef = BUILT_IN_AGENTS[input.agentType]
        ?? BUILT_IN_AGENTS['general-purpose'];
    const agentContext = {
        id: agentId,
        description: input.description,
        agentType: input.agentType,
        startTime: Date.now(),
        status: 'running',
        messages: [],
    };
    activeAgents.set(agentId, agentContext);
    try {
        // Build sub-agent context with restricted tool pool
        const subAgentContext = {
            ...input.context,
            cwd: input.cwd ?? input.context.cwd,
            agentDefinitions: [],
            abortSignal: input.context.abortSignal,
            writeProgress(data) {
                input.context.writeProgress({
                    ...data,
                    type: data.type || 'agent',
                    agentId,
                });
            },
            logDebug(msg) {
                input.context.logDebug(`[agent:${agentId}] ${msg}`);
            },
        };
        // Add agent instruction prefix
        const systemInstruction = [
            `You are a sub-agent (${agentDef.name}) spawned by the main Cray Code agent.`,
            `Your task: ${input.description}`,
            agentDef.allowedTools.length > 0
                ? `You only have access to: ${agentDef.allowedTools.join(', ')}`
                : '',
            'Complete your task and return the results. Be concise.',
        ].filter(Boolean).join('\n');
        // Collect messages from async generator query
        const messages = [];
        for await (const event of query({
            prompt: `${systemInstruction}\n\n${input.prompt}`,
            context: subAgentContext,
            systemPrompt: systemInstruction,
            model: input.model ?? input.context.modelConfig.model,
            allowedTools: agentDef.allowedTools,
            isSubAgent: true,
        })) {
            if (event.type === 'done') {
                messages.push(...event.messages);
            }
        }
        agentContext.status = 'completed';
        agentContext.messages = messages;
        return messages;
    }
    catch (err) {
        agentContext.status = 'failed';
        agentContext.error = err.message;
        const errorMessage = {
            role: 'assistant',
            id: `error-${agentId}`,
            timestamp: Date.now(),
            model: 'sub-agent',
            stopReason: 'end_turn',
            usage: { inputTokens: 0, outputTokens: 0 },
            content: [{ type: 'text', text: `Sub-agent failed: ${err.message}` }],
        };
        return [errorMessage];
    }
    finally {
        // Cleanup completed agents after a delay (keep for debugging)
        if (agentContext.status !== 'running') {
            setTimeout(() => {
                activeAgents.delete(agentId);
            }, 300_000); // 5 min retention
        }
    }
}
//# sourceMappingURL=agentRunner.js.map