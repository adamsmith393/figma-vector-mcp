#!/usr/bin/env bash
# Figma Vector MCP — setup script
# Detects Claude Code and/or Cursor and adds the MCP server to each.
# Usage:
#   ./scripts/setup.sh              → configure for npm package (bunx figma-vector-mcp@latest)
#   ./scripts/setup.sh --local      → configure for local build (dist/server.js)
#   ./scripts/setup.sh --launchd   → also install launchd plist for socket auto-start on login
#   ./scripts/setup.sh --uninstall → remove FigmaVectorMCP from all detected configs

set -e

PACKAGE_NAME="figma-vector-mcp"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BUN_BIN="$(which bun 2>/dev/null || echo 'bun')"
BUNX_BIN="$(which bunx 2>/dev/null || echo 'bunx')"

# Earlier versions wrote here, but Claude Code doesn't load MCP servers from this file.
OLD_CLAUDE_SETTINGS="$HOME/.claude/settings.json"
CURSOR_SETTINGS="$HOME/.cursor/mcp.json"
LAUNCHD_PLIST="$HOME/Library/LaunchAgents/co.workingmodel.figma-vector-mcp.socket.plist"

# ── Parse flags ───────────────────────────────────────────────────────────────

LOCAL=0
INSTALL_LAUNCHD=0
UNINSTALL=0

INSTALL_HOOKS=0

for arg in "$@"; do
  case "$arg" in
    --local)      LOCAL=1 ;;
    --launchd)    INSTALL_LAUNCHD=1 ;;
    --hooks)      INSTALL_HOOKS=1 ;;
    --uninstall)  UNINSTALL=1 ;;
  esac
done

# ── MCP server command ────────────────────────────────────────────────────────

if [ $LOCAL -eq 1 ]; then
  MCP_COMMAND="$BUN_BIN"
  MCP_ARGS='["run", "'"$PROJECT_DIR/dist/server.js"'"]'
  MCP_ARGV=(run "$PROJECT_DIR/dist/server.js")
  MODE_LABEL="local build ($PROJECT_DIR/dist/server.js)"
else
  MCP_COMMAND="$BUNX_BIN"
  MCP_ARGS='["'"$PACKAGE_NAME"'@latest"]'
  MCP_ARGV=("$PACKAGE_NAME@latest")
  MODE_LABEL="npm package ($PACKAGE_NAME@latest)"
fi

# ── JSON helpers (using bun) ──────────────────────────────────────────────────

merge_config() {
  local config_path="$1"
  local command="$2"
  local args_json="$3"

  "$BUN_BIN" -e "
    const fs = require('fs');
    const path = '$config_path';
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(path, 'utf8')); } catch {}
    cfg.mcpServers = cfg.mcpServers || {};
    cfg.mcpServers['FigmaVectorMCP'] = {
      command: '$command',
      args: $args_json,
      env: {
        FVMCP_CHANNEL: 'figma-vector-mcp'
      }
    };
    fs.writeFileSync(path, JSON.stringify(cfg, null, 2) + '\n');
    console.log('  Written: ' + path);
  " 2>&1
}

remove_config() {
  local config_path="$1"
  "$BUN_BIN" -e "
    const fs = require('fs');
    const path = '$config_path';
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(path, 'utf8')); } catch { process.exit(0); }
    if (cfg.mcpServers && cfg.mcpServers['FigmaVectorMCP']) {
      delete cfg.mcpServers['FigmaVectorMCP'];
      fs.writeFileSync(path, JSON.stringify(cfg, null, 2) + '\n');
      console.log('  Removed FigmaVectorMCP from: ' + path);
    } else {
      console.log('  Not found in: ' + path);
    }
  " 2>&1
}

# ── Uninstall ─────────────────────────────────────────────────────────────────

if [ $UNINSTALL -eq 1 ]; then
  echo "=== Figma Vector MCP — Uninstall ==="
  echo ""

  if command -v claude >/dev/null 2>&1; then
    claude mcp remove --scope user FigmaVectorMCP || true
  fi
  [ -f "$OLD_CLAUDE_SETTINGS" ] && remove_config "$OLD_CLAUDE_SETTINGS" || true
  [ -f "$CURSOR_SETTINGS" ] && remove_config "$CURSOR_SETTINGS" || true

  if [ -f "$LAUNCHD_PLIST" ]; then
    launchctl unload "$LAUNCHD_PLIST" 2>/dev/null || true
    rm "$LAUNCHD_PLIST"
    echo "  Removed launchd plist: $LAUNCHD_PLIST"
  fi

  echo ""
  echo "Done. Restart Claude Code or Cursor for changes to take effect."
  exit 0
fi

# ── Install ───────────────────────────────────────────────────────────────────

echo "=== Figma Vector MCP Setup ==="
echo "  Mode: $MODE_LABEL"
echo "  Channel: figma-vector-mcp (override with FVMCP_CHANNEL env)"
echo ""

CONFIGURED=0

if command -v claude >/dev/null 2>&1; then
  echo "Claude Code detected:"
  claude mcp remove --scope user FigmaVectorMCP >/dev/null 2>&1 || true
  claude mcp add --scope user FigmaVectorMCP \
    -e FVMCP_CHANNEL=figma-vector-mcp -- "$MCP_COMMAND" "${MCP_ARGV[@]}"
  if [ -f "$OLD_CLAUDE_SETTINGS" ] && grep -q FigmaVectorMCP "$OLD_CLAUDE_SETTINGS"; then
    remove_config "$OLD_CLAUDE_SETTINGS"
  fi
  CONFIGURED=1
elif [ -d "$HOME/.claude" ]; then
  echo "Claude Code: the 'claude' command isn't on your PATH. Run this where it is:"
  echo "  claude mcp add --scope user FigmaVectorMCP -e FVMCP_CHANNEL=figma-vector-mcp -- $MCP_COMMAND ${MCP_ARGV[*]}"
  CONFIGURED=1
fi

if [ -f "$CURSOR_SETTINGS" ] || [ -d "$HOME/.cursor" ]; then
  echo "Cursor detected:"
  mkdir -p "$(dirname "$CURSOR_SETTINGS")"
  [ -f "$CURSOR_SETTINGS" ] || echo '{}' > "$CURSOR_SETTINGS"
  merge_config "$CURSOR_SETTINGS" "$MCP_COMMAND" "$MCP_ARGS"
  CONFIGURED=1
fi

if [ $CONFIGURED -eq 0 ]; then
  echo "No supported MCP client detected (looked for Claude Code and Cursor)."
  echo ""
  echo "Manual config — add this to your MCP client settings:"
  echo ""
  echo '  "FigmaVectorMCP": {'
  echo "    \"command\": \"$MCP_COMMAND\","
  echo "    \"args\": $MCP_ARGS,"
  echo '    "env": { "FVMCP_CHANNEL": "figma-vector-mcp" }'
  echo '  }'
fi

# ── launchd plist (macOS auto-start for socket relay) ────────────────────────

if [ $INSTALL_LAUNCHD -eq 1 ]; then
  echo ""
  echo "Installing launchd plist (socket relay auto-start on login)…"
  mkdir -p "$(dirname "$LAUNCHD_PLIST")"

  cat > "$LAUNCHD_PLIST" << PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>co.workingmodel.figma-vector-mcp.socket</string>
  <key>ProgramArguments</key>
  <array>
    <string>$BUN_BIN</string>
    <string>run</string>
    <string>$PROJECT_DIR/src/socket.ts</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$HOME/Library/Logs/figma-vector-mcp-socket.log</string>
  <key>StandardErrorPath</key>
  <string>$HOME/Library/Logs/figma-vector-mcp-socket.log</string>
</dict>
</plist>
PLIST

  launchctl load "$LAUNCHD_PLIST" 2>/dev/null && \
    echo "  Socket relay will start automatically on login." || \
    echo "  Plist written but launchctl load failed — try: launchctl load $LAUNCHD_PLIST"
fi

# ── Git hooks ────────────────────────────────────────────────────────────────

if [ $INSTALL_HOOKS -eq 1 ]; then
  echo ""
  echo "Installing git pre-commit hook (sandbox lint)…"
  bash "$SCRIPT_DIR/install-hooks.sh"
fi

# ── Next steps ────────────────────────────────────────────────────────────────

echo ""
echo "Next steps:"
echo "  1. Start the socket relay:   bun run socket  (from $PROJECT_DIR)"

if [ $INSTALL_LAUNCHD -eq 1 ]; then
  echo "     (or let launchd handle it — plist installed)"
fi

echo "  2. Open Figma desktop → Plugins → Development → Import plugin from manifest"
echo "     Manifest: $PROJECT_DIR/src/figma-plugin/manifest.json"
echo "  3. In the plugin UI: connect to ws://localhost:3055, join channel 'figma-vector-mcp'"
echo "  4. Restart Claude Code or Cursor"
echo "  5. Call health_check to confirm the round-trip works"
echo ""
