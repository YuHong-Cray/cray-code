# Cray Code — One-line installer for Windows (PowerShell)
#
# Usage:
#   iwr -useb https://cdn.craycode.dev/install.ps1 | iex
#
#   # or with options:
#   iwr -useb ... | iex -args "-Version 1.2.3"

param(
  [string]$Version = "latest",
  [string]$InstallDir = ""
)

$ErrorActionPreference = "Stop"

# ─── Colors ────────────────────────────────────────────────────────────

function Write-Color {
  param([string]$Text, [string]$Color = "White")
  Write-Host $Text -ForegroundColor $Color
}

# ─── Banner ────────────────────────────────────────────────────────────

Write-Color "🦀 Cray Code Installer" "Blue"
Write-Host ""

# ─── Check prerequisites ───────────────────────────────────────────────

# Node.js
try {
  $nodeVersion = (node -v) 2>$null
  if (-not $nodeVersion) {
    Write-Color "Error: Node.js >= 18 is required." "Red"
    Write-Host "Install from: https://nodejs.org/"
    exit 1
  }
  $major = [int]($nodeVersion -replace 'v','' -replace '\..*','')
  if ($major -lt 18) {
    Write-Color "Error: Node.js >= 18 required. Current: $nodeVersion" "Red"
    exit 1
  }
  Write-Color "  Node.js: $nodeVersion" "Green"
} catch {
  Write-Color "Error: Node.js not found. Install from https://nodejs.org/" "Red"
  exit 1
}

# npm
try {
  $npmVersion = (npm -v) 2>$null
  Write-Color "  npm: $npmVersion" "Green"
} catch {
  Write-Color "Error: npm not found." "Red"
  exit 1
}

Write-Host ""

# ─── Install ───────────────────────────────────────────────────────────

$spec = "cray-code"
if ($Version -ne "latest") { $spec = "cray-code@$Version" }

Write-Host "  Installing $spec..."
Write-Host ""

$result = npm install -g $spec 2>&1
if ($LASTEXITCODE -eq 0) {
  Write-Color "╔══════════════════════════════════════╗" "Green"
  Write-Color "║   Cray Code installed successfully!  ║" "Green"
  Write-Color "╚══════════════════════════════════════╝" "Green"
  Write-Host ""
  Write-Host "  Run it:"
  Write-Color "    cray" "Yellow"
  Write-Host ""
  Write-Host "  First time? Run setup:"
  Write-Color "    cray --setup" "Yellow"
  Write-Host ""
} else {
  Write-Host ""
  Write-Color "Installation failed. Try manual install:" "Red"
  Write-Host "  npm install -g cray-code"
  Write-Host "  or visit: https://github.com/WYH/cray-code"
  exit 1
}
