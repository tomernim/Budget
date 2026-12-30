import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Diag = require('../js/error-boundary.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PROTECTED_TITLE = 'ניהול תקציב כי אני אחראי ותותח';

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  // PNG signature is 8 bytes, IHDR chunk length (4) + type 'IHDR' (4), then width (4 BE) + height (4 BE)
  assert.equal(buf.slice(0, 8).toString('hex'), '89504e470d0a1a0a', `${filePath} must be a valid PNG`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

function isLocalUrl(url) {
  return url && !/^https?:\/\//i.test(url) && !/^\/\//.test(url) && !/^data:/i.test(url);
}

function toDotRel(url) {
  return url.startsWith('./') ? url : ('./' + url);
}

test('manifest.json has valid PWA fields, protected title, shortcuts, and matching icons', () => {
  const manifest = JSON.parse(readText('manifest.json'));
  assert.equal(manifest.name, PROTECTED_TITLE);
  assert.equal(manifest.dir, 'rtl');
  assert.equal(manifest.lang, 'he');
  assert.equal(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  for (const icon of manifest.icons) {
    const rel = icon.src.split('?')[0].replace(/^\.\//, '');
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing icon file: ${rel}`);
    if (icon.type === 'image/png' && /^\d+x\d+$/.test(icon.sizes)) {
      const [w, h] = icon.sizes.split('x').map(Number);
      const actual = readPngSize(full);
      assert.equal(actual.width, w, `${rel} width mismatch`);
      assert.equal(actual.height, h, `${rel} height mismatch`);
    }
  }

  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2, 'manifest must define shortcuts');
  const appJs = readText('app.js');
  for (const sc of manifest.shortcuts) {
    assert.ok(sc.name && sc.url, 'shortcut must have name and url');
    assert.ok(sc.url.startsWith('./?'), `shortcut url should use local query route: ${sc.url}`);
    const u = new URL(sc.url, 'https://example.test/');
    const action = u.searchParams.get('action');
    const tab = u.searchParams.get('tab');
    assert.ok(action || tab, `shortcut ${sc.name} must specify action or tab`);
    if (action) assert.ok(appJs.includes(`'${action}'`), `app.js must handle shortcut action '${action}'`);
    if (tab) assert.ok(appJs.includes(`'${tab}'`), `app.js must handle shortcut tab '${tab}'`);
  }
});

test('sw.js precaches every local asset referenced by index.html', () => {
  const html = readText('index.html');
  const sw = readText('sw.js');

  const assetsMatch = sw.match(/const\s+SHELL_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(assetsMatch, 'SHELL_ASSETS array not found in sw.js');
  const precached = new Set(
    Array.from(assetsMatch[1].matchAll(/['"]([^'"]+)['"]/g)).map((m) => m[1])
  );

  const referenced = [];
  for (const m of html.matchAll(/<script\b[^>]*src=["']([^"']+)["']/gi)) {
    if (isLocalUrl(m[1])) referenced.push(m[1]);
  }
  for (const m of html.matchAll(/<link\b[^>]*href=["']([^"']+)["']/gi)) {
    if (isLocalUrl(m[1])) referenced.push(m[1]);
  }

  assert.ok(referenced.length >= 15, 'expected index.html to reference shell assets');
  for (const ref of referenced) {
    const diskRel = ref.split('?')[0].replace(/^\.\//, '');
    assert.ok(fs.existsSync(path.join(ROOT, diskRel)), `index.html asset missing on disk: ${diskRel}`);
    assert.ok(precached.has(toDotRel(ref)), `sw.js SHELL_ASSETS missing ${toDotRel(ref)}`);
  }

  assert.ok(sw.includes("req.mode === 'navigate'"), 'sw.js must handle navigation network-first');
  assert.ok(sw.includes("url.origin !== self.location.origin"), 'sw.js must bypass cross-origin APIs');
  assert.ok(sw.includes('SKIP_WAITING'), 'sw.js must support SKIP_WAITING update flow');
});

test('CSP meta, referrer meta, protected title, hero animation, and no leaked AIza keys', () => {
  const html = readText('index.html');
  assert.ok(html.includes(PROTECTED_TITLE), 'protected title missing from index.html');
  assert.ok(html.includes('hero-shape-decor'), 'protected hero animation missing from index.html');
  assert.ok(html.includes('name="referrer"'), 'referrer meta missing');

  const cspMatch = html.match(/http-equiv=["']Content-Security-Policy["'][^>]*content="([^"]+)"/i);
  assert.ok(cspMatch, 'CSP meta missing');
  const csp = cspMatch[1];
  const scriptSrcMatch = csp.match(/script-src\s+([^;]+)/i);
  assert.ok(scriptSrcMatch, 'CSP script-src missing');
  assert.ok(!scriptSrcMatch[1].includes("'unsafe-inline'"), 'script-src must not allow unsafe-inline');
  assert.ok(!scriptSrcMatch[1].includes("'unsafe-eval'"), 'script-src must not allow unsafe-eval');
  assert.ok(csp.includes("object-src 'none'"), 'CSP must set object-src none');
  assert.ok(csp.includes("base-uri 'self'"), 'CSP must set base-uri self');

  // Scan repo source files for AIza keys outside firebase-config.js
  const scanDirs = [ROOT, path.join(ROOT, 'js'), path.join(ROOT, 'scripts'), path.join(ROOT, 'tests')];
  const keyRe = /AIza[0-9A-Za-z_-]{20,}/g;
  for (const dir of scanDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(js|mjs|html|json|css|md)$/.test(entry.name)) continue;
      const content = fs.readFileSync(path.join(dir, entry.name), 'utf8');
      const matches = content.match(keyRe) || [];
      if (dir === ROOT && entry.name === 'firebase-config.js') {
        assert.ok(matches.length <= 1, `unexpected extra AIza key in firebase-config.js: ${matches.length}`);
      } else {
        assert.equal(matches.length, 0, `unexpected AIza key in ${path.relative(ROOT, path.join(dir, entry.name))}`);
      }
    }
  }
});

test('accessibility landmarks, single h1, quick-add modal, and early helper script order', () => {
  const html = readText('index.html');
  assert.ok(html.includes('href="#mainContent"'), 'skip link to #mainContent missing');
  assert.ok(html.includes('id="mainContent"'), '<main id="mainContent"> missing');
  const h1Count = (html.match(/<h1\b/gi) || []).length;
  assert.equal(h1Count, 1, `expected exactly one <h1>, found ${h1Count}`);
  assert.ok(html.includes('id="quickAddModal"'), 'quick-add modal missing');

  const escIdx = html.indexOf('js/escape.js');
  const errIdx = html.indexOf('js/error-boundary.js');
  const appIdx = html.indexOf('app.js');
  assert.ok(escIdx > 0 && escIdx < appIdx, 'js/escape.js must load before app.js');
  assert.ok(errIdx > 0 && errIdx < appIdx, 'js/error-boundary.js must load before app.js');
});

test('error-boundary sanitizeDiagText redacts emails, keys, tokens, JWTs, and shekel amounts', () => {
  const fakeKey = 'AIza' + 'DummyTestKey0000000000000000';
  const dirty = `Error for user@example.com balance 12,345.50 ₪ key=${fakeKey} Bearer abc.def.ghi eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig`;
  const clean = Diag.sanitizeDiagText(dirty);
  assert.ok(!clean.includes('user@example.com'), 'email must be redacted');
  assert.ok(!clean.includes('12,345.50'), 'shekel amount must be redacted');
  assert.ok(!clean.includes('AIzaDummy'), 'API key must be redacted');
  assert.ok(!clean.includes('abc.def.ghi'), 'Bearer token must be redacted');
  assert.ok(!clean.includes('eyJhbGci'), 'JWT must be redacted');
});
