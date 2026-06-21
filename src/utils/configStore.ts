/**
 * ConfigStore — Persistent configuration for Cray Code.
 *
 * Reads/writes `.cray/settings.json` in the project directory.
 * Stores provider, model, API key, and preferences across sessions.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

// ─── Types ──────────────────────────────────────────────────────────────

export interface CrayConfig {
  /** LLM provider: 'anthropic' | 'openai' | 'ollama' | 'custom' */
  provider: string;

  /** Model name (e.g., 'claude-sonnet-4-6', 'gpt-4o', 'llama3.1') */
  model: string;

  /** API key for the provider */
  apiKey: string;

  /** Custom API base URL (for Ollama, vLLM, etc.) */
  baseUrl?: string;

  /** Permission mode */
  permissionMode: string;

  /** Max agent loop turns */
  maxTurns: number;

  /** Verbose logging */
  verbose: boolean;

  /** Whether setup has been completed */
  setupComplete: boolean;
}

export const DEFAULT_CONFIG: CrayConfig = {
  provider: '',
  model: '',
  apiKey: '',
  baseUrl: '',
  permissionMode: 'default',
  maxTurns: 200,
  verbose: false,
  setupComplete: false,
};

// ─── Known Providers ──────────────────────────────────────────────────

export const KNOWN_PROVIDERS: Record<string, {
  label: string;
  models: string[];
  defaultBaseUrl: string;
  needsApiKey: boolean;
  needsBaseUrl: boolean;
}> = {
  anthropic: {
    label: 'Anthropic (Claude)',
    models: ['claude-sonnet-4-6', 'claude-opus-4-7', 'claude-haiku-4-5-20251001'],
    defaultBaseUrl: '',
    needsApiKey: true,
    needsBaseUrl: false,
  },
  openai: {
    label: 'OpenAI (GPT-4o)',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'o3-mini'],
    defaultBaseUrl: '',
    needsApiKey: true,
    needsBaseUrl: false,
  },
  ollama: {
    label: 'Ollama (本地)',
    models: ['llama3.1', 'qwen2.5', 'deepseek-r1', 'mistral', 'gemma3'],
    defaultBaseUrl: 'http://localhost:11434/v1',
    needsApiKey: false,
    needsBaseUrl: true,
  },
  openrouter: {
    label: 'OpenRouter',
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-4o', 'google/gemini-2.5-pro', 'meta-llama/llama-4-maverick'],
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    needsApiKey: true,
    needsBaseUrl: false,
  },
  deepseek: {
    label: 'DeepSeek',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    needsApiKey: true,
    needsBaseUrl: false,
  },
  custom: {
    label: '自定义 (OpenAI 兼容 API)',
    models: ['gpt-4o', 'claude-sonnet-4-6', 'custom-model'],
    defaultBaseUrl: '',
    needsApiKey: true,
    needsBaseUrl: true,
  },
};

// ─── Path Resolution ─────────────────────────────────────────────────

function getConfigPath(cwd?: string): string {
  // Project-level config takes precedence over home directory
  // Always use home directory for global Cray settings
  const crayDir = join(homedir(), '.cray');
  return join(crayDir, 'settings.json');
}

function ensureConfigDir(): void {
  const crayDir = join(homedir(), '.cray');
  if (!existsSync(crayDir)) {
    mkdirSync(crayDir, { recursive: true });
  }
}

// ─── Read/Write ───────────────────────────────────────────────────────

/** Load config from disk, merging with defaults */
export function loadConfig(cwd?: string): CrayConfig {
  const configPath = getConfigPath(cwd);

  if (!existsSync(configPath)) {
    return { ...DEFAULT_CONFIG };
  }

  try {
    const raw = readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/** Save config to disk */
export function saveConfig(config: CrayConfig): void {
  ensureConfigDir();
  const configPath = getConfigPath();
  writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8');
}

/** Check if setup has been completed */
export function isSetupComplete(cwd?: string): boolean {
  const config = loadConfig(cwd);
  return config.setupComplete && config.provider !== '' && config.apiKey !== '';
}

/** Mask API key for display */
export function maskApiKey(key: string): string {
  if (!key || key.length < 12) return '****';
  return key.slice(0, 6) + '...' + key.slice(-4);
}
