# Incident Report — FVMCP-INC-001
**Plugin:** Figma Vector MCP  
**Status:** Open — fix required  
**Reported:** 2026-06-02  
**Reporter:** WM Art Director Agent  
**Severity:** Blocker — plugin fails to launch entirely

---

## Symptom

Figma throws "An error occurred while running the plugin environment" immediately on plugin launch. The plugin UI never appears.

---

## Root Cause

**ES module `import` statements in `code.js` — not supported in the Figma plugin sandbox.**

`src/figma-plugin/code.js` line 7:
```js
import { setCharacters } from './setcharacters.js';
```

The Figma plugin main thread (`code.js`) runs in an isolated JavaScript sandbox — it is **not** a Node.js or browser module environment. ES module syntax (`import`/`export`) is not valid here. Figma expects `code.js` to be a **single self-contained plain-JS file** with no module imports.

`setcharacters.js` also uses `export const setCharacters = ...` — this `export` keyword would equally cause a parse error if the file were loaded directly.

**This is a known Figma plugin platform constraint.** `ui.html` runs in a normal browser iframe and *does* support modules — but `code.js` does not.

---

## What Needs to Change

### Option A — Inline `setCharacters` into `code.js` (simplest, recommended)

Remove the `import` statement. Copy the `setCharacters` function and its dependencies directly into `code.js`. Strip the `export` keyword. The function is ~140 lines and has no external dependencies beyond the Figma API.

`code.js` should begin:
```js
// Figma Vector MCP — plugin main thread
// (no imports — Figma sandbox does not support ES modules)

figma.showUI(__html__, { width: 320, height: 420 });

// ─── setCharacters (inlined from setcharacters.js) ───────────────────────────

function uniqBy(arr, predicate) { ... }

async function setCharacters(node, characters, options) { ... }

// ... rest of code.js unchanged
```

### Option B — Add a build step that bundles `code.js` (more robust long-term)

Add `esbuild` or `tsup` bundling for the plugin entry point:
```json
// package.json scripts
"build:plugin": "esbuild src/figma-plugin/code.js --bundle --outfile=src/figma-plugin/code.bundle.js --platform=browser --format=iife"
```

Update `manifest.json` to point `"main"` at `code.bundle.js`.

This is the correct approach if the plugin grows in complexity or if TypeScript is introduced for `code.js` in the future.

---

## Files to Fix

| File | Change |
|---|---|
| `src/figma-plugin/code.js` | Remove `import` on line 7. Inline `setCharacters` and its helpers directly. |
| `src/figma-plugin/setcharacters.js` | No longer needed if inlining. Can be deleted or kept as source reference. |
| `src/figma-plugin/manifest.json` | No changes required. |
| `package.json` | Add `build:plugin` script if choosing Option B. |

---

## Test Confirmation

After fix, plugin should:
1. Launch in Figma without error (plugin UI appears)
2. Connect to `ws://localhost:3055` successfully
3. Join channel `figma-vector-mcp`
4. Respond to `health_check` command

Test command from Claude Code (after plugin is connected and channel joined):
```
mcp__FigmaVectorMCP__health_check → should return { status: 'ok', plugin: 'Figma Vector MCP', ... }
```

---

## Context

- Plugin is part of the WM Figma Vector MCP project (brief ref: FVMCP-01)
- MCP server (`dist/server.js`) and socket relay (`src/socket.ts`) are unaffected — both run correctly
- The socket server auto-joins channel `figma-vector-mcp` via `FVMCP_CHANNEL` env var
- The plugin connects to the same channel to receive commands
- Once fixed, primary use case is `create_vector_from_svg` — placing the Time on Task icon SVG directly on the Figma canvas

---

## Related Files

- Plugin source: `src/figma-plugin/code.js`
- Plugin UI: `src/figma-plugin/ui.html` (unaffected — runs in iframe, modules work fine)
- MCP server: `src/server.ts` / `dist/server.js` (unaffected)
- Socket relay: `src/socket.ts` (unaffected)
- Plugin spec: `/Users/adam/Desktop/WM-art-department/art-director/projects/figma-vector-mcp/plugin-plan.md`

---

*FVMCP-INC-001 | Owner: DevOps agent | Priority: Blocker*
