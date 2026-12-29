/* lazyhub site search. Optional: the pages work with JavaScript off.
 * "/" focuses the box, arrows and Enter drive the results (combobox + listbox), Esc closes them.
 * No network calls except the same-origin search index. */
(function () {
  'use strict';
  var doc = document;
  var box = doc.querySelector('[data-search-input]');
  var results = doc.querySelector('[data-search-results]');
  if (!box || !results) return;
  // The site root, from this script's own URL (assets/search.js): never from page markup.
  var SITE_ROOT = doc.currentScript && doc.currentScript.src ? new URL('..', doc.currentScript.src) : null;
  var live = doc.querySelector('[data-live]');
  var SAFE_URL = /^[a-z0-9][a-z0-9\/._-]*\.html$/i;
  var SAFE_ANCHOR = /^[A-Za-z0-9_-]+$/;
  var index = null;
  var options = [];
  var active = -1;
  var origin = null;

  function say(message) { if (live) live.textContent = message; }
  function typing(t) {
    var n = t && t.nodeName;
    return n === 'INPUT' || n === 'TEXTAREA' || n === 'SELECT' || !!(t && t.isContentEditable);
  }
  function el(tag, text, cls) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function load() {
    if (index || !SITE_ROOT) return;
    index = [];
    fetch(new URL('assets/search-index.json', SITE_ROOT)).then(function (r) { return r.json(); }).then(function (data) {
      index = data;
      show();
    }, function () { index = []; });
  }
  function close() {
    results.hidden = true;
    active = -1;
    box.setAttribute('aria-expanded', 'false');
    box.removeAttribute('aria-activedescendant');
  }
  function select(i) {
    if (!options.length) return;
    active = (i + options.length) % options.length;
    options.forEach(function (o, n) { o.setAttribute('aria-selected', n === active ? 'true' : 'false'); });
    box.setAttribute('aria-activedescendant', options[active].id);
    if (options[active].scrollIntoView) options[active].scrollIntoView({ block: 'nearest' });
  }
  function open(option) {
    var link = option && option.firstChild;
    if (link && link.href) location.assign(link.href);
  }
  function show() {
    var q = box.value.trim().toLowerCase();
    results.textContent = '';
    options = [];
    if (!q || !index) { close(); return; }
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
    }).slice(0, 12);
    hits.forEach(function (h, i) {
      var li = el('li');
      li.id = 'search-option-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      var a = el('a');
      a.tabIndex = -1;
      a.href = new URL(h.page.url + (h.s.anchor ? '#' + h.s.anchor : ''), SITE_ROOT).href;
      a.appendChild(el('strong', h.page.title + (h.s.heading && h.s.heading !== h.page.title ? ' · ' + h.s.heading : '')));
      a.appendChild(el('small', h.s.text.slice(0, 120)));
      li.appendChild(a);
      results.appendChild(li);
      options.push(li);
    });
    active = -1;
    box.removeAttribute('aria-activedescendant');
    if (!options.length) {
      var none = el('li', 'No matches.', 'muted');
      none.setAttribute('role', 'option');
      none.setAttribute('aria-disabled', 'true');
      results.appendChild(none);
      say('No matches.');
    } else {
      say(options.length + (options.length === 1 ? ' result' : ' results') + '. Use the up and down arrow keys, then Enter.');
    }
    results.hidden = false;
    box.setAttribute('aria-expanded', 'true');
  }

  // "/" focuses the search box, unless you are typing somewhere or hold a modifier key.
  doc.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
    e.preventDefault();
    origin = doc.activeElement;
    box.focus();
    if (box.select) box.select();
  });
  box.addEventListener('focus', load);
  box.addEventListener('input', function () { load(); show(); });
  box.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      box.value = '';
      show();
      if (origin && origin !== box && origin.focus) origin.focus(); else box.blur();
      origin = null;
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length) return;
      e.preventDefault();
      if (results.hidden) { results.hidden = false; box.setAttribute('aria-expanded', 'true'); }
      select(active < 0 ? (e.key === 'ArrowDown' ? 0 : -1) : active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' && options.length) {
      e.preventDefault();
      open(options[active < 0 ? 0 : active]);
    }
  });
  doc.addEventListener('click', function (e) {
    if (e.target !== box && !results.contains(e.target)) close();
  });
})();
