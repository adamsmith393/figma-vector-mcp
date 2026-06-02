# Figma Vector MCP — Build Todo
**Ref:** FVMCP-01 | **Owner:** DevOps agent | **Started:** 2026-06-02

---

## Phase 0 — Project Scaffold
- [ ] Init git repo, `.gitignore` (node_modules, dist, .env)
- [ ] `package.json` (Bun, tsup, MCP SDK, ws, zod, uuid)
- [ ] `tsconfig.json` (ESNext, strict, module resolution for Bun)
- [ ] `tsup.config.ts`
- [ ] Directory skeleton: `src/`, `src/figma-plugin/`, `dist/`, `scripts/`, `_docs/`
- [ ] `README.md` stub (fill out after features are working)

---

## Phase 1 — Socket Relay Server
- [ ] Copy `src/socket.ts` from cursor-talk-to-figma-mcp (clean carry, no changes needed per plan)
- [ ] Confirm port 3055, channel-based routing
- [ ] Smoke test: `bun run src/socket.ts` starts without error
- [ ] Add `"socket": "bun run src/socket.ts"` to package.json scripts

---

## Phase 2 — Figma Plugin (code.js + ui.html)

### Plugin scaffold
- [ ] Generate unique plugin ID in Figma desktop (Plugins → Development → New Plugin → note the ID)
- [ ] Write `manifest.json` per plan spec (include `"dev"` in editorType from day one)
- [ ] Copy `setcharacters.js` from cursor-talk-to-figma-mcp (unchanged text helper)

### Plugin UI (ui.html)
- [ ] State 1: Disconnected — URL input (default `ws://localhost:3055`), Connect button
- [ ] State 2: Connected, no channel — channel name input (not random), Join button
- [ ] State 3: Connected + joined — channel name shown, status dot, Disconnect button
- [ ] On plugin open: restore last channel name via `figma.clientStorage.getAsync('lastChannel')`
- [ ] On join: persist channel name via `figma.clientStorage.setAsync('lastChannel', name)`
- [ ] Clean error display for connection failures (not silent)

### Plugin main thread (code.js) — message handlers

**Vector creation (primary)**
- [ ] `create_vector_from_svg` — `figma.createNodeFromSvg(params.svg)`, position, name, optional parentId
- [ ] `create_path` — wrap single `d` string in minimal SVG envelope, call createNodeFromSvg
- [ ] `create_polyline` — build SVG polyline from `[x,y][]`, stroke weight + color, call createNodeFromSvg

**Primitives**
- [ ] `create_frame`
- [ ] `create_rectangle`
- [ ] `create_ellipse` ← not in cursor-talk-to-figma-mcp
- [ ] `create_text` (use setcharacters.js helper for font loading)

**Node manipulation**
- [ ] `set_fill_color` (RGBA)
- [ ] `set_stroke_color` (RGBA + weight)
- [ ] `set_corner_radius`
- [ ] `move_node`
- [ ] `resize_node`
- [ ] `delete_node`
- [ ] `clone_node`
- [ ] `set_opacity` ← not in cursor-talk-to-figma-mcp

**Document / selection**
- [ ] `get_document_info`
- [ ] `get_selection`
- [ ] `get_node_info`
- [ ] `set_focus` (scrollAndZoomIntoView)

**Export**
- [ ] `export_node_as_svg` — return SVG string of any node
- [ ] `export_node_as_png` — return base64 PNG at specified scale

**Connection**
- [ ] `join_channel`

### Error handling in code.js
- [ ] All handlers return `{ error: string }` on failure (never uncaught throws)
- [ ] Unknown message type returns structured error, not silent ignore

---

## Phase 3 — MCP Server (server.ts)

- [ ] Scaffold MCP server with `@modelcontextprotocol/sdk` stdio transport
- [ ] WebSocket client connecting to `ws://localhost:3055`
- [ ] Channel join on startup (channel name from env var or CLI arg)
- [ ] Request/response correlation (UUID per call, timeout handling)

**Tool definitions (Zod schemas + handlers)**
- [ ] `create_vector_from_svg`
- [ ] `create_path`
- [ ] `create_polyline`
- [ ] `create_frame`
- [ ] `create_rectangle`
- [ ] `create_ellipse`
- [ ] `create_text`
- [ ] `set_fill_color`
- [ ] `set_stroke_color`
- [ ] `set_corner_radius`
- [ ] `move_node`
- [ ] `resize_node`
- [ ] `delete_node`
- [ ] `clone_node`
- [ ] `set_opacity`
- [ ] `get_document_info`
- [ ] `get_selection`
- [ ] `get_node_info`
- [ ] `set_focus`
- [ ] `export_node_as_svg`
- [ ] `export_node_as_png`

**Error handling in server.ts**
- [ ] Socket not connected → clean MCP error response (not crash)
- [ ] Plugin timeout (no response in N ms) → structured timeout error
- [ ] All tool handlers return structured errors per MCP spec

---

## Phase 4 — Integration Test (round-trip)

- [ ] Start socket server: `bun run src/socket.ts`
- [ ] Open Figma, load plugin in dev mode, connect + join channel
- [ ] From MCP client (Claude Code or direct): call `create_vector_from_svg` with a real SVG
- [ ] Confirm node appears on canvas, is editable (paths live, not rasterized)
- [ ] Confirm returned node ID is valid
- [ ] Test `export_node_as_svg` round-trip on the created node
- [ ] Test with WM Art Director test case: Time on Task icon (polyline, 3 points, amber on near-black)

---

## Phase 5 — Setup Script & Config

- [ ] `scripts/setup.sh` — detect Claude Code vs Cursor, write MCP config to correct location
- [ ] Support `bunx figma-vector-mcp@latest` invocation (bin entry in package.json)
- [ ] Test setup script on clean machine path

---

## Phase 6 — Build & Publish Prep

- [ ] `bun run build` produces clean `dist/server.js`
- [ ] Test `bun run dist/server.js` as standalone
- [ ] Write full `README.md`:
  - What it does + why (vs cursor-talk-to-figma-mcp)
  - Setup: socket server, plugin install, MCP config
  - Full tool reference table
  - GIF demo (screen-record vector round-trip)
  - MCP config snippet for Claude Code + Cursor
- [ ] `npm publish` (or `bun publish`) as `figma-vector-mcp`

---

## Phase 7 — Community Publish

- [ ] Generate unique plugin ID in Figma (if not done in Phase 2)
- [ ] Plugin icon (1:1, ≥128px)
- [ ] Plugin cover image (1920×960)
- [ ] Submit to Figma Community → category: Developer Tools
- [ ] Tags: MCP, AI, Claude, vector, automation, AI agent

---

## Suggested Improvements (beyond the plan)

### DX / Developer Experience
- [ ] **`bun run dev` mode for the plugin** — watch code.js and reload on save (use Figma's hot reload + a file watcher). The plan doesn't mention this but it's painful to develop without it.
- [ ] **`health_check` tool** — simple ping/pong that returns plugin version and channel. Lets the AI agent confirm connectivity before issuing drawing commands.
- [ ] **`get_page_list` tool** — return all pages in the document. Useful for multi-page projects; cursor-talk-to-figma-mcp doesn't have it.
- [ ] **`switch_page` tool** — activate a different page by name or ID. Natural companion to get_page_list.

### Vector Quality
- [ ] **SVG pre-validation before send** — lightweight client-side check (valid XML, has `<svg>` root) in server.ts before the socket round-trip. Surfaces malformed SVG errors immediately rather than after Figma rejects it.
- [ ] **`normalize_svg` helper** — strip `<script>`, `<foreignObject>`, and other Figma-unsupported tags before calling createNodeFromSvg. Figma silently drops or errors on some SVG features; pre-sanitizing gives better error messages.
- [ ] **`set_vector_network` tool** — for cases where an agent needs to construct precise bezier paths programmatically (not from SVG). Lower priority but useful for generative art use cases.

### Batch Operations
- [ ] **`create_batch` tool** — accept an array of commands and execute atomically in one plugin round-trip. Reduces latency for complex compositions (a logo mark + frame + text label is 3 round-trips without this).
- [ ] **`group_nodes` / `ungroup_nodes`** — Figma grouping via MCP. Useful after batch placement.

### State & Introspection
- [ ] **`get_styles`** — return document color styles and text styles. Lets the agent use brand colors by name rather than hardcoding RGBA values.
- [ ] **`apply_style`** — apply a named color/text style to a node. Keeps output on-brand without the agent needing to know exact values.
- [ ] **`get_components`** — list local components. Opens the door for `create_instance` later.

### Production Hardening
- [ ] **Request timeout config** — make the MCP server timeout (currently implicit) configurable via env var (`FVMCP_TIMEOUT_MS`, default 10000).
- [ ] **Reconnect logic in plugin** — if the socket drops mid-session, auto-retry with backoff. Currently cursor-talk-to-figma-mcp requires manual reconnect.
- [ ] **Plugin version in manifest** — increment on publish; surface it in `health_check` response so agents know what capabilities are available.
- [ ] **launchd plist for socket server** — `scripts/setup.sh` should optionally install a launchd plist so the socket server auto-starts on login (macOS). The plan mentions it but doesn't spec it out; do it in setup.sh.

### Testing
- [ ] **Unit tests for SVG sanitizer** (if implemented)
- [ ] **Integration test script** (`scripts/test-round-trip.ts`) — starts socket, sends a known SVG via the MCP protocol, asserts response shape. Runnable in CI without Figma open (mock the plugin side).

---

*Last updated: 2026-06-02*
