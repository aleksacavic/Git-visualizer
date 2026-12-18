// The public site only (D-34: "On a phone the site's top bar … follows the device's theme"; Codex review 6 round 3,
// BR-23). src/web/build/site.ts adds this after design-system/theme.js in /site/theme.js, so it too runs before the
// first paint. On a phone the site's theme button is hidden (site.css), so the page follows the device's own setting:
// the choice theme.js applied (Light or Dark, kept under "gv-theme") is set aside, never overwritten in the browser's
// storage, and put back once the window is wide again. The scheme is resolved as theme.js resolves it.
'use strict';
(function () {
  if (!window.matchMedia) return;
  var root = document.documentElement;
  var narrow = window.matchMedia('(max-width: 760px)');
  var dark = window.matchMedia('(prefers-color-scheme: dark)');
  var aside = null;
  function follow() {
    if (narrow.matches) {
      if (root.hasAttribute('data-theme')) aside = root.getAttribute('data-theme');
      root.removeAttribute('data-theme');
    } else if (aside) {
      root.setAttribute('data-theme', aside);
      aside = null;
    }
    var t = root.getAttribute('data-theme');
    var scheme = t === 'light' || t === 'dark' ? t : (dark.matches ? 'dark' : 'light');
    if (root.getAttribute('data-scheme') === scheme) return;
    root.setAttribute('data-scheme', scheme);
    document.dispatchEvent(new Event('schemechange'));
  }
  follow();
  if (narrow.addEventListener) narrow.addEventListener('change', follow);
})();
