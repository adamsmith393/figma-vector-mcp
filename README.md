# Figma Vector MCP

A Figma plugin + MCP server that lets Claude (or any MCP client) create and manipulate fully-editable vector nodes on the Figma canvas — paths, shapes, gradients, text, and more — via a local WebSocket relay.

## Why This Exists

[cursor-talk-to-figma-mcp](https://github.com/sonnylazuardi/cursor-talk-to-figma-mcp) is great for reading Figma state and creating basic primitives, but it has no vector path creation tools. This plugin fills that gap:

| Capability | cursor-talk-to-figma-mcp | figma-vector-mcp |
|---|---|---|
| Create rectangle / ellipse / frame / text | ✅ | ✅ |
| Create from SVG string | ❌ | ✅ |
| Create from path `d` string | ❌ | ✅ |
| Create polyline / polygon | ❌ | ✅ |
| Gradient fills (linear + radial) | ❌ | ✅ |
| Export node as SVG | ❌ | ✅ |
| Batch commands (single round-trip) | ❌ | ✅ |
| Auto-reconnect + channel persistence | ❌ | ✅ |
| Multi-page support | ❌ | ✅ |
| Get / apply document styles | ❌ | ✅ |

---

## Architecture

```
Claude (MCP client)
  ↕ stdio (MCP protocol)
server.ts (MCP server)
  ↕ WebSocket (ws://localhost:3055)
socket.ts (relay — channel-based routing)
  ↕ WebSocket
Figma plugin (ui.html ↔ code.js)
  ↕ postMessage
Figma Plugin API → canvas
```

The socket relay runs locally. The Figma plugin connects and joins a named channel. The MCP server joins the same channel and sends commands. Results flow back the same path.

---

## Setup

### 1 — Install the plugin

1. Clone this repo or download the source
2. In Figma desktop: **Plugins → Development → Import plugin from manifest**
3. Select `src/figma-plugin/manifest.json`

### 2 — Start the socket relay

The relay must be running before the MCP server or plugin can communicate.

```bash
bun run socket
# or directly:
bun run src/socket.ts
```

The relay listens on `ws://localhost:3055` by default.

**Auto-start on login (macOS):** Install a launchd plist via the setup script:

```bash
./scripts/setup.sh --launchd
```

### 3 — Configure the MCP server

Run the setup script to write the MCP config automatically (detects Claude Code and Cursor):

```bash
# Local build (for development)
./scripts/setup.sh --local

# npm package (after publish)
./scripts/setup.sh
```

**Manual config for Claude Code** (`~/.claude/settings.json`):

```json
{
  "mcpServers": {
    "figma-vector-mcp": {
      "command": "bunx",
      "args": ["figma-vector-mcp@latest"],
      "env": {
        "FVMCP_CHANNEL": "figma-vector-mcp"
      }
    }
  }
}
```

**Manual config for Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "figma-vector-mcp": {
      "command": "bunx",
      "args": ["figma-vector-mcp@latest"],
      "env": {
        "FVMCP_CHANNEL": "figma-vector-mcp"
      }
    }
  }
}
```

**Local build** — replace the command with:
```json
"command": "node",
"args": ["/absolute/path/to/WM-Figma-Vecor-MCP/dist/server.js"]
```

### 4 — Connect the plugin

1. Open your Figma file
2. **Plugins → Development → Figma Vector MCP**
3. Enter the server URL (`ws://localhost:3055`) → **Connect**
4. Enter the channel name (`figma-vector-mcp`) → **Join**

The plugin saves your last channel and URL — pre-filled on next open.

### 5 — Verify

Ask Claude to run `health_check`. Expected:

```json
{ "status": "ok", "plugin": "Figma Vector MCP", "version": "0.1.0", "currentPage": { "id": "...", "name": "Page 1" } }
```

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `FVMCP_PORT` | `3055` | Port the socket relay listens on |
| `FVMCP_CHANNEL` | `figma-vector-mcp` | Channel name — must match the plugin |
| `FVMCP_TIMEOUT_MS` | `10000` | Command timeout in milliseconds |

Copy `.env.example` → `.env` to configure locally.

---

## Tool Reference

### Connection & Health

| Tool | Description | Params |
|---|---|---|
| `health_check` | Ping the plugin; confirm connectivity | — |
| `join_channel` | Join a named channel (if not set via env) | `channel` |

### Vector Creation

| Tool | Description | Params |
|---|---|---|
| `create_vector_from_svg` | Place a fully editable vector from an SVG string. Supports paths, polygons, polylines, circles, groups. | `svg` *(required)*, `x`, `y`, `name`, `parentId` |
| `create_path` | Create a vector from a single SVG `d` path string | `d` *(required)*, `x`, `y`, `name`, `parentId`, `fillColor`, `strokeColor`, `strokeWeight` |
| `create_polyline` | Create a vector from `[x, y][]` point pairs | `points` *(required)*, `x`, `y`, `name`, `parentId`, `strokeColor`, `strokeWeight`, `closed` |

### Primitives

| Tool | Description | Params |
|---|---|---|
| `create_frame` | Create a frame (container) | `width`, `height`, `x`, `y`, `name`, `parentId`, `fillColor` |
| `create_rectangle` | Create a rectangle | `width`, `height`, `x`, `y`, `name`, `parentId`, `fillColor` |
| `create_ellipse` | Create an ellipse or circle | `width`, `height`, `x`, `y`, `name`, `parentId`, `fillColor` |
| `create_text` | Create a text node | `text`, `fontSize`, `fontFamily`, `fontStyle`, `x`, `y`, `name`, `parentId`, `fillColor` |

### Node Manipulation

| Tool | Description | Params |
|---|---|---|
| `set_fill_color` | Set solid RGBA fill | `nodeId`, `r`, `g`, `b`, `a` |
| `set_gradient_fill` | Set linear or radial gradient fill | `nodeId`, `type` (LINEAR/RADIAL), `stops`, `angle` |
| `set_stroke_color` | Set stroke color and optional weight | `nodeId`, `r`, `g`, `b`, `a`, `weight` |
| `set_corner_radius` | Set corner radius | `nodeId`, `radius` |
| `set_opacity` | Set opacity 0–1 | `nodeId`, `opacity` |
| `move_node` | Move to canvas position | `nodeId`, `x`, `y` |
| `resize_node` | Resize | `nodeId`, `width`, `height` |
| `delete_node` | Remove from canvas | `nodeId` |
| `clone_node` | Duplicate, optionally reposition | `nodeId`, `x`, `y`, `parentId` |
| `group_nodes` | Group multiple nodes | `nodeIds`, `name`, `parentId` |
| `ungroup_nodes` | Ungroup | `nodeId` |

### Document & Selection

| Tool | Description | Params |
|---|---|---|
| `get_document_info` | Document name, all pages, current page children | — |
| `get_selection` | Currently selected nodes with bounds | — |
| `get_node_info` | Full detail for a node: type, bounds, opacity, children | `nodeId` |
| `set_focus` | Scroll viewport to a node and select it | `nodeId` |
| `get_page_list` | All pages in the document | — |
| `switch_page` | Activate a different page | `pageId` or `pageName` |

### Styles & Components

| Tool | Description | Params |
|---|---|---|
| `get_styles` | All local paint and text styles (use IDs with `apply_style`) | — |
| `apply_style` | Apply a document style to a node | `nodeId`, `styleId`, `styleType` |
| `get_components` | List all local components | — |

### Export

| Tool | Description | Params |
|---|---|---|
| `export_node_as_svg` | Export node as an SVG string | `nodeId` |
| `export_node_as_png` | Export as base64-encoded PNG | `nodeId`, `scale` (default 2) |

### Batch

| Tool | Description | Params |
|---|---|---|
| `create_batch` | Execute multiple commands in a single round-trip | `commands: [{command, params}]` |

---

## Usage Examples

### Place an SVG icon

```
Use create_vector_from_svg with this SVG: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><circle cx="12" cy="12" r="10" fill="none" stroke="#000" stroke-width="2"/></svg>
Position it at x=100, y=100 and name it "Icon"
```

### Apply a gradient

```
Use set_gradient_fill on node 7:12 with type LINEAR, angle 135,
stops: [{color: {r:255, g:100, b:0, a:1}, position: 0}, {color: {r:0, g:50, b:255, a:1}, position: 1}]
```

### Batch: frame + text in one round-trip

```json
{
  "commands": [
    { "command": "create_frame",  "params": { "x": 0, "y": 0, "width": 300, "height": 200, "name": "Card", "fillColor": { "r": 255, "g": 255, "b": 255 } } },
    { "command": "create_text",   "params": { "x": 24, "y": 24, "text": "Hello world", "fontSize": 20, "name": "Title" } }
  ]
}
```

---

## Figma Plugin Sandbox — Compatibility Notes

The plugin main thread (`code.js`) runs in a restricted QuickJS sandbox. The plugin UI (`ui.html`) runs in a normal browser context and is not affected.

### What works ✅
`async`/`await` · template literals · arrow functions · destructuring · `const`/`let` · `Array.from()` · `Object.assign()` · `figma.clientStorage`

### What does NOT work ❌

| Syntax | Safe replacement |
|---|---|
| `import` / `export` | Inline all dependencies — no ES modules |
| `x ?? y` | `(x != null) ? x : y` |
| `obj?.prop` | `obj && obj.prop` |
| `{ ...obj }` | `Object.assign({}, obj)` |
| `[ ...arr ]` | `Array.from(arr)` or `arr.concat([])` |
| `fn(...arr)` | `fn.apply(null, arr)` |
| `localStorage` | `figma.clientStorage` (async) |

### SVG compatibility

`figma.createNodeFromSvg()` does not support all SVG features. The plugin pre-sanitises all SVGs via `sanitizeSvg()`:

| Feature | Status |
|---|---|
| `<rect>`, `<polygon>`, `<polyline>`, `<path>`, `<circle>`, `<ellipse>` | ✅ |
| `fill`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin` | ✅ |
| `viewBox`, `width`, `height` | ✅ |
| `<linearGradient>` / `<radialGradient>` in `<defs>` | ❌ Stripped — use `set_gradient_fill` instead |
| `<filter>`, `<mask>`, `<pattern>` | ❌ Stripped |
| `<animate>`, `<animateTransform>` | ❌ Stripped |
| `<script>`, `<foreignObject>` | ❌ Stripped |
| `fill="url(#...)"` references | ❌ Replaced with `fill="none"` |

---

## Development

```bash
bun install          # install deps
bun run socket       # start relay on :3055
bun run src/server.ts  # run MCP server (connects to relay)
bun run build          # build MCP server → dist/server.js
bun run build:plugin   # build plugin: code.src.js → code.js (es2017 validated)
```

### Plugin workflow

1. Edit `src/figma-plugin/code.src.js` (the source)
2. Run `bun run build:plugin` — esbuild validates ES2017 compatibility and outputs `code.js`
3. Figma hot-reloads `code.js` in dev mode automatically

---

## Credits

- Socket relay (`src/socket.ts`) adapted from [cursor-talk-to-figma-mcp](https://github.com/sonnylazuardi/cursor-talk-to-figma-mcp) — Copyright (c) 2025 sonnylazuardi, MIT License
- `setCharacters` helpers in `code.src.js` adapted from the same project — Copyright (c) 2025 sonnylazuardi, MIT License

---

## License

MIT © Working Model
