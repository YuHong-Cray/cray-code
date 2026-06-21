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
import { getDefaultPermissionContext } from '../types/permission.js';
import { BUILT_IN_AGENTS } from '../tools/AgentTool.js';

// ─── Todo Types ───────────────────────────────────────────────────────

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

// ─── App State Type ──────────────────────────────────────────────────────

export interface AppState {
  // Session
  sessionId: string;
  startTime: number;
  cwd: string;
  projectRoot?: string;

  // Model
  modelConfig: ModelConfig;
  modelOverride?: string;

  // Conversation
  messages: Message[];
  conversationHistory: ConversationState[];

  // Permissions
  permissionContext: ToolPermissionContext;

  // Tools
  toolPool: ToolDef<any, any>[];
  mcpClients: Map<string, MCPClientInfo>;

  // Skills
  skills: SkillInfo[];
  availableSkills: SkillInfo[];

  // Agents
  agentDefinitions: AgentDefinitionInfo[];
  isSubAgent: boolean;

  // UI State
  isPlanMode: boolean;
  isVerbose: boolean;
  statusText: string;

  // Tasks
  backgroundTasks: Map<string, BackgroundTaskInfo>;

  // Todo tracking (persisted across turns for TodoWrite tool)
  todos: TodoItem[];

  // Settings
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

// ─── Default State ───────────────────────────────────────────────────────

export function createDefaultAppState(cwd?: string): AppState {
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

// ─── Store Implementation ────────────────────────────────────────────────

type Listener = (state: AppState) => void;

class Store {
  private state: AppState;
  private listeners = new Set<Listener>();

  constructor(initialState: AppState) {
    this.state = Object.freeze(initialState) as AppState;
  }

  getState(): AppState {
    return this.state;
  }

  setState(updater: (prev: AppState) => AppState): void {
    const newState = updater(this.state);
    if (newState !== this.state) {
      this.state = Object.freeze(newState) as AppState;
      this.notify();
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // Listener errors shouldn't break the store
      }
    }
  }
}

// ─── Global Store Instance ──────────────────────────────────────────────

let globalStore: Store | null = null;

/** Initialize the global app state store */
export function initAppState(cwd?: string): Store {
  globalStore = new Store(createDefaultAppState(cwd));
  return globalStore;
}

/** Get the global store (throws if not initialized) */
export function getStore(): Store {
  if (!globalStore) {
    globalStore = new Store(createDefaultAppState());
  }
  return globalStore;
}

/** Convenience: get current app state */
export function getAppState(): AppState {
  return getStore().getState();
}

/** Convenience: update app state */
export function setAppState(updater: (prev: AppState) => AppState): void {
  getStore().setState(updater);
}
