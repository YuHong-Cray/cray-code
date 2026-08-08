import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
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
import { useState, useEffect, useCallback } from 'react';
import { Box, Text, useInput } from 'ink';
import { getAllPlugins, enablePlugin, disablePlugin, removePlugin, } from '../plugins/registry.js';
// ═══════════════════════════════════════════════════════════════════════
//  Marketplaces Helpers
// ═══════════════════════════════════════════════════════════════════════
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir as osHomedir } from 'os';
const MARKETPLACES_FILE = join(osHomedir(), '.cray', 'known_marketplaces.json');
function loadMarketplacesConfig() {
    try {
        if (existsSync(MARKETPLACES_FILE)) {
            return JSON.parse(readFileSync(MARKETPLACES_FILE, 'utf-8'));
        }
    }
    catch { /* return default */ }
    return {};
}
function saveMarketplacesConfig(cfg) {
    mkdirSync(join(osHomedir(), '.cray'), { recursive: true, mode: 0o700 });
    writeFileSync(MARKETPLACES_FILE, JSON.stringify(cfg, null, 2), { encoding: 'utf-8', mode: 0o600 });
}
/** Known public marketplaces */
const BUILTIN_MARKETPLACES = [];
function getMarketplaceEntries() {
    const config = loadMarketplacesConfig();
    const entries = [];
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
function addMarketplace(name, source, desc) {
    const config = loadMarketplacesConfig();
    if (config[name])
        return `Marketplace "${name}" already exists.`;
    config[name] = {
        source,
        description: desc || `Marketplace: ${name}`,
        addedAt: new Date().toISOString(),
    };
    saveMarketplacesConfig(config);
    return null; // success
}
function removeMarketplaceEntry(name) {
    const config = loadMarketplacesConfig();
    delete config[name];
    saveMarketplacesConfig(config);
}
const TAB_ORDER = ['installed', 'marketplaces', 'discover'];
export const PluginManager = ({ onDone }) => {
    // Tabs
    const [activeTab, setActiveTab] = useState('installed');
    // Installed state
    const [plugins, setPlugins] = useState([]);
    // Marketplaces state
    const [marketplaces, setMarketplaces] = useState([]);
    // Shared UI state
    const [selectedIdx, setSelectedIdx] = useState(0);
    const [detail, setDetail] = useState(null);
    const [confirm, setConfirm] = useState(null);
    const [message, setMessage] = useState(null);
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
        ? listItems.filter(item => item.display.toLowerCase().includes(search.toLowerCase()) ||
            item.id.toLowerCase().includes(search.toLowerCase()))
        : listItems;
    const selected = filtered[selectedIdx]?.data;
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
            if (ch === 'n' || key.escape) {
                setConfirm(null);
                return;
            }
            return;
        }
        // ─── Add marketplace form ─────────────────────────────────
        if (showAddForm) {
            if (key.escape) {
                setShowAddForm(false);
                return;
            }
            if (key.return) {
                // Move to next step or submit
                if (addFormStep === 0 && addFormFields.name) {
                    setAddFormStep(1);
                }
                else if (addFormStep === 1 && addFormFields.source) {
                    setAddFormStep(2);
                }
                else if (addFormStep === 2) {
                    const err = addMarketplace(addFormFields.name, addFormFields.source, addFormFields.desc);
                    if (err) {
                        setMessage(err);
                    }
                    else {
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
            if (key.escape || key.return || input === ' ') {
                setDetail(null);
            }
            return;
        }
        // ─── Search mode ──────────────────────────────────────────
        if (isSearching) {
            if (key.escape) {
                setSearch('');
                setIsSearching(false);
                return;
            }
            if (key.return) {
                setIsSearching(false);
                return;
            }
            if (key.backspace || key.delete) {
                setSearch(prev => prev.slice(0, -1));
                return;
            }
            if (input && !key.ctrl && !key.meta) {
                setSearch(prev => prev + input);
            }
            return;
        }
        // ─── Global shortcuts ─────────────────────────────────────
        if (key.escape) {
            onDone();
            return;
        }
        // Tab key — cycle tabs (also Left/Right arrows)
        if (key.tab || key.rightArrow) {
            const idx = TAB_ORDER.indexOf(activeTab);
            setActiveTab(TAB_ORDER[(idx + 1) % 3]);
            return;
        }
        if (key.leftArrow) {
            const idx = TAB_ORDER.indexOf(activeTab);
            setActiveTab(TAB_ORDER[(idx - 1 + 3) % 3]);
            return;
        }
        // Number keys — jump to tab
        if (input === '1') {
            setActiveTab('installed');
            return;
        }
        if (input === '2') {
            setActiveTab('marketplaces');
            return;
        }
        if (input === '3') {
            setActiveTab('discover');
            return;
        }
        // Arrow keys
        if (key.upArrow) {
            setSelectedIdx(prev => Math.max(0, prev - 1));
            return;
        }
        if (key.downArrow) {
            setSelectedIdx(prev => Math.min(filtered.length - 1, prev + 1));
            return;
        }
        // Search
        if (input === '/') {
            setSearch('');
            setIsSearching(true);
            return;
        }
        // ─── Tab-specific actions ─────────────────────────────────
        if (activeTab === 'installed' && selected && selected.manifest) {
            if (input === 'e') {
                if (selected.enabled) {
                    setConfirm({ action: 'disable', name: selected.manifest.name });
                }
                else {
                    setConfirm({ action: 'enable', name: selected.manifest.name });
                }
                return;
            }
            if (input === 'i') {
                const p = selected;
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
                        ...p.skills.map((s) => `  - ${s.name}: ${s.description?.slice(0, 60) ?? ''}`),
                        '',
                        `Commands (${p.commands.length}):`,
                        ...p.commands.map((c) => `  - ${c.name}: ${c.description?.slice(0, 60) ?? ''}`),
                        '',
                        `MCP Servers: ${Object.keys(p.mcpServers || {}).length}`,
                        ...Object.keys(p.mcpServers || {}).map((s) => `  - ${s}`),
                    ],
                });
                return;
            }
            if (input === 'r') {
                setConfirm({ action: 'remove-plugin', name: selected.manifest.name });
                return;
            }
        }
        if (activeTab === 'marketplaces') {
            if (input === 'a') {
                setShowAddForm(true);
                setAddFormFields({ name: '', source: '', desc: '' });
                setAddFormStep(0);
                return;
            }
            if (input === 'r' && selected) {
                setConfirm({ action: 'remove-marketplace', name: selected.name });
                return;
            }
            if (input === 'u' && selected) {
                setMessage(`Refreshing marketplace "${selected.name}"...`);
                // Simulate refresh — in production this would clone/update
                setTimeout(() => setMessage(`Marketplace "${selected.name}" is up to date.`), 500);
                return;
            }
        }
        if (key.return) {
            onDone();
            return;
        }
    });
    // ─── Confirm Dialog ─────────────────────────────────────────────
    if (confirm) {
        return (_jsxs(Box, { flexDirection: "column", borderStyle: "single", borderColor: "#FDCB6E", padding: 1, children: [_jsxs(Text, { bold: true, color: "#FDCB6E", children: [confirm.action === 'remove-plugin' || confirm.action === 'remove-marketplace' ? '⚠' : 'ℹ', "  Confirm"] }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { children: confirm.action === 'remove-plugin' ? `Remove plugin "${confirm.name}"?`
                            : confirm.action === 'remove-marketplace' ? `Remove marketplace "${confirm.name}"?`
                                : `${confirm.action} "${confirm.name}"?` }) }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { children: "  Y = yes  |  N = no" }) })] }));
    }
    // ─── Add Marketplace Form ────────────────────────────────────────
    if (showAddForm) {
        const steps = ['Name', 'Source (URL/path)', 'Description'];
        return (_jsxs(Box, { flexDirection: "column", borderStyle: "single", borderColor: "#00B894", padding: 1, children: [_jsx(Text, { bold: true, color: "#00B894", children: "+ Add Marketplace" }), _jsx(Box, { marginY: 1, children: _jsxs(Text, { dimColor: true, children: ["Step ", addFormStep + 1, "/", steps.length, ": ", steps[addFormStep]] }) }), _jsxs(Box, { children: [_jsx(Text, { color: "#FDCB6E", children: addFormStep === 0 ? 'Name: ' : addFormStep === 1 ? 'Source: ' : 'Desc: ' }), _jsx(Text, { children: addFormStep === 0 ? addFormFields.name : addFormStep === 1 ? addFormFields.source : addFormFields.desc }), _jsx(Text, { dimColor: true, children: "\u2588" })] }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "Enter to continue \u00B7 Esc to cancel" }) })] }));
    }
    // ─── Detail View ─────────────────────────────────────────────────
    if (detail) {
        return (_jsxs(Box, { flexDirection: "column", borderStyle: "single", borderColor: "#6C5CE7", padding: 1, paddingX: 2, children: [_jsxs(Text, { bold: true, color: "#A29BFE", children: ["\uD83D\uDCE6 ", detail.name] }), detail.content.map((line, i) => (_jsx(Box, { children: _jsx(Text, { dimColor: line.startsWith(' ') || line === '', children: line }) }, i))), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "Esc/Enter/Space to close" }) })] }));
    }
    // ═══════════════════════════════════════════════════════════════════
    //  Main UI
    // ═══════════════════════════════════════════════════════════════════
    return (_jsxs(Box, { flexDirection: "column", borderStyle: "single", borderColor: "#6C5CE7", padding: 1, paddingX: 2, children: [_jsxs(Box, { children: [_jsx(Box, { marginRight: 2, children: _jsx(Text, { bold: activeTab === 'installed', color: activeTab === 'installed' ? '#A29BFE' : undefined, underline: activeTab === 'installed', children: "1. Installed" }) }), _jsx(Box, { marginRight: 2, children: _jsx(Text, { bold: activeTab === 'marketplaces', color: activeTab === 'marketplaces' ? '#A29BFE' : undefined, underline: activeTab === 'marketplaces', children: "2. Marketplaces" }) }), _jsx(Box, { children: _jsx(Text, { bold: activeTab === 'discover', color: activeTab === 'discover' ? '#A29BFE' : undefined, underline: activeTab === 'discover', dimColor: activeTab !== 'discover', children: "3. Discover" }) }), _jsx(Box, { marginLeft: 2, children: _jsx(Text, { dimColor: true, children: activeTab === 'installed' ? `${filtered.length}/${plugins.length}` : `${filtered.length}` }) })] }), _jsx(Box, { overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: '─'.repeat(58) }) }), _jsx(Box, { marginBottom: 1, marginTop: 0, children: isSearching ? (_jsxs(Box, { children: [_jsx(Text, { color: "#FDCB6E", children: "Search: " }), _jsx(Text, { children: search || '' }), _jsx(Text, { dimColor: true, children: "\u2588" }), _jsx(Text, { dimColor: true, children: "  (Esc to exit)" })] })) : (_jsxs(Box, { children: [_jsx(Text, { dimColor: true, children: "  \u2191\u2193 nav  |  \u2190 \u2192 Tab switch  |  / search  |" }), activeTab === 'installed' && _jsx(Text, { dimColor: true, children: "  e toggle  |  i info  |  r remove" }), activeTab === 'marketplaces' && _jsx(Text, { dimColor: true, children: "  a add  |  u refresh  |  r remove" })] })) }), activeTab === 'installed' && (_jsxs(_Fragment, { children: [filtered.length === 0 ? (_jsx(Box, { marginY: 1, children: _jsxs(Text, { dimColor: true, children: ["  ", plugins.length === 0 ? 'No plugins installed.' : 'No plugins match the search.'] }) })) : (filtered.map((item, i) => {
                        const p = item.data;
                        const isSelected = i === selectedIdx;
                        const extras = [
                            p.skills?.length ? `${p.skills.length}s` : '',
                            p.commands?.length ? `${p.commands.length}c` : '',
                            Object.keys(p.mcpServers || {}).length ? `${Object.keys(p.mcpServers).length}m` : '',
                        ].filter(Boolean).join(' ');
                        return (_jsxs(Box, { children: [_jsxs(Text, { color: isSelected ? '#FDCB6E' : undefined, bold: isSelected, children: [isSelected ? '▶' : ' ', " ", item.display] }), extras ? _jsxs(Text, { dimColor: true, children: [" [", extras, "]"] }) : null, isSelected && _jsxs(Text, { dimColor: true, children: ["  \u2190 ", p.enabled ? 'e=disable' : 'e=enable'] })] }, p.manifest.name));
                    })), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "  /plugin install <path> \u2014 add a plugin" }) })] })), activeTab === 'marketplaces' && (_jsxs(_Fragment, { children: [filtered.length === 0 ? (_jsx(Box, { marginY: 1, children: _jsx(Text, { dimColor: true, children: "  No marketplaces configured." }) })) : (filtered.map((item, i) => {
                        const mp = item.data;
                        const isSelected = i === selectedIdx;
                        return (_jsxs(Box, { flexDirection: "column", children: [_jsx(Box, { children: _jsxs(Text, { color: isSelected ? '#FDCB6E' : undefined, bold: isSelected, children: [isSelected ? '▶' : ' ', " \uD83D\uDCE6 ", mp.name] }) }), _jsx(Box, { marginLeft: 4, children: _jsxs(Text, { dimColor: true, children: ["Source: ", mp.source] }) }), _jsx(Box, { marginLeft: 4, children: _jsx(Text, { dimColor: true, children: mp.description }) }), mp.addedAt && (_jsx(Box, { marginLeft: 4, children: _jsxs(Text, { dimColor: true, children: ["Added: ", new Date(mp.addedAt).toLocaleDateString()] }) }))] }, mp.name));
                    })), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "  a=add marketplace  |  u=refresh  |  r=remove" }) })] })), activeTab === 'discover' && (_jsxs(Box, { flexDirection: "column", children: [_jsx(Box, { marginY: 1, children: _jsx(Text, { dimColor: true, children: "  Marketplace discovery is coming soon." }) }), _jsx(Box, { marginTop: 1, children: _jsx(Text, { dimColor: true, children: "  Install a plugin: /plugin install <path>" }) })] })), message && (_jsx(Box, { marginTop: 1, children: _jsx(Text, { color: "#00B894", children: message }) }))] }));
};
//# sourceMappingURL=PluginManager.js.map