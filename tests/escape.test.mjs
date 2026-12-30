import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { escapeHtml, escapeAttr } = require('../js/escape.js');

test('escapeHtml neutralizes img onerror XSS payload', () => {
  const payload = '<img src=x onerror=alert(1)>';
  assert.equal(escapeHtml(payload), '&lt;img src=x onerror=alert(1)&gt;');
  assert.ok(!escapeHtml(payload).includes('<'));
  assert.ok(!escapeHtml(payload).includes('>'));
});

test('escapeHtml neutralizes script tag and quotes', () => {
  const payload = `<script>alert("xss" & 'bad')</script>`;
  assert.equal(
    escapeHtml(payload),
    '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;bad&#39;)&lt;/script&gt;'
  );
});

test('escapeHtml handles Hebrew + Latin + shekel mix safely', () => {
  const mixed = 'הוצאה ל-Amazon (סופר & "קפה") ₪150 <בדיקה>';
  assert.equal(
    escapeHtml(mixed),
    'הוצאה ל-Amazon (סופר &amp; &quot;קפה&quot;) ₪150 &lt;בדיקה&gt;'
  );
});

test('escapeHtml handles null, undefined, and numbers', () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(0), '0');
  assert.equal(escapeHtml(42.5), '42.5');
});

test('escapeAttr also escapes backticks', () => {
  const payload = '`onerror="alert(1)"`';
  assert.equal(escapeAttr(payload), '&#96;onerror=&quot;alert(1)&quot;&#96;');
});
