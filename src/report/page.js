// The report's only interactive part: the Light / Dark / System switch (theme.js keeps the choice). Runs after the
// page is parsed; reads and writes nothing but the theme attribute and its own buttons.
'use strict';
(function () {
  var root = document.documentElement;
  var buttons = document.querySelectorAll('[data-theme-choice]');
  function show() {
    var t = root.getAttribute('data-theme') || 'system';
    for (var i = 0; i < buttons.length; i++) buttons[i].setAttribute('aria-pressed', String(buttons[i].getAttribute('data-theme-choice') === t));
  }
  for (var i = 0; i < buttons.length; i++) {
    buttons[i].addEventListener('click', function (e) {
      if (window.gvTheme) window.gvTheme.set(e.currentTarget.getAttribute('data-theme-choice'));
      show();
    });
  }
  show();
})();
