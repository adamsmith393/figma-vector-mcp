# Figma Vector MCP

MCP server + Figma plugin that lets AI agents create fully editable vector nodes on the Figma canvas from SVG strings, path data, and point arrays.

**The gap this fills:** Existing MCP-to-Figma bridges (cursor-talk-to-figma-mcp) can create rectangles, frames, and text — but not arbitrary vector paths. This plugin adds that capability, plus a superset of the standard primitive and manipulation tools.

---

## What's different from cursor-talk-to-figma-mcp

| Capability | cursor-talk-to-figma-mcp | Figma Vector MCP |
|---|---|---|
| Create frames / rectangles / text | ✅ | ✅ |
| Set fills / strokes | ✅ | ✅ |
| **Create vector from SVG string** | ❌ | ✅ |
| **Create path from `d` attribute** | ❌ | ✅ |
| **Create polyline from point array** | ❌ | ✅ |
| **Batch command execution** | ❌ | ✅ |
| **Export node as SVG / PNG** | ❌ | ✅ |
| **Get / apply document styles** | ❌ | ✅ |
| **Multi-page support** | ❌ | ✅ |
| **Health check / version ping** | ❌ | ✅ |
| Persistent channel name (no random IDs) | ❌ | ✅ |

---

## Setup

> Full setup instructions coming after first working build.

### 1. Start the socket relay server

```sh
bunx figma-vector-mcp socket
# or, if running from source:
bun run socket
```

### 2. Install the Figma plugin

Open Figma → Plugins → Development → Import plugin from manifest → select `src/figma-plugin/manifest.json`.

### 3. Configure your MCP client

**Claude Code** (`~/.claude/settings.json`):
```json
{
  "mcpServers": {
    "FigmaVectorMCP": {
      "command": "bunx",
      "args": ["figma-vector-mcp@latest"]
    }
  }
}
```

Or run the setup script which auto-detects your client:
```sh
./scripts/setup.sh
```

### 4. Connect the plugin

Open the plugin in Figma, enter the channel name (saved automatically for next time), click Join.

---

## Tool Reference

> Full tool reference coming after Phase 3 build.

---

## Credits

Socket relay architecture adapted from [cursor-talk-to-figma-mcp](https://github.com/sonnylazuardi/cursor-talk-to-figma-mcp) by sonnylazuardi — MIT License.

---

## License

MIT
