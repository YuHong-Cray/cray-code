#!/usr/bin/env bash
# Cray Code — One-line installer for Linux & macOS
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/WYH/cray-code/main/install.sh | bash
#   curl -fsSL https://cdn.craycode.dev/install.sh | bash
#
#   # or with options:
#   curl -fsSL ... | bash -s -- --version 1.2.3 --dir /usr/local/bin

set -euo pipefail

# ─── Defaults ──────────────────────────────────────────────────────────

PACKAGE="${CRAY_PACKAGE:-cray-code}"
VERSION="${CRAY_VERSION:-latest}"
INSTALL_DIR="${CRAY_INSTALL_DIR:-/usr/local/bin}"
BIN_NAME="cray"

# ─── Colors ────────────────────────────────────────────────────────────

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# ─── Parse args ────────────────────────────────────────────────────────

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) VERSION="$2"; shift 2 ;;
    --dir)     INSTALL_DIR="$2"; shift 2 ;;
    --help)    echo "Usage: curl ... | bash [-s -- --version 1.2.3 --dir /usr/local/bin]"; exit 0 ;;
    *)         echo "Unknown option: $1"; exit 1 ;;
  esac
done

# ─── Prerequisites ─────────────────────────────────────────────────────

echo -e "${BLUE}🦀 Cray Code Installer${NC}"
echo ""

# Check Node.js
if ! command -v node &> /dev/null; then
  echo -e "${RED}Error: Node.js >= 18 is required but not found.${NC}"
  echo "Install it from: https://nodejs.org/"
  exit 1
fi

NODE_VERSION=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
  echo -e "${RED}Error: Node.js >= 18 required. Current: $(node -v)${NC}"
  exit 1
fi
echo -e "  Node.js: ${GREEN}$(node -v)${NC}"

# Check npm
if ! command -v npm &> /dev/null; then
  echo -e "${RED}Error: npm is required but not found.${NC}"
  exit 1
fi
echo -e "  npm:     ${GREEN}$(npm -v)${NC}"
echo ""

# ─── Install ───────────────────────────────────────────────────────────

INSTALL_SPEC="$PACKAGE"
if [ "$VERSION" != "latest" ]; then
  INSTALL_SPEC="${PACKAGE}@${VERSION}"
fi

echo "  Installing ${INSTALL_SPEC}..."

if npm install -g "$INSTALL_SPEC" 2>&1; then
  echo ""
  echo -e "${GREEN}╔══════════════════════════════════════╗${NC}"
  echo -e "${GREEN}║   Cray Code installed successfully!  ║${NC}"
  echo -e "${GREEN}╚══════════════════════════════════════╝${NC}"
  echo ""
  echo "  Run it:"
  echo -e "    ${YELLOW}cray${NC}"
  echo ""
  echo "  First time? Run setup:"
  echo -e "    ${YELLOW}cray --setup${NC}"
  echo ""
else
  echo ""
  echo -e "${RED}Installation failed. Try manual install:${NC}"
  echo "  npm install -g cray-code"
  exit 1
fi
