#!/usr/bin/env bash
# install-hooks.sh — installs the sandbox lint pre-commit hook
# Run once after cloning: ./scripts/install-hooks.sh
# The setup.sh script calls this automatically when --hooks is passed.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
HOOKS_DIR="$PROJECT_DIR/.git/hooks"
HOOK_TARGET="$HOOKS_DIR/pre-commit"

if [ ! -d "$HOOKS_DIR" ]; then
  echo "install-hooks: .git/hooks not found — are you in a git repo?"
  exit 1
fi

cp "$SCRIPT_DIR/pre-commit-hook.sh" "$HOOK_TARGET"
chmod +x "$HOOK_TARGET"
echo "install-hooks: ✓ Pre-commit hook installed at $HOOK_TARGET"
echo "  Blocks commits that introduce sandbox violations into code.src.js"
echo "  Run manually: bun run lint:plugin"
