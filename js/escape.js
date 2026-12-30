/*
 * Pure HTML & attribute escaping helper module for Budget.
 * No DOM, no Firebase, no localStorage dependencies.
 * Loadable both as a plain browser script (before other app scripts) and in Node via CommonJS.
 */
(function (root) {
  'use strict';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/`/g, '&#96;');
  }

  var api = {
    escapeHtml: escapeHtml,
    escapeAttr: escapeAttr
  };

  if (root) {
    root.BudgetEscape = api;
    root.escapeHtml = escapeHtml;
    root.escapeAttr = escapeAttr;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
