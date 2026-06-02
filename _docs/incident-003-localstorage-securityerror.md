# Incident Report — FVMCP-INC-003
**Plugin:** Figma Vector MCP  
**Status:** Fixed — deployed to `dev` branch  
**Reported:** 2026-06-02  
**Reporter:** WM Art Director Agent  
**Severity:** Blocker — Connect button unresponsive, plugin cannot reach socket server

---

## Symptom

Plugin UI opens successfully, but the Connect button does nothing when clicked. No state change, no error message, no dot colour change. The plugin shows the disconnected view indefinitely.

---

## Root Cause

**`localStorage` access in `ui.html` throws a `SecurityError` in Figma's sandboxed plugin iframe, killing the entire script block before button handlers are wired.**

`ui.html` line 179:
```js
const TIMEOUT_MS = parseInt(localStorage.getItem('fvmcp_timeout') || '10000', 10);
```

Figma plugin UIs run inside a sandboxed `<iframe>`. In this environment, `localStorage` access throws a `SecurityError` synchronously. Because this line was at the **top of the `<script>` block** — before any function definitions or event handler wiring — the exception propagated uncaught and halted the entire script.

The button onclick assignments at the **bottom** of the script:
```js
document.getElementById('btnConnect').onclick = connect;
document.getElementById('btnJoin').onclick = joinChannel;
// etc.
```

…were never reached. The buttons rendered correctly in the DOM but had no event handlers attached. Clicking them did nothing.

This produced no visible error in the plugin UI — the Figma console showed the error only in Figma's internal JS engine logs, not surfaced to the user.

---

## Diagnosis Path

1. Confirmed socket server was running: `launchctl list | grep figma` → PID present
2. Confirmed port 3055 was accepting WebSocket connections: `curl` WebSocket handshake returned `101 Switching Protocols` + join-channel prompt
3. Identified `localStorage` call at top of script as likely silent script-killer
4. Fix applied and confirmed

---

## Fix Applied

Wrapped the `localStorage` access in a `try/catch` with a hardcoded fallback. The value is now a `let` rather than `const` so it can be set conditionally:

```js
// Before (line 179)
const TIMEOUT_MS = parseInt(localStorage.getItem('fvmcp_timeout') || '10000', 10);

// After
let TIMEOUT_MS = 10000;
try { TIMEOUT_MS = parseInt(localStorage.getItem('fvmcp_timeout') || '10000', 10); } catch (e) {}
```

This is safe: in environments where `localStorage` works (standard browser), the value is read as before. In Figma's sandboxed iframe, the catch silently falls back to `10000ms` and execution continues normally.

---

## Commit

```
9322fca — fix: guard localStorage access in ui.html against SecurityError
Branch: dev
```

---

## Guidance for DevOps

**Do not use `localStorage` in Figma plugin `ui.html` without a try/catch guard.**

Figma plugin iframes are sandboxed and may not have access to `localStorage`. Any bare `localStorage` call at the top level of a `<script>` block will silently kill the entire script if it throws.

For persistent UI state in a Figma plugin, the correct pattern is `figma.clientStorage` (runs in `code.js`, not `ui.html`) with `postMessage` to send values to the UI on init. This is already implemented correctly for `lastChannel` and `lastUrl` — extend that pattern for any future persistent values rather than reaching for `localStorage` in the UI.

Summary of safe storage options:

| Storage | Available in | Notes |
|---|---|---|
| `figma.clientStorage` | `code.js` only | Async. Persistent across sessions. Correct approach. |
| `localStorage` | `ui.html` (unreliable) | May throw SecurityError in sandboxed iframe. **Always guard with try/catch.** |
| In-memory (`let`/`const`) | `ui.html` | Non-persistent. Fine for session state. |

---

## Related Incidents

- **FVMCP-INC-001** — ES module `import` in `code.js` (resolved)
- **FVMCP-INC-002** — Nullish coalescing `??` operator unsupported in Figma sandbox (resolved)

All three incidents share the same root pattern: **assuming a standard browser/Node environment in Figma's restricted plugin sandbox.** Recommend adding a Figma plugin sandbox compatibility section to the project README so future contributors know the constraints upfront.

---

*FVMCP-INC-003 | Owner: DevOps agent | Priority: Resolved*
