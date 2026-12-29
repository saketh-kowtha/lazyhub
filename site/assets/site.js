/* lazyhub site. Optional enhancements only: the pages work with JavaScript off.
 * Theme toggle, copy buttons, install tabs, mobile sidebar and site search. No network calls except the same-origin search index. */
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  // The site root, from this script's own URL (assets/site.js): never from page markup.
  var SITE_ROOT = doc.currentScript && doc.currentScript.src ? new URL('..', doc.currentScript.src) : null;
  var THEME_KEY = 'lazyhub-theme';
  root.classList.add('js');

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
    btn.addEventListener('click', function () {
      var text = pre.textContent.replace(/^\$ /gm, '');
      var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
      try { navigator.clipboard.writeText(text).then(done, function () {}); } catch (e) { /* clipboard blocked */ }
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

  // Site search: the index loads on first use and is filtered in the page.
  var box = doc.querySelector('[data-search-input]');
  var results = doc.querySelector('[data-search-results]');
  var SAFE_URL = /^[a-z0-9][a-z0-9\/._-]*\.html$/i;
  var SAFE_ANCHOR = /^[A-Za-z0-9_-]+$/;
  var index = null;
  function load() {
    if (index || !box || !SITE_ROOT) return;
    index = [];
    fetch(new URL('assets/search-index.json', SITE_ROOT)).then(function (r) { return r.json(); }).then(function (data) {
      index = data;
      show();
    }, function () { index = []; });
  }
  function el(tag, text, cls) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function show() {
    var q = box.value.trim().toLowerCase();
    results.textContent = '';
    if (!q || !index) { results.hidden = true; return; }
    var words = q.split(/\s+/);
    var hits = [];
    index.forEach(function (page) {
      page.sections.forEach(function (s) {
        var hay = (page.title + ' ' + s.heading + ' ' + s.text).toLowerCase();
        if (words.every(function (w) { return hay.indexOf(w) !== -1; })) hits.push({ page: page, s: s });
      });
    });
    hits = hits.filter(function (h) {
      return SAFE_URL.test(h.page.url) && !/\.\./.test(h.page.url) && (!h.s.anchor || SAFE_ANCHOR.test(h.s.anchor));
    });
    hits.slice(0, 12).forEach(function (h) {
      var li = el('li');
      var a = el('a');
      a.href = new URL(h.page.url + (h.s.anchor ? '#' + h.s.anchor : ''), SITE_ROOT).href;
      a.appendChild(el('strong', h.page.title + (h.s.heading && h.s.heading !== h.page.title ? ' · ' + h.s.heading : '')));
      a.appendChild(el('small', h.s.text.slice(0, 120)));
      li.appendChild(a);
      results.appendChild(li);
    });
    if (!hits.length) results.appendChild(el('li', 'No matches.', 'muted'));
    results.hidden = false;
  }
  if (box && results) {
    box.addEventListener('focus', load);
    box.addEventListener('input', function () { load(); show(); });
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { box.value = ''; results.hidden = true; }
    });
    doc.addEventListener('click', function (e) {
      if (!box.closest('.search').contains(e.target)) results.hidden = true;
    });
  }
})();
