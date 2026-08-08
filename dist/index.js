#!/usr/bin/env node
/**
 * Cray Code — Main Entry Point
 *
 * Interactive (default):
 *   cray                          # Interactive
 *   cray "hello"                  # Interactive, with first message
 *
 * Non-interactive (--input):
 *   cray --input "你好"                                   # Simple text query
 *   cray --input "帮我分析这个文件" --file "1.txt"          # With text file
 *   cray --input "帮我分析这张图片" --image "1.png"         # With image
 *   cray --input "对比这两个文件" --file "a.py" --file "b.py" # Multiple files
 *
 * Other:
 *   cray --setup                  # Re-run setup
 *   cray --show-welcome           # Banner only
 */
import { Command } from 'commander';
import { resolve } from 'path';
import { readFileSync, existsSync } from 'fs';
import CrayCode from './cray.js';
import { CRAY_TAGLINE, CRAY_VERSION, WELCOME_MESSAGE } from './branding/logo.js';
import { runFirstTimeSetup } from './setup.js';
import { loadConfig, isSetupComplete } from './utils/configStore.js';
const IMAGE_EXT_MAP = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
};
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
    // ─── Non-interactive mode options ──────────────────────────────────────
    .option('--input <text>', 'Send a message and exit (non-interactive mode)')
    .option('--file <path>', 'Attach a text file (repeatable; requires --input)', collect, [])
    .option('--image <path>', 'Attach an image file (repeatable; requires --input)', collect, [])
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
    // ─── Non-interactive mode (--input) ────────────────────────────
    if (options.input) {
        await runNonInteractive(options);
        return;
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
// ─── Helper: collect repeated CLI values ────────────────────────────────
function collect(value, previous) {
    return previous.concat([value]);
}
// ─── Non-interactive mode (--input) ─────────────────────────────────────
async function runNonInteractive(options) {
    const config = loadConfig();
    if (!isSetupComplete()) {
        console.log('Cray Code is not set up. Run `cray --setup` first.\n');
        process.exit(1);
    }
    // Build user content blocks from files/images
    let userContent = options.input;
    const files = options.file ?? [];
    const images = options.image ?? [];
    if (files.length > 0 || images.length > 0) {
        const blocks = [];
        blocks.push({ type: 'text', text: options.input });
        for (const fp of files) {
            const resolved = resolve(fp);
            if (!existsSync(resolved)) {
                console.error(`File not found: ${fp}`);
                process.exit(1);
            }
            const content = readFileSync(resolved, 'utf-8');
            blocks.push({ type: 'text', text: `\n--- File: ${fp} ---\n${content}\n--- End ${fp} ---\n` });
        }
        for (const imgPath of images) {
            const resolved = resolve(imgPath);
            if (!existsSync(resolved)) {
                console.error(`Image not found: ${imgPath}`);
                process.exit(1);
            }
            const ext = imgPath.split('.').pop()?.toLowerCase() ?? '';
            const mediaType = IMAGE_EXT_MAP[ext] ?? 'image/png';
            const buffer = readFileSync(resolved);
            blocks.push({ type: 'text', text: `Image file: ${imgPath}` });
            blocks.push({
                type: 'image',
                source: { type: 'base64', media_type: mediaType, data: buffer.toString('base64') },
            });
        }
        userContent = blocks;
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
    });
    try {
        await cray.initialize();
        // Enable headless auto-approve for tools (user explicitly opted in)
        cray.toolContext.headlessAutoApprove = true;
        console.error(''); // Empty line before output begins
        const { query } = await import('./query.js');
        let finalText = '';
        let turnCount = 0;
        let hasShownTool = false;
        for await (const event of query({
            prompt: options.input,
            userContent,
            context: cray.toolContext,
            model: cray['options']?.model,
            maxTurns: parseInt(options.maxTurns, 10),
            accumulated: true,
        })) {
            switch (event.type) {
                case 'thinking_done': {
                    // Thinking is shown only if there's actual content
                    const preview = (event.fullText ?? '').split('\n')[0]?.trim();
                    if (preview) {
                        console.error(`  └── Thought: ${preview.length > 80 ? preview.slice(0, 77) + '...' : preview}`);
                    }
                    break;
                }
                case 'tool_start': {
                    if (!hasShownTool) {
                        console.error(`  └── Running tools...`);
                        hasShownTool = true;
                    }
                    break;
                }
                case 'text_delta': {
                    process.stdout.write(event.text);
                    break;
                }
                case 'turn_end': {
                    turnCount = event.turn;
                    break;
                }
                case 'error': {
                    console.error(`\n  ✖ Error: ${event.message}`);
                    break;
                }
                case 'done': {
                    // Print newline after streaming text
                    process.stdout.write('\n');
                    // Summary info to stderr so it doesn't interfere with piped output
                    const elapsed = event.elapsedMs ? `(${Math.round(event.elapsedMs / 1000)}s` : '';
                    const tokens = event.totalOutputTokens != null ? `, ${event.totalOutputTokens} output tokens)` : ')';
                    console.error(`  └── Done${elapsed}${tokens}${turnCount > 1 ? `, ${turnCount} turns` : ''}`);
                    // Collect final messages for last-assistant text
                    for (const msg of event.messages) {
                        if (msg.role === 'assistant') {
                            for (const block of msg.content ?? []) {
                                if (block.type === 'text' && block.text?.trim()) {
                                    finalText = block.text;
                                }
                            }
                        }
                    }
                    break;
                }
            }
        }
    }
    catch (err) {
        if (err.name === 'AbortError' || err.message === 'Aborted') {
            console.error('\n  ✖ Cancelled.');
        }
        else {
            console.error(`\n  ✖ ${err.message}`);
            if (options.verbose)
                console.error(err.stack);
        }
        process.exit(1);
    }
    finally {
        await cray.shutdown();
    }
}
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