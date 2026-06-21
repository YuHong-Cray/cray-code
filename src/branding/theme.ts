/**
 * Cray Code theme — clean, modern color palette.
 * Semantic color names for use in Ink components.
 * No Claude/Anthropic branding.
 */

export const CRAY_THEME = {
  // ── Brand colors ──
  primary: '#6C5CE7',        // Cray purple
  primaryLight: '#A29BFE',   // Light purple
  primaryDark: '#4834D4',    // Dark purple
  accent: '#00CEC9',         // Teal accent
  accentLight: '#81ECEC',    // Light teal

  // ── Semantic colors (Claude Code naming convention) ──
  text: '#DFE6E9',           // Main text color
  dimmed: '#636E72',         // Secondary / dimmed text
  success: '#00B894',        // Success / completion
  error: '#E17055',          // Error / failure
  warning: '#FDCB6E',        // Warning / attention
  suggestion: '#A29BFE',     // Highlight / suggestion (shares primaryLight)
  info: '#74B9FF',           // Info / neutral accent
  inverseText: '#2D3436',    // Inverse text (for highlighted backgrounds)

  // ── Background colors ──
  bgDark: '#1E1E2E',         // Deep dark background
  bgPanel: '#2D2D44',        // Panel background
  border: '#4A4A6A',         // Border color

  // ── Agent colors ──
  agents: ['#6C5CE7', '#00CEC9', '#FF7675', '#FDCB6E', '#55EFC4', '#74B9FF', '#A29BFE', '#E17055'],

  // ── Diff colors ──
  diffAdded: 'rgba(0, 184, 148, 0.3)',
  diffRemoved: 'rgba(225, 112, 85, 0.3)',

  // ── Aliases for backward compatibility ──
  textDark: '#2D3436',
  white: '#FFFFFF',
  dim: '#636E72',
} as const;

export type CrayTheme = typeof CRAY_THEME;
