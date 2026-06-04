/**
 * Memory System for Cray Code.
 *
 * Mirrors Claude Code's memory/ directory design.
 * Persistent memory stored as markdown files in .cray/memory/:
 *   user/        — user preferences, role, knowledge
 *   project/     — project decisions, constraints, ongoing work
 *   feedback/    — user corrections, confirmed approaches
 *   reference/   — pointers to external resources (docs, dashboards, etc.)
 *
 * Memories are auto-injected into the system prompt on each turn.
 */
export type MemoryType = 'user' | 'project' | 'feedback' | 'reference';
export interface MemoryEntry {
    type: MemoryType;
    name: string;
    description: string;
    content: string;
    path: string;
}
export declare function getMemoryDirectories(projectRoot?: string): string[];
export declare function loadAllMemories(projectRoot?: string): MemoryEntry[];
/** Build the memory prompt block injected into system prompt */
export declare function buildMemoryPrompt(projectRoot?: string): string;
/** Build a single memory entry' full content for tool display */
export declare function buildMemoryContentPrompt(projectRoot?: string): string;
export declare function saveMemory(type: MemoryType, name: string, description: string, content: string, projectRoot?: string): {
    success: boolean;
    message: string;
    path: string;
};
export declare function deleteMemory(type: MemoryType, name: string, projectRoot?: string): {
    success: boolean;
    message: string;
};
export declare function listMemories(projectRoot?: string): MemoryEntry[];
export declare function getMemoryInjectionHint(): string;
//# sourceMappingURL=memory.d.ts.map