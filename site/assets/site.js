/* lazyhub site. Optional enhancements only: the pages work with JavaScript off.
 * Theme toggle, copy buttons, install tabs and mobile sidebar. Search lives in search.js. No network calls. */
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  // The site root, from this script's own URL (assets/site.js): never from page markup.
  var SITE_ROOT = doc.currentScript && doc.currentScript.src ? new URL('..', doc.currentScript.src) : null;
  var THEME_KEY = 'lazyhub-theme';
  root.classList.add('js');

  // Screen reader announcements for state changes the eye sees (theme, copy).
  var live = doc.querySelector('[data-live]');
  function say(message) {
    if (!live) return;
    live.textContent = '';
    setTimeout(function () { live.textContent = message; }, 50);
  }

  function store(value) {
    try { if (value === null) localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, value); } catch (e) { /* private window or blocked storage */ }
  }
  function stored() {
    try { return localStorage.getItem(THEME_KEY); } catch (e) { return null; }
  }
  function systemDark() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // Theme: the toggle sets data-theme, which overrides the system preference.
  var saved = stored();
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
  var toggle = doc.querySelector('[data-theme-toggle]');
  function currentTheme() {
    return root.getAttribute('data-theme') || (systemDark() ? 'dark' : 'light');
  }
  function paintToggle() {
    if (toggle) toggle.textContent = currentTheme() === 'dark' ? 'Light theme' : 'Dark theme';
  }
  if (toggle) {
    paintToggle();
    toggle.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      store(next);
      paintToggle();
      say((next === 'dark' ? 'Dark' : 'Light') + ' theme on');
    });
  }

  // Reduced motion: the hero video shows its poster and waits for the play control.
  var hero = doc.querySelector('.demo video');
  if (hero && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    hero.removeAttribute('autoplay');
    hero.controls = true;
    hero.pause();
  }

  // Copy buttons on every code block.
  doc.querySelectorAll('pre').forEach(function (pre) {
    if (!pre.parentNode || pre.parentNode.classList.contains('code')) return;
    var wrap = doc.createElement('div');
    wrap.className = 'code';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    var btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'copy';
    btn.textContent = 'Copy';
    btn.setAttribute('aria-label', 'Copy code');
    btn.addEventListener('click', function () {
      var text = pre.textContent.replace(/^\$ /gm, '');
      var done = function () {
        btn.textContent = 'Copied';
        btn.setAttribute('aria-label', 'Copied to clipboard');
        say('Copied to clipboard');
        setTimeout(function () { btn.textContent = 'Copy'; btn.setAttribute('aria-label', 'Copy code'); }, 1500);
      };
      var failed = function () { say('Copy failed. Select the code and copy it.'); };
      try { navigator.clipboard.writeText(text).then(done, failed); } catch (e) { failed(); }
    });
    wrap.appendChild(btn);
  });

  // Install tabs: every panel shows without JS; with JS only the selected one.
  doc.querySelectorAll('.js-tabs').forEach(function (group) {
    var tabs = group.querySelectorAll('[role="tab"]');
    function select(tab) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        var panel = doc.getElementById(t.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
      });
    }
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { select(t); });
      t.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        next.focus();
        select(next);
      });
    });
  });

  // Mobile sidebar: a button shows or hides the page list under 900px.
  var side = doc.querySelector('.side');
  var list = side && side.querySelector('.side-list');
  var wide = window.matchMedia('(min-width: 900px)');
  if (list) {
    var button = doc.createElement('button');
    button.type = 'button';
    button.className = 'side-toggle';
    button.textContent = 'Pages';
    button.setAttribute('aria-expanded', 'false');
    list.parentNode.insertBefore(button, list);
    var collapse = function () { list.hidden = !wide.matches; };
    collapse();
    button.addEventListener('click', function () {
      list.hidden = !list.hidden;
      button.setAttribute('aria-expanded', String(!list.hidden));
    });
    wide.addEventListener('change', collapse);
  }
})();
