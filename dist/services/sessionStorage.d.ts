/**
 * sessionStorage.ts — Session persistence for Cray Code.
 *
 * Mirrors Claude Code's pattern: conversations persist as JSONL files
 * in ~/.cray/projects/<sanitized-project-path>/<sessionId>.jsonl.
 *
 * Each line is a JSON object representing one message entry.
 * Messages are chained via parentUuid for conversation reconstruction.
 */
import type { Message } from '../types/message.js';
export declare function sanitizePath(projectPath: string): string;
export declare function getProjectDir(cwd: string): string;
export declare function getSessionPath(cwd: string, sessionId: string): string;
export interface SessionMeta {
    sessionId: string;
    cwd: string;
    firstPrompt: string;
    messageCount: number;
    createdAt: string;
    updatedAt: string;
}
export interface SessionListEntry {
    sessionId: string;
    firstPrompt: string;
    messageCount: number;
    createdAt: string;
    updatedAt: string;
}
/**
 * List all saved sessions for the current project directory.
 * Reads the JSONL tail to extract first-prompt metadata.
 */
export declare function listSessions(cwd: string): Promise<SessionListEntry[]>;
/**
 * List sessions across ALL projects (global resume).
 */
export declare function listAllSessions(): Promise<(SessionListEntry & {
    cwd: string;
})[]>;
export declare function recordTranscriptEntry(cwd: string, sessionId: string, entry: Record<string, unknown>): void;
export declare function recordMessages(cwd: string, sessionId: string, messages: Message[], parentUuid?: string | null): void;
/**
 * Flush any pending writes immediately (call before process exit).
 */
export declare function flushSessionStorage(): Promise<void>;
/**
 * Synchronously flush pending writes (for process.exit paths).
 */
export declare function flushSessionStorageSync(): void;
export declare function loadSession(cwd: string, sessionId: string): Promise<Message[]>;
export declare function loadSessionFromFile(filePath: string): Promise<Message[]>;
export declare function deleteSession(cwd: string, sessionId: string): Promise<boolean>;
/**
 * Delete the last-session.json pointer so Next restart does NOT auto-resume
 * the cleared session.
 */
export declare function deleteLastSession(): Promise<void>;
/**
 * Generate a new unique session ID.
 */
export declare function generateSessionId(): string;
export declare function getCurrentSessionId(): string | null;
export declare function setCurrentSessionId(id: string): void;
export interface LastSessionInfo {
    sessionId: string;
    cwd: string;
    updatedAt: string;
}
/** Save the last session info so --continue can find it */
export declare function saveLastSession(info: LastSessionInfo): Promise<void>;
/** Synchronous version for process.exit paths */
export declare function saveLastSessionSync(info: LastSessionInfo): void;
/** Load the last session info */
export declare function loadLastSession(): Promise<LastSessionInfo | null>;
/** Resolve the last session for a given cwd. Returns sessionId if it matches cwd. */
export declare function getLastSessionForCwd(cwd: string): Promise<string | null>;
//# sourceMappingURL=sessionStorage.d.ts.map