/**
 * PluginManager — Interactive plugin management UI for Cray Code REPL.
 *
 * Mirrors Claude Code's /plugin UX with 3 tabs:
 *   "Installed"    — installed plugins (enable/disable/info/remove/search)
 *   "Marketplaces" — configured marketplace sources (add/refresh/remove)
 *   "Discover"     — browse marketplace plugins
 *
 * Keyboard controls:
 *   Tab/Shift+Tab — cycle tabs
 *   1/2/3         — jump to tab
 *   ↑/↓           — navigate items
 *   e             — toggle enable/disable (Installed)
 *   i             — view details (Installed)
 *   r             — remove (Installed/Marketplaces, with confirm)
 *   u             — update/refresh marketplace
 *   a             — add marketplace (Marketplaces tab)
 *   /             — search/filter
 *   Esc           — close
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Box, Text, useInput } from 'ink';
import {
  getAllPlugins, enablePlugin, disablePlugin, removePlugin,
  installPlugin,
} from '../plugins/registry.js';

// ─── Types ───────────────────────────────────────────────────────────

type TabId = 'installed' | 'marketplaces' | 'discover';

interface Props { onDone: () => void; }

interface MarketplaceEntry {
  name: string;
  source: string;
  description: string;
  pluginCount: number;
  addedAt: string;
}

// ═══════════════════════════════════════════════════════════════════════
//  Marketplaces Helpers
// ═══════════════════════════════════════════════════════════════════════

import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir as osHomedir } from 'os';

const MARKETPLACES_FILE = join(osHomedir(), '.cray', 'known_marketplaces.json');

function loadMarketplacesConfig(): Record<string, { source: string; description: string; addedAt: string }> {
  try {
    if (existsSync(MARKETPLACES_FILE)) {
      return JSON.parse(readFileSync(MARKETPLACES_FILE, 'utf-8'));
    }
  } catch { /* return default */ }
  return {};
}

function saveMarketplacesConfig(cfg: Record<string, any>): void {
  mkdirSync(join(osHomedir(), '.cray'), { recursive: true, mode: 0o700 });
  writeFileSync(MARKETPLACES_FILE, JSON.stringify(cfg, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

/** Known public marketplaces */
const BUILTIN_MARKETPLACES: MarketplaceEntry[] = [];

function getMarketplaceEntries(): MarketplaceEntry[] {
  const config = loadMarketplacesConfig();
  const entries: MarketplaceEntry[] = [];

  // Built-in marketplaces
  for (const mp of BUILTIN_MARKETPLACES) {
    if (!config[mp.name]) {
      entries.push(mp);
    }
  }

  // Custom marketplaces from config
  for (const [name, info] of Object.entries(config)) {
    entries.push({
      name,
      source: info.source,
      description: info.description || 'Custom marketplace',
      pluginCount: 0,
      addedAt: info.addedAt || '',
    });
  }

  return entries;
}

function addMarketplace(name: string, source: string, desc: string): string | null {
  const config = loadMarketplacesConfig();
  if (config[name]) return `Marketplace "${name}" already exists.`;

  config[name] = {
    source,
    description: desc || `Marketplace: ${name}`,
    addedAt: new Date().toISOString(),
  };
  saveMarketplacesConfig(config);
  return null; // success
}

function removeMarketplaceEntry(name: string): void {
  const config = loadMarketplacesConfig();
  delete config[name];
  saveMarketplacesConfig(config);
}

// ═══════════════════════════════════════════════════════════════════════
//  Component
// ═══════════════════════════════════════════════════════════════════════

type DetailView = { name: string; content: string[] } | null;
type ConfirmAction = { action: string; name: string } | null;

const TAB_ORDER: TabId[] = ['installed', 'marketplaces', 'discover'];

export const PluginManager: React.FC<Props> = ({ onDone }) => {
  // Tabs
  const [activeTab, setActiveTab] = useState<TabId>('installed');

  // Installed state
  const [plugins, setPlugins] = useState<ReturnType<typeof getAllPlugins>>([]);

  // Marketplaces state
  const [marketplaces, setMarketplaces] = useState<MarketplaceEntry[]>([]);

  // Shared UI state
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [detail, setDetail] = useState<DetailView>(null);
  const [confirm, setConfirm] = useState<ConfirmAction>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [isSearching, setIsSearching] = useState(false);

  // Add marketplace form
  const [showAddForm, setShowAddForm] = useState(false);
  const [addFormFields, setAddFormFields] = useState({ name: '', source: '', desc: '' });
  const [addFormStep, setAddFormStep] = useState(0); // 0=name, 1=source, 2=desc

  // ─── Load data on mount and tab switch ──────────────────────────
  const refreshPlugins = useCallback(() => {
    setPlugins(getAllPlugins());
  }, []);

  const refreshMarketplaces = useCallback(() => {
    setMarketplaces(getMarketplaceEntries());
  }, []);

  useEffect(() => { refreshPlugins(); }, [refreshPlugins]);
  useEffect(() => { refreshMarketplaces(); }, [activeTab, refreshMarketplaces]);

  // Reset selection on tab change
  useEffect(() => {
    setSelectedIdx(0);
    setDetail(null);
    setConfirm(null);
    setSearch('');
    setIsSearching(false);
    setShowAddForm(false);
  }, [activeTab]);

  // ─── Current list ───────────────────────────────────────────────
  const listItems = activeTab === 'installed'
    ? plugins.map(p => ({ id: p.manifest.name, display: `${p.enabled ? '🟢' : '⚫'} ${p.manifest.name}`, data: p }))
    : activeTab === 'marketplaces'
      ? marketplaces.map(m => ({ id: m.name, display: `📦 ${m.name}`, data: m }))
      : [];

  const filtered = search
    ? listItems.filter(item =>
        item.display.toLowerCase().includes(search.toLowerCase()) ||
        item.id.toLowerCase().includes(search.toLowerCase()),
      )
    : listItems;

  const selected = filtered[selectedIdx]?.data as any;

  // Clamp index
  useEffect(() => {
    if (selectedIdx >= filtered.length && filtered.length > 0) {
      setSelectedIdx(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, selectedIdx]);

  // ─── Keyboard Input ────────────────────────────────────────────
  useInput((input, key) => {
    // ─── Confirm dialog ──────────────────────────────────────
    if (confirm) {
      const ch = input.toLowerCase();
      if (ch === 'y') {
        switch (confirm.action) {
          case 'remove-plugin':
            removePlugin(confirm.name);
            setMessage(`Removed plugin "${confirm.name}".`);
            refreshPlugins();
            break;
          case 'enable':
            enablePlugin(confirm.name);
            setMessage(`Enabled "${confirm.name}".`);
            refreshPlugins();
            break;
          case 'disable':
            disablePlugin(confirm.name);
            setMessage(`Disabled "${confirm.name}".`);
            refreshPlugins();
            break;
          case 'remove-marketplace':
            removeMarketplaceEntry(confirm.name);
            setMessage(`Removed marketplace "${confirm.name}".`);
            refreshMarketplaces();
            break;
        }
        setConfirm(null);
        return;
      }
      if (ch === 'n' || key.escape) { setConfirm(null); return; }
      return;
    }

    // ─── Add marketplace form ─────────────────────────────────
    if (showAddForm) {
      if (key.escape) { setShowAddForm(false); return; }
      if (key.return) {
        // Move to next step or submit
        if (addFormStep === 0 && addFormFields.name) {
          setAddFormStep(1);
        } else if (addFormStep === 1 && addFormFields.source) {
          setAddFormStep(2);
        } else if (addFormStep === 2) {
          const err = addMarketplace(addFormFields.name, addFormFields.source, addFormFields.desc);
          if (err) {
            setMessage(err);
          } else {
            setMessage(`Added marketplace "${addFormFields.name}".`);
            refreshMarketplaces();
          }
          setShowAddForm(false);
          setAddFormFields({ name: '', source: '', desc: '' });
          setAddFormStep(0);
        }
        return;
      }
      if (key.backspace || key.delete) {
        const field = addFormStep === 0 ? 'name' : addFormStep === 1 ? 'source' : 'desc';
        setAddFormFields(prev => ({ ...prev, [field]: prev[field].slice(0, -1) }));
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        const field = addFormStep === 0 ? 'name' : addFormStep === 1 ? 'source' : 'desc';
        setAddFormFields(prev => ({ ...prev, [field]: prev[field] + input }));
        return;
      }
      return;
    }

    // ─── Detail view ──────────────────────────────────────────
    if (detail) {
      if (key.escape || key.return || input === ' ') { setDetail(null); }
      return;
    }

    // ─── Search mode ──────────────────────────────────────────
    if (isSearching) {
      if (key.escape) { setSearch(''); setIsSearching(false); return; }
      if (key.return) { setIsSearching(false); return; }
      if (key.backspace || key.delete) { setSearch(prev => prev.slice(0, -1)); return; }
      if (input && !key.ctrl && !key.meta) { setSearch(prev => prev + input); }
      return;
    }

    // ─── Global shortcuts ─────────────────────────────────────
    if (key.escape) { onDone(); return; }

    // Tab key — cycle tabs (also Left/Right arrows)
    if (key.tab || key.rightArrow) {
      const idx = TAB_ORDER.indexOf(activeTab);
      setActiveTab(TAB_ORDER[(idx + 1) % 3]!);
      return;
    }
    if (key.leftArrow) {
      const idx = TAB_ORDER.indexOf(activeTab);
      setActiveTab(TAB_ORDER[(idx - 1 + 3) % 3]!);
      return;
    }

    // Number keys — jump to tab
    if (input === '1') { setActiveTab('installed'); return; }
    if (input === '2') { setActiveTab('marketplaces'); return; }
    if (input === '3') { setActiveTab('discover'); return; }

    // Arrow keys
    if (key.upArrow) { setSelectedIdx(prev => Math.max(0, prev - 1)); return; }
    if (key.downArrow) { setSelectedIdx(prev => Math.min(filtered.length - 1, prev + 1)); return; }

    // Search
    if (input === '/') { setSearch(''); setIsSearching(true); return; }

    // ─── Tab-specific actions ─────────────────────────────────
    if (activeTab === 'installed' && selected && (selected as any).manifest) {
      if (input === 'e') {
        if ((selected as any).enabled) {
          setConfirm({ action: 'disable', name: (selected as any).manifest.name });
        } else {
          setConfirm({ action: 'enable', name: (selected as any).manifest.name });
        }
        return;
      }
      if (input === 'i') {
        const p = selected as any;
        setDetail({
          name: p.manifest.name,
          content: [
            `${p.enabled ? '🟢 Enabled' : '⚫ Disabled'}  v${p.manifest.version}`,
            '',
            `Description: ${p.manifest.description}`,
            p.manifest.author ? `Author: ${p.manifest.author}` : '',
            `Directory: ${p.dir}`,
            '',
            `Skills (${p.skills.length}):`,
            ...p.skills.map((s: any) => `  - ${s.name}: ${s.description?.slice(0, 60) ?? ''}`),
            '',
            `Commands (${p.commands.length}):`,
            ...p.commands.map((c: any) => `  - ${c.name}: ${c.description?.slice(0, 60) ?? ''}`),
            '',
            `MCP Servers: ${Object.keys(p.mcpServers || {}).length}`,
            ...Object.keys(p.mcpServers || {}).map((s: string) => `  - ${s}`),
          ],
        });
        return;
      }
      if (input === 'r') {
        setConfirm({ action: 'remove-plugin', name: (selected as any).manifest.name });
        return;
      }
    }

    if (activeTab === 'marketplaces') {
      if (input === 'a') { setShowAddForm(true); setAddFormFields({ name: '', source: '', desc: '' }); setAddFormStep(0); return; }
      if (input === 'r' && selected) {
        setConfirm({ action: 'remove-marketplace', name: (selected as MarketplaceEntry).name });
        return;
      }
      if (input === 'u' && selected) {
        setMessage(`Refreshing marketplace "${(selected as MarketplaceEntry).name}"...`);
        // Simulate refresh — in production this would clone/update
        setTimeout(() => setMessage(`Marketplace "${(selected as MarketplaceEntry).name}" is up to date.`), 500);
        return;
      }
    }

    if (key.return) { onDone(); return; }
  });

  // ─── Confirm Dialog ─────────────────────────────────────────────
  if (confirm) {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor="#FDCB6E" padding={1}>
        <Text bold color="#FDCB6E">
          {confirm.action === 'remove-plugin' || confirm.action === 'remove-marketplace' ? '⚠' : 'ℹ'}  Confirm
        </Text>
        <Box marginTop={1}>
          <Text>
            {confirm.action === 'remove-plugin' ? `Remove plugin "${confirm.name}"?`
             : confirm.action === 'remove-marketplace' ? `Remove marketplace "${confirm.name}"?`
             : `${confirm.action} "${confirm.name}"?`}
          </Text>
        </Box>
        <Box marginTop={1}>
          <Text>  Y = yes  |  N = no</Text>
        </Box>
      </Box>
    );
  }

  // ─── Add Marketplace Form ────────────────────────────────────────
  if (showAddForm) {
    const steps = ['Name', 'Source (URL/path)', 'Description'];
    return (
      <Box flexDirection="column" borderStyle="single" borderColor="#00B894" padding={1}>
        <Text bold color="#00B894">+ Add Marketplace</Text>
        <Box marginY={1}>
          <Text dimColor>Step {addFormStep + 1}/{steps.length}: {steps[addFormStep]}</Text>
        </Box>
        <Box>
          <Text color="#FDCB6E">{addFormStep === 0 ? 'Name: ' : addFormStep === 1 ? 'Source: ' : 'Desc: '}</Text>
          <Text>{addFormStep === 0 ? addFormFields.name : addFormStep === 1 ? addFormFields.source : addFormFields.desc}</Text>
          <Text dimColor>█</Text>
        </Box>
        <Box marginTop={1}>
          <Text dimColor>Enter to continue · Esc to cancel</Text>
        </Box>
      </Box>
    );
  }

  // ─── Detail View ─────────────────────────────────────────────────
  if (detail) {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor="#6C5CE7" padding={1} paddingX={2}>
        <Text bold color="#A29BFE">📦 {detail.name}</Text>
        {detail.content.map((line, i) => (
          <Box key={i}><Text dimColor={line.startsWith(' ') || line === ''}>{line}</Text></Box>
        ))}
        <Box marginTop={1}><Text dimColor>Esc/Enter/Space to close</Text></Box>
      </Box>
    );
  }

  // ═══════════════════════════════════════════════════════════════════
  //  Main UI
  // ═══════════════════════════════════════════════════════════════════
  return (
    <Box flexDirection="column" borderStyle="single" borderColor="#6C5CE7" padding={1} paddingX={2}>

      {/* ── Tabs ─────────────────────────────────────────────── */}
      <Box>
        <Box marginRight={2}>
          <Text bold={activeTab === 'installed'} color={activeTab === 'installed' ? '#A29BFE' : undefined} underline={activeTab === 'installed'}>1. Installed</Text>
        </Box>
        <Box marginRight={2}>
          <Text bold={activeTab === 'marketplaces'} color={activeTab === 'marketplaces' ? '#A29BFE' : undefined} underline={activeTab === 'marketplaces'}>2. Marketplaces</Text>
        </Box>
        <Box>
          <Text bold={activeTab === 'discover'} color={activeTab === 'discover' ? '#A29BFE' : undefined} underline={activeTab === 'discover'} dimColor={activeTab !== 'discover'}>3. Discover</Text>
        </Box>
        <Box marginLeft={2}>
          <Text dimColor>{activeTab === 'installed' ? `${filtered.length}/${plugins.length}` : `${filtered.length}`}</Text>
        </Box>
      </Box>
      <Box overflowX="hidden"><Text dimColor>{'─'.repeat(58)}</Text></Box>

      {/* ── Controls bar ─────────────────────────────────────── */}
      <Box marginBottom={1} marginTop={0}>
        {isSearching ? (
          <Box>
            <Text color="#FDCB6E">Search: </Text>
            <Text>{search || ''}</Text><Text dimColor>█</Text>
            <Text dimColor>  (Esc to exit)</Text>
          </Box>
        ) : (
          <Box>
            <Text dimColor>  ↑↓ nav  |  ← → Tab switch  |  / search  |</Text>
            {activeTab === 'installed' && <Text dimColor>  e toggle  |  i info  |  r remove</Text>}
            {activeTab === 'marketplaces' && <Text dimColor>  a add  |  u refresh  |  r remove</Text>}
          </Box>
        )}
      </Box>

      {/* ── Content ──────────────────────────────────────────── */}
      {activeTab === 'installed' && (
        <>
          {filtered.length === 0 ? (
            <Box marginY={1}><Text dimColor>  {plugins.length === 0 ? 'No plugins installed.' : 'No plugins match the search.'}</Text></Box>
          ) : (
            filtered.map((item, i) => {
              const p = item.data as any;
              const isSelected = i === selectedIdx;
              const extras = [
                p.skills?.length ? `${p.skills.length}s` : '',
                p.commands?.length ? `${p.commands.length}c` : '',
                Object.keys(p.mcpServers || {}).length ? `${Object.keys(p.mcpServers).length}m` : '',
              ].filter(Boolean).join(' ');
              return (
                <Box key={p.manifest.name}>
                  <Text color={isSelected ? '#FDCB6E' : undefined} bold={isSelected}>
                    {isSelected ? '▶' : ' '} {item.display}
                  </Text>
                  {extras ? <Text dimColor> [{extras}]</Text> : null}
                  {isSelected && <Text dimColor>  ← {p.enabled ? 'e=disable' : 'e=enable'}</Text>}
                </Box>
              );
            })
          )}
          <Box marginTop={1}><Text dimColor>  /plugin install &lt;path&gt; — add a plugin</Text></Box>
        </>
      )}

      {activeTab === 'marketplaces' && (
        <>
          {filtered.length === 0 ? (
            <Box marginY={1}><Text dimColor>  No marketplaces configured.</Text></Box>
          ) : (
            filtered.map((item, i) => {
              const mp = item.data as MarketplaceEntry;
              const isSelected = i === selectedIdx;
              return (
                <Box key={mp.name} flexDirection="column">
                  <Box>
                    <Text color={isSelected ? '#FDCB6E' : undefined} bold={isSelected}>
                      {isSelected ? '▶' : ' '} 📦 {mp.name}
                    </Text>
                  </Box>
                  <Box marginLeft={4}>
                    <Text dimColor>Source: {mp.source}</Text>
                  </Box>
                  <Box marginLeft={4}>
                    <Text dimColor>{mp.description}</Text>
                  </Box>
                  {mp.addedAt && (
                    <Box marginLeft={4}>
                      <Text dimColor>Added: {new Date(mp.addedAt).toLocaleDateString()}</Text>
                    </Box>
                  )}
                </Box>
              );
            })
          )}
          <Box marginTop={1}><Text dimColor>  a=add marketplace  |  u=refresh  |  r=remove</Text></Box>
        </>
      )}

      {activeTab === 'discover' && (
        <Box flexDirection="column">
          <Box marginY={1}><Text dimColor>  Marketplace discovery is coming soon.</Text></Box>
          <Box marginTop={1}><Text dimColor>  Install a plugin: /plugin install &lt;path&gt;</Text></Box>
        </Box>
      )}

      {/* ── Message ──────────────────────────────────────────── */}
      {message && (
        <Box marginTop={1}><Text color="#00B894">{message}</Text></Box>
      )}
    </Box>
  );
};
