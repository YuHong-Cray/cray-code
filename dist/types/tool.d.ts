/**
 * Tool-related type definitions for Cray Code.
 */
export interface ToolProgressData {
    type: string;
    [key: string]: unknown;
}
export interface BashProgress extends ToolProgressData {
    type: 'bash';
    command: string;
    output: string;
    isComplete: boolean;
}
export interface AgentProgress extends ToolProgressData {
    type: 'agent';
    agentId: string;
    status: 'running' | 'completed' | 'failed';
    message?: string;
}
export interface MCPProgress extends ToolProgressData {
    type: 'mcp';
    serverName: string;
    toolName: string;
    status: string;
}
export interface SkillProgress extends ToolProgressData {
    type: 'skill';
    skillName: string;
    status: string;
}
export type AnyToolProgress = BashProgress | AgentProgress | MCPProgress | SkillProgress;
//# sourceMappingURL=tool.d.ts.map