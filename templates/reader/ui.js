/* reader/ui.js — 天头地脚、设置/目录、纸页动效、键盘滑动、错误面板（监听器只绑一次） */
(function () {
  window.HL = window.HL || {};
  const $ = s => document.querySelector(s);
  const on = (s, e, f) => $(s).addEventListener(e, f);
  const qsa = (s, f) => document.querySelectorAll(s).forEach(f);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const P = {
    font: +localStorage.getItem('hl_rd_font') || 19,
    leading: +(localStorage.getItem('hl_rd_leading') || 0) || 1.9,
    width: +localStorage.getItem('hl_rd_width') || 38,
    face: localStorage.getItem('hl_rface') || 'serif',
  };
  let H = {}, bound = false, first = false, timer = 0, sx = 0, sy = 0, swipe = false, wheelLock = 0, mode = 'page';

  function applyPrefs() {
    P.font = clamp(P.font | 0, 14, 28);
    P.leading = Math.round(clamp(P.leading, 1.6, 2.2) * 10) / 10;
    P.width = clamp(Math.round(P.width / 2) * 2, 34, 46); if (P.face !== 'sans') P.face = 'serif';
    const r = $('#readerMask');
    r.style.setProperty('--rd-fs', P.font + 'px'); r.style.setProperty('--rd-lh', String(P.leading));
    r.style.setProperty('--rd-w', 'calc(' + P.width + ' * var(--rd-fs))');
    r.style.setProperty('--rd-read', P.face === 'sans' ? 'var(--font-sans)' : 'var(--font-serif)');
    r.classList.toggle('rd-sans', P.face === 'sans');
    $('#rdFontVal').textContent = P.font; $('#rdLeadVal').textContent = P.leading.toFixed(1); $('#rdWidthVal').textContent = P.width;
    qsa('#rdFaceSeg button', b => b.setAttribute('aria-pressed', String(b.dataset.face === P.face)));
    localStorage.setItem('hl_rd_font', String(P.font)); localStorage.setItem('hl_rd_leading', P.leading.toFixed(1)); localStorage.setItem('hl_rd_width', String(P.width)); localStorage.setItem('hl_rface', P.face);
    if (bound && H.prefChanged) H.prefChanged();
  }
  function wake() {
    $('#rdTop').classList.remove('off'); $('#rdBottom').classList.remove('off'); clearTimeout(timer); timer = setTimeout(() => {
      if ($('#rdMenu').classList.contains('open') || $('#rdDrawer').classList.contains('open')) return;
      $('#rdTop').classList.add('off'); $('#rdBottom').classList.add('off');
    }, 3000);
  }
  function hide() { clearTimeout(timer); $('#rdTop').classList.add('off'); $('#rdBottom').classList.add('off'); closeMenu(); }
  function toggleChrome() { if ($('#rdTop').classList.contains('off')) wake(); else hide(); }
  function closeMenu() { $('#rdMenu').classList.remove('open'); $('#rdMenuBtn').setAttribute('aria-expanded', 'false'); }
  function openDrawer() { $('#rdDrawer').classList.add('open'); $('#rdDrawer').setAttribute('aria-hidden', 'false'); $('#rdScrim').classList.add('show'); }
  function closeDrawer() { $('#rdDrawer').classList.remove('open'); $('#rdDrawer').setAttribute('aria-hidden', 'true'); $('#rdScrim').classList.remove('show'); }
  function hideError() { $('#rdError').hidden = true; }
  function isFull() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function exitFullscreen() {
    try { if (!isFull()) return; const x = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen; if (x) { const p = x.call(document); if (p && p.catch) p.catch(function () {}); } } catch (e) {}
  }
  function toggleFullscreen() {
    try {
      if (isFull()) return exitFullscreen();
      const el = $('#readerMask'), f = el.requestFullscreen || el.webkitRequestFullscreen; if (f) { const p = f.call(el); if (p && p.catch) p.catch(function () {}); }
    } catch (e) {}
  }
  function maybeFullscreen() {
    try {
      if (window.matchMedia('(pointer: coarse)').matches && !isFull()) {
        const el = $('#readerMask'), f = el.requestFullscreen || el.webkitRequestFullscreen; if (f) { const p = f.call(el); if (p && p.catch) p.catch(function () {}); }
      }
    } catch (e) {}
  }
  function setMode(m) {
    mode = m; $('#readerMask').classList.toggle('rd-scroll', m === 'scroll'); qsa('#rdModeSeg button', b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    $('#rdPrev').style.display = $('#rdNext').style.display = m === 'page' ? '' : 'none';
  }
  function setNav(s) {
    [['#rdPrev', s.prev], ['#rdNext', s.next]].forEach(function (pair) { const b = $(pair[0]); b.disabled = !pair[1]; b.setAttribute('aria-disabled', String(!pair[1])); });
  }
  function setMeta(meta) {
    const toc = $('#rdToc'), chs = (meta && meta.chapters) || [];
    toc.textContent = ''; $('#rdTocBtn').style.display = chs.length ? '' : 'none';
    chs.forEach(c => { const b = document.createElement('button'); b.className = 'rd-chap'; b.dataset.pos = String(c.pos); b.textContent = c.title; toc.appendChild(b); });
  }
  function flipBegin(dir) {
    if (!first || reduced()) return; const g = $('#rdGhost');
    g.innerHTML = $('#rdPage').innerHTML; g.className = 'rd-ghost show'; g.dataset.dir = dir;
  }
  function flipPlay(dir, animate) {
    const p = $('#rdPage'), g = $('#rdGhost');
    p.classList.remove('rd-flip-next', 'rd-flip-prev', 'rd-fade');
    if (!animate) { g.className = 'rd-ghost'; return; } void p.offsetWidth; if (reduced()) { p.classList.add('rd-fade'); g.className = 'rd-ghost'; setTimeout(() => p.classList.remove('rd-fade'), 100); return; }
    p.classList.add(dir === 'next' ? 'rd-flip-next' : 'rd-flip-prev');
    g.classList.add(dir === 'next' ? 'rd-out-next' : 'rd-out-prev');
    setTimeout(() => { p.classList.remove('rd-flip-next', 'rd-flip-prev'); g.className = 'rd-ghost'; }, 320);
  }
  function flipCancel() { $('#rdPage').classList.remove('rd-flip-next', 'rd-flip-prev', 'rd-fade'); $('#rdGhost').className = 'rd-ghost'; }
  function markChapter(pos) {
    let cur = null; qsa('#rdToc .rd-chap', b => { if (Number(b.dataset.pos) <= pos) cur = b; b.removeAttribute('aria-current'); });
    if (cur) cur.setAttribute('aria-current', 'true');
  }

  function bind() {
    if (bound) return;
    bound = true;
    const mask = $('#readerMask'), view = $('#rdViewport');
    on('#rdBack', 'click', () => H.close());
    on('#rdTocBtn', 'click', openDrawer); on('#rdDrawerClose', 'click', closeDrawer); on('#rdScrim', 'click', closeDrawer);
    on('#rdPrev', 'click', () => { wake(); H.prev(); }); on('#rdNext', 'click', () => { wake(); H.next(); });
    on('#rdMenuBtn', 'click', () => {
      const open = $('#rdMenu').classList.toggle('open');
      $('#rdMenuBtn').setAttribute('aria-expanded', String(open)); wake();
    });
    qsa('#rdModeSeg button', b => b.addEventListener('click', () => {
      if (b.dataset.mode === mode) return;
      mode = b.dataset.mode; setMode(mode); H.modeChanged(mode); closeMenu();
    }));
    qsa('#rdFaceSeg button', b => b.addEventListener('click', () => { P.face = b.dataset.face; applyPrefs(); }));
    on('#rdMenu', 'click', e => {
      const st = e.target.closest('[data-step]');
      if (!st) return;
      const p = st.dataset.step.split(':'), v = Number(p[1]);
      if (p[0] === 'font') P.font += v;
      if (p[0] === 'leading') P.leading += v;
      if (p[0] === 'width') P.width += v;
      applyPrefs();
    });
    on('#rdThemeBtn', 'click', () => { if (window.toggleTheme) window.toggleTheme(); });
    on('#rdFullBtn', 'click', toggleFullscreen);
    on('#rdRetry', 'click', () => { hideError(); if (H.retry) H.retry(); });
    on('#rdUnsupClose', 'click', () => H.close());
    on('#rdToc', 'click', e => { const b = e.target.closest('.rd-chap'); if (b) { closeDrawer(); H.goChapter(Number(b.dataset.pos)); } });
    on('#readerMask', 'click', e => {
      if (e.target.closest('.rd-top,.rd-bottom,.rd-menu,.rd-drawer,.rd-unsupported,.rd-error')) return;
      if (!$('#rdMenu').contains(e.target) && !$('#rdMenuBtn').contains(e.target)) closeMenu();
      if ($('#rdScrim').classList.contains('show')) { closeDrawer(); return; }
      if (swipe) { swipe = false; return; }
      if (String(window.getSelection ? window.getSelection() : '').length) return;
      const r = view.getBoundingClientRect(), xr = (e.clientX - r.left) / r.width, yr = (e.clientY - r.top) / r.height;
      if (yr < 0.18 || yr > 0.82) { wake(); return; }
      if (mode !== 'page') { toggleChrome(); return; }
      if (xr < 0.3) { wake(); H.prev(); } else if (xr > 0.7) { wake(); H.next(); } else { toggleChrome(); }
    });
    view.addEventListener('pointerdown', e => { sx = e.clientX; sy = e.clientY; swipe = false; });
    view.addEventListener('pointerup', e => {
      if (mode !== 'page') return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.4) { swipe = true; H[dx < 0 ? 'next' : 'prev'](); }
    });
    view.addEventListener('wheel', e => {
      if (mode !== 'page' || Math.abs(e.deltaY) < 8 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault(); if (Date.now() < wheelLock) return; wheelLock = Date.now() + 350; wake(); H[e.deltaY > 0 ? 'next' : 'prev']();
    }, { passive: false });
    document.addEventListener('keydown', e => {
      if (!mask.classList.contains('open')) return; wake();
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isFull()) return exitFullscreen();
        if ($('#rdDrawer').classList.contains('open')) return closeDrawer();
        if ($('#rdMenu').classList.contains('open')) return closeMenu(); return H.close();
      }
      if (mode !== 'page') return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); H.prev(); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); H.next(); }
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && H.hidden) H.hidden(); });
    window.addEventListener('pagehide', () => { if (H.hidden) H.hidden(); });
  }

  HL.ui = {
    open(title, meta) {
      bind();
      const m = $('#readerMask'); m.classList.add('open'); document.body.classList.add('rd-open');
      $('#rdTitle').textContent = title || ''; $('#rdUnsupported').hidden = true; $('#rdPage').textContent = ''; $('#rdGhost').className = 'rd-ghost';
      hideError(); setMeta(meta); first = false; applyPrefs(); setMode(mode); wake(); maybeFullscreen();
    },
    init(h) { bind(); H = h || {}; },
    close() {
      $('#readerMask').classList.remove('open'); document.body.classList.remove('rd-open'); closeDrawer(); closeMenu(); flipCancel(); clearTimeout(timer); first = false;
    },
    setMeta: setMeta, setMode: setMode, setNav: setNav,
    setFirst() { first = true; },
    update(pct, chapter, cursor, nav) {
      $('#rdBar').style.width = clamp(pct, 0, 100).toFixed(2) + '%';
      $('#rdPct').textContent = pct.toFixed(1) + '%'; $('#rdChapter').textContent = chapter || '';
      markChapter(cursor.pos); if (nav) setNav(nav);
      $('#rdStatus').textContent = '进度 ' + pct.toFixed(1) + '%' + (chapter ? '，' + chapter : '');
    },
    end() { if (window.toast) window.toast('已到结尾'); },
    showError(msg, fn) { H.retry = fn; $('#rdErrMsg').textContent = msg; $('#rdError').hidden = false; },
    hideError: hideError,
    unsupported(msg) {
      $('#rdUnsupported').hidden = false;
      $('#rdUnsupMsg').textContent = msg || 'EPUB 暂不支持在线阅读'; $('#rdPage').textContent = '';
    },
    wake: wake, hideChrome: hide, closeMenu: closeMenu, closeDrawer: closeDrawer,
    canAnimate() { return first && !reduced(); },
    flipBegin: flipBegin, flipPlay: flipPlay, flipCancel: flipCancel,
    enterFullscreen: maybeFullscreen, toggleFullscreen: toggleFullscreen, exitFullscreen: exitFullscreen,
    prefs: P,
  };
})();
