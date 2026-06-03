#!/usr/bin/env node
// lint-sandbox.js — Figma plugin sandbox compatibility checker
//
// Scans code.src.js for APIs and syntax that are unavailable in Figma's
// QuickJS plugin sandbox. Run via: bun run lint:plugin
// Exits 0 (clean) or 1 (violations found).

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TARGET = resolve(__dirname, '../src/figma-plugin/code.src.js');

// Each rule: { label, pattern, note }
// pattern: RegExp tested against each source line
const RULES = [
  {
    label: 'import/export',
    pattern: /^\s*(import\s|export\s)/,
    note: 'Module syntax not available in sandbox — inline all deps',
  },
  {
    label: 'nullish coalescing (??)',
    pattern: /\?\?/,
    note: 'Use (x != null) ? x : y instead',
  },
  {
    label: 'optional chaining (?.)',
    pattern: /\?\./,
    note: 'Use x && x.prop instead',
  },
  {
    label: 'object/array spread (...)',
    // Match spread in object literal or array context: {...x} or [...x]
    // Avoids matching rest params or function ...args (those are fine).
    // Heuristic: { ...x or [ ...x patterns
    pattern: /[{[]\s*\.\.\./,
    note: 'Use Object.assign() or Array.from() / Array.prototype.concat()',
  },
  {
    label: 'TextDecoder',
    pattern: /\bTextDecoder\b/,
    note: 'Not in sandbox — use chunked String.fromCharCode()',
  },
  {
    label: 'TextEncoder',
    pattern: /\bTextEncoder\b/,
    note: 'Not in sandbox — encode manually or use btoa()',
  },
  {
    label: 'localStorage / sessionStorage',
    pattern: /\b(localStorage|sessionStorage)\b/,
    note: 'Use figma.clientStorage instead',
  },
  {
    label: 'indexedDB',
    pattern: /\bindexedDB\b/,
    note: 'Not available in sandbox',
  },
  {
    label: 'fetch()',
    pattern: /\bfetch\s*\(/,
    note: 'Not available in code.js — only in ui.html',
  },
  {
    label: 'window.*',
    pattern: /\bwindow\s*[.[]/,
    note: 'window is not defined in sandbox — only available in ui.html',
  },
  {
    label: 'document.*',
    pattern: /\bdocument\s*[.[]/,
    note: 'document is not defined in sandbox — only available in ui.html',
  },
  {
    label: 'figma.getNodeById() (sync — must use Async)',
    // Match getNodeById( not followed by 'Async'
    pattern: /figma\.getNodeById\s*\(/,
    // but allow getNodeByIdAsync
    skip: /figma\.getNodeByIdAsync\s*\(/,
    note: 'In dynamic-page mode use await figma.getNodeByIdAsync() instead',
  },
  {
    label: 'figma.currentPage = (sync assignment — must use setCurrentPageAsync)',
    pattern: /figma\.currentPage\s*=/,
    note: 'In dynamic-page mode use await figma.setCurrentPageAsync(page) instead',
  },
  {
    label: 'figma.getLocalPaintStyles() (sync)',
    pattern: /figma\.getLocalPaintStyles\s*\(\s*\)/,
    skip: /figma\.getLocalPaintStylesAsync/,
    note: 'Use await figma.getLocalPaintStylesAsync() in dynamic-page mode',
  },
  {
    label: 'figma.getLocalTextStyles() (sync)',
    pattern: /figma\.getLocalTextStyles\s*\(\s*\)/,
    skip: /figma\.getLocalTextStylesAsync/,
    note: 'Use await figma.getLocalTextStylesAsync() in dynamic-page mode',
  },
  {
    label: 'figma.root.findAllWithCriteria without loadAllPagesAsync (cross-page search)',
    // Flag bare findAllWithCriteria calls — they need loadAllPagesAsync first in dynamic-page mode.
    // Skip lines that are immediately preceded by a loadAllPagesAsync call (checked at scan time via context).
    // For simplicity: skip if the function body containing this call also has loadAllPagesAsync nearby.
    // We implement this as a file-level check below rather than per-line skip.
    pattern: /figma\.root\.findAllWithCriteria\s*\(/,
    skip: /loadAllPagesAsync/,
    note: 'Ensure await figma.loadAllPagesAsync() is called before figma.root.findAllWithCriteria() in dynamic-page mode',
  },
];

let source;
try {
  source = readFileSync(TARGET, 'utf8');
} catch (e) {
  console.error(`lint-sandbox: cannot read ${TARGET}`);
  console.error(e.message);
  process.exit(1);
}

const lines = source.split('\n');
const violations = [];

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  // Skip single-line comments
  if (/^\s*\/\//.test(line)) continue;

  for (const rule of RULES) {
    if (!rule.pattern.test(line)) continue;
    // If a skip pattern is defined, check the current line AND up to 5 preceding lines
    // (handles cases where the guard appears on a prior line, e.g. loadAllPagesAsync above findAllWithCriteria)
    if (rule.skip) {
      const windowStart = Math.max(0, i - 5);
      const context = lines.slice(windowStart, i + 1).join('\n');
      if (rule.skip.test(context)) continue;
    }
    violations.push({
      line: i + 1,
      col: (line.match(rule.pattern) || { index: 0 }).index + 1,
      label: rule.label,
      note: rule.note,
      text: line.trim(),
    });
  }
}

if (violations.length === 0) {
  console.log('lint-sandbox: ✓ No sandbox violations found in code.src.js');
  process.exit(0);
}

console.error(`lint-sandbox: ✗ ${violations.length} sandbox violation(s) in code.src.js\n`);
for (const v of violations) {
  console.error(`  ${TARGET}:${v.line}:${v.col}`);
  console.error(`  Rule    : ${v.label}`);
  console.error(`  Fix     : ${v.note}`);
  console.error(`  Source  : ${v.text}`);
  console.error('');
}
process.exit(1);
