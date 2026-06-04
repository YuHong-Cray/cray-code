/**
 * AppState — Central state management for Cray Code.
 *
 * Uses a simple Store pattern (similar to Zustand/Redux) with:
 * - Immutable state updates via setState(fn)
 * - Subscription-based reactivity
 * - Sub-agent context isolation
 */
import type { Message, ConversationState } from '../types/message.js';
import type { ToolPermissionContext } from '../types/permission.js';
import type { ToolDef, MCPClientInfo, SkillInfo, AgentDefinitionInfo, ModelConfig } from '../Tool.js';
export interface TodoItem {
    content: string;
    status: 'pending' | 'in_progress' | 'completed';
    activeForm: string;
}
export interface TodoState {
    todos: TodoItem[];
    agentId?: string;
    lastUpdated?: number;
}
export interface AppState {
    sessionId: string;
    startTime: number;
    cwd: string;
    projectRoot?: string;
    modelConfig: ModelConfig;
    modelOverride?: string;
    messages: Message[];
    conversationHistory: ConversationState[];
    permissionContext: ToolPermissionContext;
    toolPool: ToolDef<any, any>[];
    mcpClients: Map<string, MCPClientInfo>;
    skills: SkillInfo[];
    availableSkills: SkillInfo[];
    agentDefinitions: AgentDefinitionInfo[];
    isSubAgent: boolean;
    isPlanMode: boolean;
    isVerbose: boolean;
    statusText: string;
    backgroundTasks: Map<string, BackgroundTaskInfo>;
    todos: TodoItem[];
    settings: CraySettings;
}
export interface BackgroundTaskInfo {
    id: string;
    type: 'bash' | 'agent';
    description: string;
    status: 'running' | 'completed' | 'failed';
    startTime: number;
    output?: string;
    error?: string;
}
export interface CraySettings {
    model: string;
    permissionMode: 'default' | 'acceptEdits' | 'bypass' | 'plan';
    maxTurns: number;
    verbose: boolean;
    theme: 'dark' | 'light';
}
export declare function createDefaultAppState(cwd?: string): AppState;
type Listener = (state: AppState) => void;
declare class Store {
    private state;
    private listeners;
    constructor(initialState: AppState);
    getState(): AppState;
    setState(updater: (prev: AppState) => AppState): void;
    subscribe(listener: Listener): () => void;
    private notify;
}
/** Initialize the global app state store */
export declare function initAppState(cwd?: string): Store;
/** Get the global store (throws if not initialized) */
export declare function getStore(): Store;
/** Convenience: get current app state */
export declare function getAppState(): AppState;
/** Convenience: update app state */
export declare function setAppState(updater: (prev: AppState) => AppState): void;
export {};
//# sourceMappingURL=AppState.d.ts.map