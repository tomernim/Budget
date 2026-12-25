(function () {
  try {
    var palettes = {
      pink: { light: '#c21872', dark: '#181015' },
      mediterranean: { light: '#006b5e', dark: '#0e1513' },
      citrus: { light: '#8a5100', dark: '#17130e' },
      ocean: { light: '#1858a8', dark: '#10141c' },
      pomegranate: { light: '#9c2f4f', dark: '#191113' },
      orchid: { light: '#8b2699', dark: '#161118' }
    };
    var savedPalette = window.localStorage.getItem('budget_v2_palette');
    var pal = (savedPalette && palettes[savedPalette]) ? savedPalette : 'pink';
    var savedTheme = window.localStorage.getItem('budget_v2_theme');
    var theme = (savedTheme === 'dark' || savedTheme === 'light')
      ? savedTheme
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-palette', pal);
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.getElementById('themeColorMeta');
    if (meta) meta.setAttribute('content', palettes[pal][theme]);
  } catch (e) {}
})();
