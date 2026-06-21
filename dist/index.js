#!/usr/bin/env node
/**
 * Cray Code — Main Entry Point
 *
 * Always launches the interactive React/Ink terminal UI.
 * If a prompt argument is given, it's sent as the first message
 * and the REPL stays open for follow-up.
 *
 * Usage:
 *   cray                          # Interactive
 *   cray "hello"                  # Interactive, with first message
 *   cray --setup                  # Re-run setup
 *   cray --show-welcome           # Banner only
 */
import { Command } from 'commander';
import { resolve } from 'path';
import CrayCode from './cray.js';
import { CRAY_TAGLINE, CRAY_VERSION, WELCOME_MESSAGE } from './branding/logo.js';
import { runFirstTimeSetup } from './setup.js';
import { loadConfig, isSetupComplete } from './utils/configStore.js';
const program = new Command();
program
    .name('cray')
    .description(CRAY_TAGLINE)
    .version(CRAY_VERSION)
    .argument('[prompt]', 'First message to send, then stay interactive')
    .option('-m, --model <model>', 'Override the configured model')
    .option('-d, --dir <directory>', 'Working directory')
    .option('-p, --permission <mode>', 'Permission mode', 'default')
    .option('-v, --verbose', 'Enable verbose logging', false)
    .option('--max-turns <number>', 'Max agent turns', '25')
    .option('--resume <sessionId>', 'Resume a previous conversation by session ID')
    .option('-c, --continue', 'Continue the most recent session (auto-detected by directory)')
    .option('--setup', 'Re-run the setup wizard')
    .option('--show-welcome', 'Show welcome banner and exit')
    .option('--list-sessions', 'List saved sessions and exit')
    .action(async (prompt, options) => {
    if (options.showWelcome) {
        showWelcome();
        return;
    }
    if (options.setup) {
        await runFirstTimeSetup();
        return;
    }
    // --list-sessions
    if (options.listSessions) {
        const { listSessions } = await import('./services/sessionStorage.js');
        const sessions = await listSessions(resolve(options.dir));
        if (!sessions.length) {
            console.log('No saved sessions.');
        }
        else {
            console.log(`Saved sessions (${sessions.length}):\n`);
            for (let i = 0; i < sessions.length; i++) {
                const s = sessions[i];
                const date = new Date(s.updatedAt).toLocaleString();
                console.log(`  ${i + 1}. [${date}]  ${s.firstPrompt.slice(0, 80)}`);
                console.log(`     ID: ${s.sessionId}  ·  ${s.messageCount} msgs\n`);
            }
        }
        process.exit(0);
    }
    // Ensure setup
    if (!isSetupComplete()) {
        console.clear();
        const config = await runFirstTimeSetup();
        if (!config.setupComplete || !config.apiKey) {
            console.log('\n  Setup incomplete. Run `cray --setup` to try again.\n');
            process.exit(0);
        }
    }
    const config = loadConfig();
    // Auto-continue: when `--continue` is passed or no explicit --resume is
    // given, detect the last session from the same working directory.
    let resumeId = options.resume;
    const shouldContinue = options.continue || !resumeId;
    if (shouldContinue) {
        try {
            const { loadLastSession } = await import('./services/sessionStorage.js');
            const resolvedCwd = options.dir ? resolve(options.dir) : process.cwd();
            const last = await loadLastSession();
            if (last) {
                const normalLast = last.cwd.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
                const normalCwd = resolvedCwd.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
                if (normalLast === normalCwd) {
                    resumeId = last.sessionId;
                }
            }
        }
        catch { /* no last session — fresh start */ }
    }
    const cray = new CrayCode({
        cwd: options.dir ? resolve(options.dir) : process.cwd(),
        provider: config.provider,
        model: options.model ?? config.model,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        permissionMode: (options.permission ?? config.permissionMode),
        maxTurns: parseInt(options.maxTurns, 10),
        verbose: options.verbose,
        resumeSessionId: resumeId,
    });
    try {
        await cray.initialize();
        await runInteractive(cray, prompt || undefined);
    }
    catch (err) {
        console.error(`\nCray Code error: ${err.message}`);
        if (options.verbose)
            console.error(err.stack);
        process.exit(1);
    }
    finally {
        await cray.shutdown();
    }
});
// ─── Interactive (React/Ink terminal UI) ─────────────────────────────
async function runInteractive(cray, initialPrompt) {
    const { mountReplScreen } = await import('./screens/ReplScreen.js');
    const { unmount } = mountReplScreen(cray, initialPrompt);
    const onSigint = async () => {
        try {
            await cray.shutdown();
        }
        catch {
            process.exit(0);
        }
    };
    process.once('SIGINT', onSigint);
    await new Promise((resolve) => {
        cray.once('shutdown', () => { unmount(); resolve(); });
    });
    process.off('SIGINT', onSigint);
}
// ─── Welcome Banner ──────────────────────────────────────────────────
function showWelcome() {
    console.log(WELCOME_MESSAGE);
    console.log();
}
// ─── Startup ─────────────────────────────────────────────────────────
program.parse();
//# sourceMappingURL=index.js.map