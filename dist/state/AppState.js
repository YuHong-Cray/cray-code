/**
 * AppState — Central state management for Cray Code.
 *
 * Uses a simple Store pattern (similar to Zustand/Redux) with:
 * - Immutable state updates via setState(fn)
 * - Subscription-based reactivity
 * - Sub-agent context isolation
 */
import { getDefaultPermissionContext } from '../types/permission.js';
import { BUILT_IN_AGENTS } from '../tools/AgentTool.js';
// ─── Default State ───────────────────────────────────────────────────────
export function createDefaultAppState(cwd) {
    const sessionId = `cray-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return {
        sessionId,
        startTime: Date.now(),
        cwd: cwd ?? process.cwd(),
        projectRoot: undefined,
        modelConfig: {
            provider: 'generic',
            model: 'claude-sonnet-4-6',
            maxTokens: 8192,
            thinkingEnabled: true,
            apiKey: '',
            baseUrl: '',
        },
        messages: [],
        conversationHistory: [],
        permissionContext: getDefaultPermissionContext(),
        toolPool: [],
        mcpClients: new Map(),
        skills: [],
        availableSkills: [],
        agentDefinitions: Object.entries(BUILT_IN_AGENTS).map(([name, def]) => ({
            name,
            description: def.description,
            allowedTools: def.allowedTools,
        })),
        isSubAgent: false,
        isPlanMode: false,
        isVerbose: false,
        statusText: 'Ready',
        backgroundTasks: new Map(),
        todos: [],
        settings: {
            model: 'claude-sonnet-4-6',
            permissionMode: 'default',
            maxTurns: 200,
            verbose: false,
            theme: 'dark',
        },
    };
}
class Store {
    state;
    listeners = new Set();
    constructor(initialState) {
        this.state = Object.freeze(initialState);
    }
    getState() {
        return this.state;
    }
    setState(updater) {
        const newState = updater(this.state);
        if (newState !== this.state) {
            this.state = Object.freeze(newState);
            this.notify();
        }
    }
    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    notify() {
        for (const listener of this.listeners) {
            try {
                listener(this.state);
            }
            catch {
                // Listener errors shouldn't break the store
            }
        }
    }
}
// ─── Global Store Instance ──────────────────────────────────────────────
let globalStore = null;
/** Initialize the global app state store */
export function initAppState(cwd) {
    globalStore = new Store(createDefaultAppState(cwd));
    return globalStore;
}
/** Get the global store (throws if not initialized) */
export function getStore() {
    if (!globalStore) {
        globalStore = new Store(createDefaultAppState());
    }
    return globalStore;
}
/** Convenience: get current app state */
export function getAppState() {
    return getStore().getState();
}
/** Convenience: update app state */
export function setAppState(updater) {
    getStore().setState(updater);
}
//# sourceMappingURL=AppState.js.map