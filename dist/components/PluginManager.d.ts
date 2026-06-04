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
import React from 'react';
interface Props {
    onDone: () => void;
}
export declare const PluginManager: React.FC<Props>;
export {};
//# sourceMappingURL=PluginManager.d.ts.map