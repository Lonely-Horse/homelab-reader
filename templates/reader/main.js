/* reader/main.js — 阅读器状态机：page/scroll、模式切换、进度防抖与关闭 flush、415 拦截 */
(function () {
  window.HL = window.HL || {};
  const $ = s => document.querySelector(s);
  const MAX_SCROLL_PARAS = 120;
  const S = {
    id: 0, meta: null, buf: null, pager: null, scroll: null, heads: null, gen: 1,
    mode: localStorage.getItem('hl_rmode') || 'page',
    cursor: { pos: 0, ch: 0 }, turning: false, timer: 0, tick: false,
  };
  const now = () => (S.mode === 'page' && S.pager ? S.pager.start : (S.scroll ? S.scroll.cursor : S.cursor));
  const errMsg = e => (e && e.error) || '加载失败，请重试';
  const alive = g => g === S.gen;
  const nearBottom = () => { const v = $('#rdViewport'); return v.scrollTop + v.clientHeight >= v.scrollHeight - v.clientHeight * 2; }; const atBottom = () => { const v = $('#rdViewport'); return v.scrollTop + v.clientHeight >= v.scrollHeight - 2; };
  function chapterAt(pos) {
    const chs = (S.meta && S.meta.chapters) || []; let cur = null;
    for (let i = 0; i < chs.length && chs[i].pos <= pos; i++) cur = chs[i];
    return cur;
  }
  function updatePos() {
    const total = (S.meta && S.meta.total) || 0; let c = now();
    if (S.mode === 'scroll' && S.buf && S.buf.atEnd && atBottom()) { c = { pos: total, ch: 0 }; if (S.scroll) S.scroll.cursor = c; }
    S.cursor = c; let bytePos = c.pos;
    if (total && c.ch > 0 && S.buf) { const i = S.buf.indexAt(c.pos), p = i >= 0 ? S.buf.paras[i] : null; if (p) bytePos = p.pos + Math.min(p.bytes, (c.ch / (Array.from(p.text).length || 1)) * p.bytes); }
    let pct = total ? Math.min(100, Math.max(0, bytePos * 100 / total)) : 0; if (S.mode === 'page' && S.pager && total && S.pager.next.pos >= total) pct = 100;
    const ch = chapterAt(c.pos); HL.ui.update(pct, ch ? ch.title : '', c, S.mode === 'page' && S.pager ? { prev: S.pager.stack.length > 0, next: !(total && S.pager.next.pos >= total) } : null);
    if (S.buf && S.mode === 'page') S.buf.trimBefore(c.pos - 65536);
  }
  function save() { clearTimeout(S.timer); if (S.id) { const c = now(); HL.api.save(S.id, c.pos, c.ch); } }
  function scheduleSave() { clearTimeout(S.timer); S.timer = setTimeout(save, 2000); }
  function makeNode(p, ch) { const el = document.createElement('p');
    el.className = 'rd-p' + (ch > 0 || p.cont ? ' cont' : '') + (S.heads && S.heads.has(p.pos) && ch === 0 ? ' rd-h' : '');
    el.dataset.pos = p.pos; el.dataset.ch = ch || 0; el.textContent = ch > 0 ? Array.from(p.text).slice(ch).join('') : p.text; return el;
  }
  function updateScrollCursor() {
    if (!S.scroll || !S.scroll.nodes.length) return;
    const v = $('#rdViewport'), pad = parseFloat(getComputedStyle($('#rdPage')).paddingTop) || 0, base = v.getBoundingClientRect().top + pad; let node = S.scroll.nodes[0];
    for (let i = 0; i < S.scroll.nodes.length && S.scroll.nodes[i].getBoundingClientRect().top - base <= 2; i++) node = S.scroll.nodes[i];
    const r = node.getBoundingClientRect(), n = Array.from(node.textContent).length, c0 = Number(node.dataset.ch) || 0;
    const frac = Math.min(1, Math.max(0, (base - r.top) / Math.max(1, r.height)));
    S.scroll.cursor = { pos: Number(node.dataset.pos), ch: c0 + Math.floor(frac * n) }; updatePos();
    if (S.buf) { S.buf.trimBefore(Number(S.scroll.nodes[0].dataset.pos) - 65536); if (!S.scroll.busy && S.buf.paras.length > 900) S.buf.trimAfter(Number(S.scroll.nodes[S.scroll.nodes.length - 1].dataset.pos)); }
  }
  async function enterScroll(c) {
    const gen = S.gen, b = S.buf, page = $('#rdPage'), view = $('#rdViewport');
    let idx = b.indexAt(c.pos); if (idx < 0 || c.pos >= b.paras[idx].pos + b.paras[idx].bytes) { await b.open(c.pos); if (!alive(gen)) return; idx = b.indexAt(c.pos); if (idx < 0) idx = 0; }
    let ch = c.ch || 0, p0 = idx >= 0 ? b.paras[idx] : null;
    if (p0) { const n = Array.from(p0.text).length; if (ch >= n) {
      while (idx + 1 >= b.paras.length && !b.atEnd) { const m = b.paras.length; await b.more(); if (b.paras.length === m) break; }
      if (idx + 1 < b.paras.length) { idx++; ch = 0; p0 = b.paras[idx]; c = { pos: p0.pos, ch: 0 }; } else { ch = 0; c = { pos: p0.pos, ch: 0 }; }
    } }
    const hasPre = !!(p0 && ch > 0); page.textContent = ''; const nodes = [];
    if (hasPre) { const pre = document.createElement('p'); pre.className = 'rd-p' + (S.heads && S.heads.has(p0.pos) ? ' rd-h' : '');
      pre.dataset.pos = p0.pos; pre.dataset.ch = 0; pre.textContent = Array.from(p0.text).slice(0, ch).join(''); nodes.push(pre); page.appendChild(pre); }
    for (let i = idx; i < b.paras.length && nodes.length < MAX_SCROLL_PARAS; i++) { nodes.push(makeNode(b.paras[i], i === idx ? ch : 0)); ch = 0; }
    nodes.forEach(n => page.appendChild(n)); S.scroll = { nodes: nodes, cursor: { pos: c.pos, ch: c.ch || 0 }, busy: false };
    if (page.scrollHeight <= view.clientHeight * 1.5 && !b.atEnd) await appendScroll();
    if (!alive(gen) || S.scroll === null || S.buf !== b) return;
    const anchor = hasPre ? nodes[1] : nodes[0];
    if (anchor) { const pad = parseFloat(getComputedStyle(page).paddingTop) || 0; view.scrollTop = Math.max(0, anchor.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop - pad); }
    updateScrollCursor(); if (b.firstPos > 0) prependScroll();
  }
  function trimTop() {
    const sc = S.scroll, v = $('#rdViewport');
    if (!sc) return;
    const st = v.scrollTop; let visible = 0;
    for (; visible < sc.nodes.length && sc.nodes[visible].getBoundingClientRect().bottom - v.getBoundingClientRect().top + st <= st; visible++) {}
    const remove = Math.min(Math.max(0, visible - 40), sc.nodes.length - 20); if (remove <= 0) return; const h0 = v.scrollHeight;
    for (let i = 0; i < remove; i++) sc.nodes[i].remove(); sc.nodes = sc.nodes.slice(remove);
    v.scrollTop = st - (h0 - v.scrollHeight);
  }
  async function appendScroll() {
    const sc = S.scroll, b = S.buf, gen = S.gen;
    if (!sc || sc.busy || !b || S.mode !== 'scroll') return; sc.busy = true; trimTop();
    try {
      for (let g = 0; g < 6 && !b.atEnd && sc.nodes.length < MAX_SCROLL_PARAS && nearBottom(); g++) {
        const last = sc.nodes[sc.nodes.length - 1], lp = last ? Number(last.dataset.pos) : -1, before = b.paras.length; await b.more();
        if (!alive(gen) || S.mode !== 'scroll' || S.scroll !== sc || S.buf !== b) return;
        const idx = b.indexAt(lp); if (idx < 0) return; const page = $('#rdPage');
        for (let i = idx + 1; i < b.paras.length && sc.nodes.length < MAX_SCROLL_PARAS; i++) { const n = makeNode(b.paras[i], 0); page.appendChild(n); sc.nodes.push(n); }
        if (b.paras.length === before) break;
      }
      if (sc.nodes.length > MAX_SCROLL_PARAS) trimTop(); HL.ui.hideError();
    } catch (e) { if (alive(gen)) HL.ui.showError(errMsg(e), appendScroll); } finally { sc.busy = false; }
  }
  async function prependScroll() {
    const sc = S.scroll, b = S.buf, gen = S.gen;
    if (!sc || sc.busy || !b || S.mode !== 'scroll') return; sc.busy = true;
    try {
      let pos = Number(sc.nodes[0].dataset.pos), idx = b.indexAt(pos) - 1;
      if (idx < 0 && b.firstPos > 0) { if (!(await b.prepend())) return;
        if (!alive(gen) || S.mode !== 'scroll' || S.scroll !== sc || S.buf !== b) return;
        idx = b.indexAt(pos) - 1;
      }
      if (idx < 0) return;
      const v = $('#rdViewport'), h0 = v.scrollHeight, st = v.scrollTop;
      const page = $('#rdPage'), frag = document.createDocumentFragment(), add = [];
      while (idx >= 0 && add.length < 40) { const el = makeNode(b.paras[idx], 0); frag.insertBefore(el, frag.firstChild); add.unshift(el); idx--; }
      page.insertBefore(frag, page.firstChild); sc.nodes = add.concat(sc.nodes);
      v.scrollTop = st + (v.scrollHeight - h0);
      while (sc.nodes.length > MAX_SCROLL_PARAS) sc.nodes.pop().remove();
    } catch (e) { if (alive(gen)) HL.ui.showError(errMsg(e), prependScroll); } finally { sc.busy = false; }
  }
  function onScroll() {
    if (!S.scroll || S.mode !== 'scroll' || S.tick) return;
    S.tick = true;
    requestAnimationFrame(() => {
      S.tick = false;
      if (!S.scroll) return;
      updateScrollCursor(); scheduleSave();
      const v = $('#rdViewport');
      if (v.scrollTop <= v.clientHeight * 2) prependScroll();
      if (nearBottom()) appendScroll();
    });
  }
  async function turn(dir) {
    if (!S.id || S.mode !== 'page' || !S.pager || S.turning) return;
    S.turning = true; const gen = S.gen, animate = HL.ui.canAnimate();
    if (animate) HL.ui.flipBegin(dir);
    try {
      const ok = dir === 'next' ? await S.pager.nextPage() : await S.pager.prevPage();
      if (!alive(gen) || !S.id) { HL.ui.flipCancel(); return; }
      if (!ok) { HL.ui.flipCancel(); if (dir === 'next') HL.ui.end(); return; }
      HL.ui.flipPlay(dir, animate); updatePos(); scheduleSave();
    } catch (e) {
      if (!alive(gen)) return; HL.ui.flipCancel();
      if (e && e.status === 401) { if (window.openAuthModal) openAuthModal('login'); } else HL.ui.showError(errMsg(e), () => turn(dir));
    } finally { S.turning = false; }
  }
  async function goChapter(pos) {
    if (!S.id) return; const gen = S.gen;
    try {
      if (S.mode === 'scroll') await enterScroll({ pos: pos, ch: 0 }); else { await S.pager.goTo({ pos: pos, ch: 0 }); HL.ui.setFirst(); if (!S.pager.stack.length) { const pv = await S.pager.rewind(S.pager.start).catch(() => null); if (pv && alive(gen)) S.pager.stack.push(pv); } }
      if (!alive(gen)) return;
      updatePos(); scheduleSave();
    } catch (e) { if (alive(gen)) HL.ui.showError(errMsg(e), () => goChapter(pos)); }
  }
  async function setMode(m) {
    if (!S.id || m === S.mode) return;
    const c = now(), gen = S.gen;
    S.mode = m; localStorage.setItem('hl_rmode', m); HL.ui.setMode(m);
    try {
      if (m === 'scroll') { S.pager.stack = []; await enterScroll(c); }
      else { const cc = S.scroll ? S.scroll.cursor : c; S.scroll = null; await S.pager.first(S.pager.cursorAt(cc.pos, cc.ch)); HL.ui.setFirst(); if (!S.pager.stack.length) { const pv = await S.pager.rewind(S.pager.start).catch(() => null); if (pv) S.pager.stack.push(pv); } }
      if (!alive(gen)) return; updatePos(); scheduleSave();
    } catch (e) { if (alive(gen)) HL.ui.showError(errMsg(e), () => setMode(m)); }
  }
  async function relayout() {
    if (!S.id || !S.pager || !S.buf) return; const gen = S.gen;
    try {
      if (S.mode === 'page') { await S.pager.relayout(S.pager.start); HL.ui.setFirst(); }
      else await enterScroll(S.scroll ? S.scroll.cursor : S.cursor);
      if (!alive(gen)) return; updatePos(); scheduleSave();
    } catch (e) { if (alive(gen)) HL.ui.showError(errMsg(e), relayout); }
  }
  function close() {
    save(); HL.ui.exitFullscreen(); HL.ui.close(); S.gen++; S.id = 0; S.meta = null; S.buf = null; S.pager = null; S.scroll = null; S.heads = null; S.cursor = { pos: 0, ch: 0 }; S.turning = false;
    if (HL.shelf && HL.shelf.reload) HL.shelf.reload();
  }
  async function open(id, title) {
    if (S.turning) return;
    const gen = ++S.gen;
    const meta = await HL.api.meta(id);
    if (!alive(gen)) return;
    if (!meta.ok) {
      if (meta.status === 401) { if (window.openAuthModal) openAuthModal('login'); return; }
      if (meta.status === 415) {
        S.id = 0; S.meta = { chapters: [] };
        HL.ui.open(title || '', { chapters: [] }); HL.ui.setMode(S.mode); HL.ui.unsupported(meta.error);
        return;
      }
      toast(meta.status === 404 ? '书籍不存在或已删除' : (meta.error || '无法打开书籍'));
      return;
    }
    S.id = id; S.meta = meta.body || {}; S.scroll = null; S.pager = null; S.heads = new Set((S.meta.chapters || []).map(function (c) { return c.pos; })); S.buf = new HL.TextBuffer(id, S.meta);
    HL.ui.open(title || S.meta.title || '', S.meta); HL.ui.setMode(S.mode);
    S.pager = new HL.Paginator({ page: $('#rdPage'), measure: $('#rdMeasure'), chapters: (S.meta.chapters || []).map(function (c) { return c.pos; }) }, S.buf); await S.pager.init(); if (!alive(gen)) return;
    const pr = S.meta.progress || { pos: 0, ch: 0 }, p0 = Math.min(pr.pos || 0, Math.max(0, (S.meta.total || 0) - 1));
    try {
      await S.buf.open(p0); if (!alive(gen)) return;
      const c = S.pager.cursorAt(p0, pr.ch || 0);
      if (S.mode === 'scroll') await enterScroll(c); else { await S.pager.first(c); HL.ui.setFirst(); if (!S.pager.stack.length) { const pv = await S.pager.rewind(S.pager.start).catch(() => null); if (pv && alive(gen)) S.pager.stack.push(pv); } }
      if (!alive(gen)) return;
      updatePos();
    } catch (e) { if (alive(gen)) { S.id = 0; HL.ui.showError(errMsg(e), () => open(id, title)); } }
  }
  let rz = 0; const onResize = () => { if (!S.id) return; clearTimeout(rz); rz = setTimeout(relayout, 150); };
  window.addEventListener('resize', onResize); window.addEventListener('orientationchange', onResize);
  $('#rdViewport').addEventListener('scroll', onScroll, { passive: true });
  HL.ui.init({
    next: () => turn('next'), prev: () => turn('prev'), close: close,
    goChapter: goChapter, modeChanged: setMode, prefChanged: relayout,
    retry: function () {}, hidden: save,
  });
  HL.reader = { open: open, close: close };
})();
