# export_node_as_svg — Round-Trip Notes
**Status:** Code-reviewed ✅ | Live test: pending (needs Figma open)

---

## How It Works

```
Claude → export_node_as_svg { nodeId } → server.ts → WS relay
  → code.js: node.exportAsync({ format: 'SVG' }) → TextDecoder → SVG string
  → response: { svg: "<svg>...</svg>", nodeId }
```

`node.exportAsync({ format: 'SVG' })` returns a `Uint8Array` of UTF-8 bytes.  
`new TextDecoder().decode(bytes)` converts to a string. Both are supported in the Figma sandbox.

The returned SVG is Figma's internal serialisation — it will include `<defs>` with gradient/clip definitions, `figma:` metadata attributes, and may differ from the original SVG that was passed to `create_vector_from_svg`. This is expected and correct.

---

## Intended Use

**Read-write loop:**
1. `create_vector_from_svg` → places node, returns `nodeId`
2. User or agent modifies node in Figma
3. `export_node_as_svg { nodeId }` → get back current SVG
4. Agent can verify what landed, diff against original, or use as input to next iteration

**Verification pattern (for Claude):**
```
health_check                          # confirm connected
create_vector_from_svg { svg, name }  # place on canvas → nodeId
export_node_as_svg { nodeId }         # export back → compare svg
```

---

## Known Figma SVG Export Behaviour

| Behaviour | Notes |
|---|---|
| `<defs>` included | Figma re-adds clip paths, masks — will differ from input SVG |
| `figma:...` attributes | Proprietary metadata; safe to strip if re-importing |
| `width`/`height` | Set to the node's actual pixel dimensions |
| Text nodes | Exported as `<text>` with inline styles; fonts embedded as references |
| Groups | Exported with proper `<g>` nesting |

---

## Live Test Checklist (next session with Figma open)

- [ ] Create a simple rectangle → export → verify SVG contains `<rect>`
- [ ] Create via `create_vector_from_svg` → export → compare round-trip fidelity
- [ ] Export a group → verify `<g>` nesting preserved
- [ ] Export a text node → verify `<text>` present in output
- [ ] Export a node with `set_gradient_fill` → verify gradient in `<defs>`

---

*Added: 2026-06-02*
