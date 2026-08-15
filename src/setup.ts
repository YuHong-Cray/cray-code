/**
 * First-run Setup Wizard for Cray Code.
 *
 * Runs interactively the first time Cray Code is started (or via /setup command).
 * Prompts the user to:
 *  1. Pick an LLM provider
 *  2. Select a model
 *  3. Enter an API key (if needed)
 *  4. Optionally set a custom Base URL
 */

import * as readline from 'readline';
import { WELCOME_MESSAGE } from './branding/logo.js';
import {
  type CrayConfig,
  KNOWN_PROVIDERS,
  loadConfig,
  saveConfig,
  maskApiKey,
} from './utils/configStore.js';

export interface SetupResult {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
}

// ─── Main Setup Entry ──────────────────────────────────────────────────

/** Run the interactive setup wizard. Returns the resolved config. */
export async function runFirstTimeSetup(cwd?: string): Promise<CrayConfig> {
  const existing = loadConfig(cwd);
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const ask = (q: string): Promise<string> =>
    new Promise((resolve) => rl.question(q, resolve));

  console.clear();
  console.log(WELCOME_MESSAGE);
  console.log();
  console.log('  Welcome to Cray Code!\n');
  console.log('  This appears to be your first time running Cray Code.');
  console.log('  Let\'s set up your LLM connection.\n');
  console.log('─'.repeat(56));

  try {
    // Step 1: Pick provider
    const provider = await pickProvider(ask, existing.provider);

    // Step 2: Pick model
    const model = await pickModel(ask, provider, existing.model);

    // Step 3: API key (if needed). Prefer an environment-variable reference
    // so the secret is never persisted into settings.json.
    let apiKey = existing.apiKey ?? '';
    let apiKeyEnv = existing.apiKeyEnv;
    if (KNOWN_PROVIDERS[provider]?.needsApiKey) {
      const envName = process.env.CRAY_API_KEY
        ? 'CRAY_API_KEY'
        : process.env.DEEPSEEK_API_KEY
          ? 'DEEPSEEK_API_KEY'
          : undefined;
      if (envName) {
        apiKeyEnv = envName;
        apiKey = '';
        console.log(`\n  Using API key from environment variable ${envName} (not saved to disk).`);
      } else {
        apiKey = await askForApiKey(ask, provider, apiKey);
      }
    }

    // Step 4: Base URL (if needed)
    let baseUrl = existing.baseUrl ?? '';
    if (KNOWN_PROVIDERS[provider]?.needsBaseUrl) {
      baseUrl = await askForBaseUrl(ask, provider, existing.baseUrl);
    }

    // Save
    const config: CrayConfig = {
      ...existing,
      provider,
      model,
      apiKey,
      apiKeyEnv,
      baseUrl,
      setupComplete: true,
    };

    saveConfig(config);

    console.log('\n' + '─'.repeat(56));
    console.log('  Setup complete!\n');
    console.log(`  Provider:  ${KNOWN_PROVIDERS[provider]?.label ?? provider}`);
    console.log(`  Model:     ${model}`);
    if (apiKey) console.log(`  API Key:   ${maskApiKey(apiKey)}`);
    else if (apiKeyEnv) console.log(`  API Key:   <from ${apiKeyEnv}>`);
    if (baseUrl) console.log(`  Base URL:  ${baseUrl}`);
    console.log('\n  Config saved to ~/.cray/settings.json');
    console.log('  You can re-run setup anytime with /setup');
    console.log('─'.repeat(56));
    console.log();

    return config;
  } finally {
    rl.close();
  }
}

// ─── Interactive Steps ─────────────────────────────────────────────────

async function pickProvider(
  ask: (q: string) => Promise<string>,
  currentProvider: string,
): Promise<string> {
  console.log('\n  Available LLM providers:\n');

  const providers = Object.entries(KNOWN_PROVIDERS);
  providers.forEach(([key, info], i) => {
    const marker = currentProvider === key ? ' (current)' : '';
    console.log(`  ${i + 1}. ${info.label}${marker}`);
  });

  console.log();
  const answer = await ask(
    `  Choose a provider [${currentProvider || '1'}-${providers.length}]: `,
  );

  const index = parseInt(answer, 10);
  if (index >= 1 && index <= providers.length) {
    return providers[index - 1][0];
  }

  // Try name matching
  const matched = providers.find(
    ([key]) => key.toLowerCase() === answer.toLowerCase().trim(),
  );
  if (matched) return matched[0];

  // Default
  if (currentProvider) return currentProvider;
  console.log('  Invalid choice, defaulting to DeepSeek.\n');
  return 'deepseek';
}

async function pickModel(
  ask: (q: string) => Promise<string>,
  provider: string,
  currentModel: string,
): Promise<string> {
  const info = KNOWN_PROVIDERS[provider];
  if (!info) return currentModel || 'claude-sonnet-4-6';

  const models = info.models;
  const isCustomProvider = provider === 'custom' || provider === 'ollama';

  if (isCustomProvider) {
    console.log(`\n  Known models for ${info.label}: ${models.join(', ')}`);
    const answer = await ask(`  Enter model name [${currentModel || models[0]}]: `);
    return answer.trim() || currentModel || models[0];
  }

  console.log(`\n  Available models for ${info.label}:\n`);
  models.forEach((m, i) => {
    const marker = currentModel === m ? ' (current)' : '';
    console.log(`  ${i + 1}. ${m}${marker}`);
  });

  console.log('\n  Or type a custom model name.\n');
  const answer = await ask(`  Choose a model [${currentModel || '1'}]: `);

  const index = parseInt(answer, 10);
  if (index >= 1 && index <= models.length) {
    return models[index - 1];
  }

  if (answer.trim()) return answer.trim();
  return currentModel || models[0];
}

async function askForApiKey(
  ask: (q: string) => Promise<string>,
  provider: string,
  currentKey: string,
): Promise<string> {
  const info = KNOWN_PROVIDERS[provider];
  console.log(`\n  ${info?.label ?? provider} requires an API key.`);

  if (currentKey) {
    console.log(`  Current key: ${maskApiKey(currentKey)}`);
    const answer = await ask('  Press Enter to keep current key, or paste a new one: ');
    if (answer.trim()) return answer.trim();
    return currentKey;
  }

  console.log('  Paste your API key below (input will be hidden).');
  console.log('  You can also set the CRAY_API_KEY environment variable.\n');

  // Try env var first
  const envKey = process.env.CRAY_API_KEY;
  if (envKey) {
    console.log('  Found CRAY_API_KEY in environment. Using that.');
    return envKey;
  }

  const answer = await ask('  API Key: ');
  return answer.trim();
}

async function askForBaseUrl(
  ask: (q: string) => Promise<string>,
  provider: string,
  currentBaseUrl?: string,
): Promise<string> {
  const info = KNOWN_PROVIDERS[provider];
  const defaultUrl = info?.defaultBaseUrl ?? '';

  if (currentBaseUrl || defaultUrl) {
    const display = currentBaseUrl || defaultUrl;
    const answer = await ask(`  Base URL [${display}]: `);
    return answer.trim() || display;
  }

  const answer = await ask('  API Base URL (e.g., http://localhost:11434/v1): ');
  return answer.trim();
}

// ─── Quick Re-setup (from /setup command) ────────────────────────────

/** Lightweight re-setup without the welcome banner. */
export async function runReSetup(cwd?: string): Promise<CrayConfig> {
  console.log('\n  Reconfiguring Cray Code...\n');
  return runFirstTimeSetup(cwd);
}
