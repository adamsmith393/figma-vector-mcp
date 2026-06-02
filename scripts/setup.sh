#!/usr/bin/env bash
# Figma Vector MCP — setup script
# Detects Claude Code or Cursor and writes the MCP server config.
set -e

PACKAGE_NAME="figma-vector-mcp"
BUN_BIN="$(which bunx 2>/dev/null || echo 'bunx')"

CLAUDE_SETTINGS="$HOME/.claude/settings.json"
CURSOR_SETTINGS="$HOME/.cursor/mcp.json"

write_claude_config() {
  echo "Configuring Claude Code..."
  if [ ! -f "$CLAUDE_SETTINGS" ]; then
    echo '{}' > "$CLAUDE_SETTINGS"
  fi
  # Use node to safely merge JSON (bun is available if we got this far)
  bun -e "
    const fs = require('fs');
    const path = '$CLAUDE_SETTINGS';
    const cfg = JSON.parse(fs.readFileSync(path, 'utf8'));
    cfg.mcpServers = cfg.mcpServers || {};
    cfg.mcpServers['FigmaVectorMCP'] = {
      command: '$BUN_BIN',
      args: ['${PACKAGE_NAME}@latest']
    };
    fs.writeFileSync(path, JSON.stringify(cfg, null, 2));
    console.log('Claude Code config updated:', path);
  "
}

write_cursor_config() {
  echo "Configuring Cursor..."
  mkdir -p "$(dirname "$CURSOR_SETTINGS")"
  if [ ! -f "$CURSOR_SETTINGS" ]; then
    echo '{}' > "$CURSOR_SETTINGS"
  fi
  bun -e "
    const fs = require('fs');
    const path = '$CURSOR_SETTINGS';
    const cfg = JSON.parse(fs.readFileSync(path, 'utf8'));
    cfg.mcpServers = cfg.mcpServers || {};
    cfg.mcpServers['FigmaVectorMCP'] = {
      command: '$BUN_BIN',
      args: ['${PACKAGE_NAME}@latest']
    };
    fs.writeFileSync(path, JSON.stringify(cfg, null, 2));
    console.log('Cursor config updated:', path);
  "
}

echo "=== Figma Vector MCP Setup ==="
echo ""

CONFIGURED=0

if [ -f "$CLAUDE_SETTINGS" ] || [ -d "$HOME/.claude" ]; then
  write_claude_config
  CONFIGURED=1
fi

if [ -f "$CURSOR_SETTINGS" ] || [ -d "$HOME/.cursor" ]; then
  write_cursor_config
  CONFIGURED=1
fi

if [ $CONFIGURED -eq 0 ]; then
  echo "No supported MCP client detected (looked for Claude Code and Cursor)."
  echo ""
  echo "Manual config — add this to your MCP client settings:"
  echo ""
  echo '  "FigmaVectorMCP": {'
  echo "    \"command\": \"$BUN_BIN\","
  echo "    \"args\": [\"${PACKAGE_NAME}@latest\"]"
  echo '  }'
fi

echo ""
echo "Next: start the socket relay server with:"
echo "  bun run socket"
echo ""
echo "Then open Figma, load the plugin, and connect to ws://localhost:3055."
