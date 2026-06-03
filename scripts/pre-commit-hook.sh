#!/usr/bin/env bash
# Pre-commit hook — Figma plugin sandbox lint
# Installed by scripts/install-hooks.sh (or setup.sh --hooks)
# Blocks commits that introduce sandbox-incompatible code into code.src.js.

set -e

PROJECT_DIR="$(git rev-parse --show-toplevel)"

# Only run when code.src.js is staged
if git diff --cached --name-only | grep -q 'src/figma-plugin/code\.src\.js'; then
  echo "lint-sandbox: checking src/figma-plugin/code.src.js…"
  node "$PROJECT_DIR/scripts/lint-sandbox.js"
fi
