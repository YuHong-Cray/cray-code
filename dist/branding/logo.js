/**
 * Cray Code ASCII logo for terminal display.
 */
export const CRAY_LOGO = `
  ██████╗ ██████╗  █████╗ ██╗   ██╗
 ██╔════╝ ██╔══██╗██╔══██╗╚██╗ ██╔╝
 ██║      ██████╔╝███████║ ╚████╔╝
 ██║      ██╔══██╗██╔══██║  ╚██╔╝
 ╚██████╗ ██║  ██║██║  ██║   ██║
  ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝   ╚═╝
`;
export const CRAY_LOGO_SMALL = '';
export const CRAY_TAGLINE = 'Cray Code - Your AI Agent Framework';
// Read version from package.json — single source of truth
import pkg from '../../package.json' with { type: 'json' };
export const CRAY_VERSION = pkg.version;
export const WELCOME_MESSAGE = `${CRAY_LOGO}
  ${CRAY_TAGLINE}

  Features:
    - Multi-turn agent loop with tool calling & streaming
    - MCP / Skills / Sub-agent / Plugin systems
    - React/Ink terminal UI with real-time thinking display

  Providers: Anthropic  |  OpenAI  |  Ollama  |  OpenRouter  |  DeepSeek  |  Custom`;
//# sourceMappingURL=logo.js.map