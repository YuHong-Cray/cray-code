/**
 * Agent Runner — Sub-agent execution service for Cray Code.
 *
 * Handles spawning and managing sub-agents with:
 * - Tool pool filtering per agent type
 * - Background/foreground execution modes
 * - Context isolation
 * - Progress reporting
 */
import type { ToolUseContext } from '../Tool.js';
import type { Message } from '../types/message.js';
export interface RunSubAgentInput {
    description: string;
    prompt: string;
    agentType: string;
    model?: string;
    context: ToolUseContext;
    background: boolean;
    cwd?: string;
}
export interface SubAgentContext {
    id: string;
    description: string;
    agentType: string;
    startTime: number;
    status: 'pending' | 'running' | 'completed' | 'failed';
    messages: Message[];
    error?: string;
}
/** Get all active sub-agent contexts */
export declare function getActiveAgents(): SubAgentContext[];
/** Get a specific agent by ID */
export declare function getAgent(id: string): SubAgentContext | undefined;
/**
 * Run a sub-agent (foreground or background).
 * Returns messages for foreground, task ID for background.
 */
export declare function runSubAgent(input: RunSubAgentInput): Promise<Message[]>;
//# sourceMappingURL=agentRunner.d.ts.map