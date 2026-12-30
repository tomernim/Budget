#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function listFilesRecursive(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out.sort();
}

const allJsFiles = [
  ...listFilesRecursive(ROOT, ['.js', '.mjs']).filter((f) => {
    const rel = path.relative(ROOT, f);
    return !rel.startsWith('icons' + path.sep);
  })
];

const appJsFiles = allJsFiles.filter((f) => {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  return rel === 'app.js' || rel === 'charts.js' || rel.startsWith('js/');
});

let errors = 0;
function fail(msg) {
  console.error('LINT FAIL:', msg);
  errors++;
}

// (a) node --check on all .js and .mjs files
console.log(`Checking syntax for ${allJsFiles.length} JS/MJS files...`);
for (const file of allJsFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    fail(`Syntax error in ${rel}:\n${(res.stderr || res.stdout).trim()}`);
  }
}

// (b) Dangerous DOM/XSS sinks + unescaped user/AI/cloud text field interpolation in HTML strings
const FORBIDDEN_SINK_RE = /\b(document\.write\s*\(|insertAdjacentHTML\s*\(|\.outerHTML\s*=|\beval\s*\(|new\s+Function\s*\()/;
const UNESCAPED_FIELD_CONCAT_RE = /['"]\s*\+\s*(?!\s*(?:A\.esc|esc|escapeHtml|escapeAttr|A\.escapeHtml|A\.escapeAttr|highlightMatch|A\.highlightMatch)\s*\()([a-zA-Z_$][\w$]*\.(?:month|note|text|name|label|title|summary|headline|category|error|prompt|email|displayName|photoURL|reason|finding|body|concreteMove|mathProof))\s*\+\s*['"]/;

// Allowed exceptions (non-HTML or verified safe innerHTML passthroughs)
const SINK_ALLOWLIST = [
  // js/core.js openConfirmModal opts.isHtml callers already construct escaped HTML
  'js/core.js:bodyEl.innerHTML = bodyText'
];

for (const file of appJsFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    if (FORBIDDEN_SINK_RE.test(line)) {
      fail(`${rel}:${i + 1} forbidden sink/eval pattern: ${trimmed}`);
    }

    const mConcat = line.match(UNESCAPED_FIELD_CONCAT_RE);
    if (mConcat) {
      const expr = mConcat[1];
      // Only flag lines that actually look like HTML markup concatenation
      const looksHtml = /<[a-z!/]|<\/|>['"]|['"]</i.test(line);
      // Skip JS expressions like .replace / attribute non-HTML msg strings / error assignments
      const isToastOrPlain = /(?:showToast|setFeedback|Error|errMsg|pushUndo|logEvent|textContent|console\.)/.test(line);
      if (looksHtml && !isToastOrPlain && !SINK_ALLOWLIST.some((a) => `${rel}:${trimmed}`.includes(a))) {
        fail(`${rel}:${i + 1} potentially unescaped HTML interpolation of "${expr}": ${trimmed}`);
      }
    }

    // (c) console.log ban & financial data leak guard in console.warn/error
    if (/\bconsole\.log\s*\(/.test(line)) {
      fail(`${rel}:${i + 1} console.log is forbidden in app code: ${trimmed}`);
    }
    if (/\bconsole\.(warn|error|info|debug)\s*\([^)]*\b(income|balance|amount|v2Rows|appPayload|bankBalance|apiKey)\b/i.test(line)) {
      fail(`${rel}:${i + 1} console output may leak financial/secret data: ${trimmed}`);
    }
  }
}

// (d) TODO / FIXME report-only scan across JS, CSS, HTML
const reportFiles = listFilesRecursive(ROOT, ['.js', '.mjs', '.css', '.html']);
const todos = [];
for (const file of reportFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  if (rel === 'scripts/lint.mjs') continue;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (/\b(TODO|FIXME)\b/.test(lines[i])) {
      todos.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
    }
  }
}
if (todos.length > 0) {
  console.log(`Report-only TODO/FIXME items (${todos.length}):`);
  for (const t of todos) console.log('  ' + t);
} else {
  console.log('Report-only TODO/FIXME items: 0');
}

if (errors > 0) {
  console.error(`\nLint finished with ${errors} error(s).`);
  process.exit(1);
}
console.log('PASS: Lint checks passed cleanly.');
