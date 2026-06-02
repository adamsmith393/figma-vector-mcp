# Incident Report — FVMCP-INC-002
**Plugin:** Figma Vector MCP  
**Status:** Fixed — deployed to `dev` branch  
**Reported:** 2026-06-02  
**Reporter:** WM Art Director Agent  
**Severity:** Blocker — plugin UI fails to load after launch

---

## Symptom

Plugin launches (code.js runs), but the UI iframe fails to open. Figma console shows:

```
Syntax error on line 252: Unexpected token ?
  node.x = x ?? 0;
              ^
Error: Syntax error on line 252: Unexpected token ?
```

This error fires in the Figma plugin sandbox JS engine — not in the browser's own JS environment.

---

## Root Cause

**The Figma plugin sandbox does not support the nullish coalescing operator (`??`).**

The Figma plugin main thread (`code.js`) runs in a sandboxed JS environment (QuickJS-based) that predates several modern JavaScript operators. `??` (nullish coalescing, ES2020) is not supported. Neither is `?.` (optional chaining, ES2020) — though no instances of `?.` were present in this codebase.

There were **6 instances** of `??` in `code.js`:

| Line | Original | Context |
|---|---|---|
| 252 | `node.x = x ?? 0;` | `applyPosition()` helper |
| 253 | `node.y = y ?? 0;` | `applyPosition()` helper |
| 321 | `opacity: fillColor.a ?? 1` | `createFrame()` |
| 333 | `opacity: fillColor.a ?? 1` | `createRectangle()` |
| 345 | `opacity: fillColor.a ?? 1` | `createEllipse()` |
| 359 | `opacity: fillColor.a ?? 1` | `createText()` |

---

## Fix Applied

Replaced all `??` with explicit ternary expressions using `!= null` checks. This correctly handles both `null` and `undefined` (matching `??` semantics) while using only ES5-compatible syntax.

**`applyPosition` (lines 252–253):**
```js
// Before
node.x = x ?? 0;
node.y = y ?? 0;

// After
node.x = (x != null) ? x : 0;
node.y = (y != null) ? y : 0;
```

**`fillColor.a` fallback (4 instances):**
```js
// Before
opacity: fillColor.a ?? 1

// After
opacity: (fillColor.a != null) ? fillColor.a : 1
```

**Why `!= null` rather than `|| 0`?**  
`||` would incorrectly treat `0` as falsy and substitute the fallback. `!= null` is the correct semantic equivalent of `??` — it substitutes only when the value is `null` or `undefined`, not when it's `0` or `false`.

---

## Commit

```
f6f17ef — fix: replace nullish coalescing (??) with ternary in code.js
Branch: dev
```

---

## Broader Guidance for DevOps

The Figma plugin sandbox JS engine rejects several modern operators. **Treat `code.js` as an ES5/ES6 target.** Specifically avoid:

| Feature | Status in Figma sandbox |
|---|---|
| `??` nullish coalescing | ❌ Not supported |
| `?.` optional chaining | ❌ Not supported |
| `import` / `export` | ❌ Not supported (see INC-001) |
| `async` / `await` | ✅ Supported |
| Template literals (`` ` ``) | ✅ Supported |
| Arrow functions | ✅ Supported |
| Destructuring | ✅ Supported |
| `const` / `let` | ✅ Supported |
| Spread / rest | ✅ Supported |

**Recommended:** Add an `esbuild` or `tsup` build step targeting `--target=es6` for `code.js`. This would catch these issues at build time rather than at runtime in Figma. The bundle step proposed in INC-001 (Option B) would address both incidents simultaneously — the bundler handles `import` removal and can transpile `??` / `?.` to ES6-compatible equivalents automatically.

---

## Related

- **FVMCP-INC-001** — Plugin crash on launch due to ES module `import` in `code.js` (resolved prior to this incident)
- Plugin spec: `/Users/adam/Desktop/WM-art-department/art-director/projects/figma-vector-mcp/plugin-plan.md`

---

*FVMCP-INC-002 | Owner: DevOps agent | Priority: Resolved — no further action required unless build step is added*
