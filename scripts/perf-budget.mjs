#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const BUDGETS_BYTES = {
  html: 40 * 1024,
  css: 60 * 1024,
  js: 300 * 1024
};

function stripQuery(p) {
  return String(p || '').split('?')[0].split('#')[0];
}

function isLocal(url) {
  return url && !/^https?:\/\//i.test(url) && !/^\/\//.test(url) && !/^data:/i.test(url);
}

function gzipSize(buf) {
  return zlib.gzipSync(buf, { level: 9 }).length;
}

function fmtKb(bytes) {
  return (bytes / 1024).toFixed(1) + ' KB';
}

const htmlPath = path.join(ROOT, 'index.html');
const htmlBuf = fs.readFileSync(htmlPath);
const html = htmlBuf.toString('utf8');

const cssFiles = new Set();
const jsFiles = new Set();

for (const m of html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi)) {
  if (isLocal(m[1])) cssFiles.add(stripQuery(m[1]));
}
for (const m of html.matchAll(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*>/gi)) {
  if (isLocal(m[1])) cssFiles.add(stripQuery(m[1]));
}
for (const m of html.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi)) {
  if (isLocal(m[1])) jsFiles.add(stripQuery(m[1]));
}

let errors = 0;

function measureGroup(label, files) {
  let rawTotal = 0;
  let gzTotal = 0;
  const rows = [];
  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      console.error(`MISSING ${label}: ${rel}`);
      errors++;
      continue;
    }
    const buf = fs.readFileSync(abs);
    const gz = gzipSize(buf);
    rawTotal += buf.length;
    gzTotal += gz;
    rows.push({ rel, raw: buf.length, gz });
  }
  return { rawTotal, gzTotal, rows };
}

const htmlGz = gzipSize(htmlBuf);
const cssStats = measureGroup('CSS', cssFiles);
const jsStats = measureGroup('JS', jsFiles);

console.log('=== Budget Performance Budget (gzip level 9) ===');
console.log(`HTML: index.html  raw ${fmtKb(htmlBuf.length).padStart(8)}  gz ${fmtKb(htmlGz).padStart(8)}  (budget ${fmtKb(BUDGETS_BYTES.html)})`);
for (const r of cssStats.rows) {
  console.log(`CSS:  ${r.rel.padEnd(24)} raw ${fmtKb(r.raw).padStart(8)}  gz ${fmtKb(r.gz).padStart(8)}`);
}
console.log(`CSS TOTAL:        raw ${fmtKb(cssStats.rawTotal).padStart(8)}  gz ${fmtKb(cssStats.gzTotal).padStart(8)}  (budget ${fmtKb(BUDGETS_BYTES.css)})`);
for (const r of jsStats.rows) {
  console.log(`JS:   ${r.rel.padEnd(24)} raw ${fmtKb(r.raw).padStart(8)}  gz ${fmtKb(r.gz).padStart(8)}`);
}
console.log(`JS TOTAL:         raw ${fmtKb(jsStats.rawTotal).padStart(8)}  gz ${fmtKb(jsStats.gzTotal).padStart(8)}  (budget ${fmtKb(BUDGETS_BYTES.js)})`);

if (htmlGz > BUDGETS_BYTES.html) {
  console.error(`FAIL: HTML gzip ${fmtKb(htmlGz)} exceeds budget ${fmtKb(BUDGETS_BYTES.html)}`);
  errors++;
}
if (cssStats.gzTotal > BUDGETS_BYTES.css) {
  console.error(`FAIL: CSS gzip ${fmtKb(cssStats.gzTotal)} exceeds budget ${fmtKb(BUDGETS_BYTES.css)}`);
  errors++;
}
if (jsStats.gzTotal > BUDGETS_BYTES.js) {
  console.error(`FAIL: JS gzip ${fmtKb(jsStats.gzTotal)} exceeds budget ${fmtKb(BUDGETS_BYTES.js)}`);
  errors++;
}

if (errors > 0) {
  process.exit(1);
}
console.log('PASS: All initial-load assets are within budget.');
