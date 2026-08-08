/**
 * TrustDialog — Working directory trust confirmation.
 *
 * Mirrors Claude Code's TrustDialog: on first launch in a directory,
 * asks the user to confirm they trust this folder before the agent is
 * allowed to read, edit, or execute files within it.
 *
 * Trust is persisted to ~/.cray/trusted_projects.json.
 */

import React, { useState, useEffect } from 'react';
import { Box, Text, useInput } from 'ink';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir as osHomedir } from 'os';
import { WELCOME_MESSAGE } from '../branding/logo.js';

// ─── Trust persistence ───────────────────────────────────────────────

const TRUST_FILE = join(osHomedir(), '.cray', 'trusted_projects.json');

function normalizeDir(dir: string): string {
  return dir
    .replace(/\\/g, '/')     // Windows backslash → forward slash
    .replace(/\/$/, '')      // Strip trailing slash
    .replace(/\/+/g, '/');   // Collapse multiple slashes
}

export function isDirectoryTrusted(dir: string): boolean {
  try {
    if (existsSync(TRUST_FILE)) {
      const trusted: string[] = JSON.parse(readFileSync(TRUST_FILE, 'utf-8'));
      const needle = normalizeDir(dir);
      return trusted.some(d => normalizeDir(d) === needle);
    }
  } catch { /* disk error = not trusted */ }
  return false;
}

export function trustDirectory(dir: string): void {
  const normalized = normalizeDir(dir);
  const dirs = new Set<string>();
  try {
    if (existsSync(TRUST_FILE)) {
      for (const d of JSON.parse(readFileSync(TRUST_FILE, 'utf-8'))) {
        dirs.add(normalizeDir(d));
      }
    }
  } catch { /* start fresh */ }
  dirs.add(normalized);
  mkdirSync(join(osHomedir(), '.cray'), { recursive: true, mode: 0o700 });
  writeFileSync(TRUST_FILE, JSON.stringify([...dirs], null, 2), { encoding: 'utf-8', mode: 0o600 });
}

// ─── Component ───────────────────────────────────────────────────────

interface Props {
  cwd: string;
  onAccept: () => void;
  onReject: () => void;
}

export const TrustDialog: React.FC<Props> = ({ cwd, onAccept, onReject }) => {
  const [selected, setSelected] = useState(0); // 0 = "Yes", 1 = "No"
  const isHomeDir = cwd.replace(/\\/g, '/') === osHomedir().replace(/\\/g, '/');

  useInput((input, key) => {
    if (key.upArrow || key.downArrow || key.tab) {
      setSelected(prev => prev === 0 ? 1 : 0);
      return;
    }
    if (key.return) {
      if (selected === 0) onAccept(); else onReject();
      return;
    }
    if (input.toLowerCase() === 'y') { onAccept(); return; }
    if (input.toLowerCase() === 'n') { onReject(); return; }
  });

  const lineSep = '─'.repeat(60);

  return (
    <Box flexDirection="column" padding={1}>
      {/* Cray Logo + Tagline + Features */}
      <Box flexDirection="column" marginBottom={1}>
        <Text color="#6C5CE7">{WELCOME_MESSAGE}</Text>
      </Box>

      <Box overflowX="hidden"><Text dimColor>{lineSep}</Text></Box>

      {/* Trust prompt */}
      <Box flexDirection="column" marginY={1}>
        <Box><Text bold color="#FDCB6E">Accessing workspace:</Text></Box>
        <Box marginTop={1}><Text bold>{cwd}</Text></Box>
      </Box>

      <Box overflowX="hidden"><Text dimColor>{lineSep}</Text></Box>

      <Box marginTop={1} flexDirection="column">
        <Box>
          <Text>
            Quick safety check: Is this a project you created or one you trust?
          </Text>
        </Box>
        <Box marginTop={1}>
          <Text dimColor>
            {isHomeDir
              ? '⚠ You are in your HOME directory. Cray Code can access ALL your files.'
              : 'Cray Code will be able to read, edit, and execute files here.'}
          </Text>
        </Box>
        {isHomeDir && (
          <Box marginTop={1}>
            <Text dimColor>Consider launching cray from a project folder instead.</Text>
          </Box>
        )}
      </Box>

      <Box marginTop={1}><Text dimColor>{lineSep}</Text></Box>

      {/* Options */}
      <Box marginTop={1} flexDirection="column">
        <Box>
          <Text color={selected === 0 ? '#FDCB6E' : undefined} bold={selected === 0}>
            {selected === 0 ? '▶' : ' '}  Yes, I trust this folder
          </Text>
        </Box>
        <Box>
          <Text color={selected === 1 ? '#FDCB6E' : undefined} bold={selected === 1}>
            {selected === 1 ? '▶' : ' '}  No, exit
          </Text>
        </Box>
      </Box>

      <Box marginTop={1}>
        <Text dimColor>↑↓ navigate  ·  Enter confirm  ·  Y/N quick select</Text>
      </Box>
    </Box>
  );
};
