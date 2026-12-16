// Theme: Light, Dark or System (follows the device), and the accent. A classic script in <head>, so it runs before
// the first paint: no flash of the wrong theme (after Ansam's public/theme.js; copied from Costing-model's public/js/theme.js).
// data-theme on <html> is the person's choice (absent = System); data-scheme is what is in force, always "light" or
// "dark", and the only thing the tokens read (design-system/primitives.css). So the dark palette is written once.
'use strict';
(function () {
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function kept(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function keep(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private window: not kept */ } }
  function resolve() {
    var t = root.getAttribute('data-theme');
    var scheme = t === 'light' || t === 'dark' ? t : (media && media.matches ? 'dark' : 'light');
    if (root.getAttribute('data-scheme') === scheme) return;
    root.setAttribute('data-scheme', scheme);
    document.dispatchEvent(new Event('schemechange')); // the app redraws what shows the theme
  }
  var theme = kept('gv-theme');
  if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
  // The accent the person chose; the app drops one it does not offer. Only a plain word reaches the attribute.
  var accent = kept('gv-accent');
  if (accent && /^[a-z]{1,20}$/.test(accent) && accent !== 'steel') root.setAttribute('data-accent', accent); // steel: the default (D-26)
  resolve();
  if (media && media.addEventListener) media.addEventListener('change', resolve);
  // The app's one way to change the theme (a settings control): the scheme is in force on return.
  window.gvTheme = Object.freeze({
    set: function (choice) {
      if (choice === 'light' || choice === 'dark') root.setAttribute('data-theme', choice); else root.removeAttribute('data-theme');
      keep('gv-theme', choice === 'light' || choice === 'dark' ? choice : 'system');
      resolve();
    },
  });
})();
