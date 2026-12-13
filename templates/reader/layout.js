/* reader/layout.js — 段落+字符二分测量、句末回退、上一页栈、rewind、锚点重排 */
(function () {
  window.HL = window.HL || {};
  const RUNES = s => Array.from(s);
  const TERM = /[。！？…]/, CLOSE = /[”』》）】]/;
  const cmp = (a, b) => (a.pos - b.pos) || (a.ch - b.ch);

  class Pager {
    constructor(el, buf) {
      this.page = el.page; this.measure = el.measure; this.buf = buf; this.heads = new Set(el.chapters || []);
      this.stack = []; this.start = { pos: 0, ch: 0 }; this.next = { pos: 0, ch: 0 };
      this.avail = 600; this.lastBytes = 4096;
    }
    async init() {
      try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) {}
      this.measureBox();
    }
    measureBox() {
      const cs = getComputedStyle(this.page), lh = parseFloat(cs.lineHeight) || 30;
      const pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0;
      const pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0;
      this.avail = Math.max(lh, this.page.clientHeight - pt - pb - lh * 0.5);
      this.measure.style.width = Math.max(120, this.page.clientWidth - pl - pr) + 'px';
    }
    async _locate(pos) {
      const i = this.buf.indexContaining(pos);
      if (i >= 0) return i;
      if (pos < this.buf.firstPos || pos >= this.buf.next) await this.buf.open(pos);
      return this.buf.ensurePara(pos);
    }
    async collect(cursor, cap) {
      const out = [];
      let i = await this._locate(cursor.pos), ch = cursor.ch || 0;
      if (i < 0) return out;
      while (out.length < cap) {
        while (i >= this.buf.paras.length && !this.buf.atEnd) await this.buf.more();
        if (i >= this.buf.paras.length) break;
        const p = this.buf.paras[i], arr = RUNES(p.text), head = this.heads.has(p.pos);
        if (head && out.length) break;
        out.push({ pos: p.pos, ch: ch, full: p.text, text: ch > 0 ? arr.slice(ch).join('') : p.text,
          cont: ch > 0 || p.cont, head: head });
        i++; ch = 0;
        if (out.length % 6 === 0 && !this.fits(out)) break;
      }
      return out;
    }
    _paint(el, items, part) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const t = part >= 0 && i === items.length - 1 ? RUNES(it.text).slice(0, part).join('') : it.text;
        const p = document.createElement('p');
        p.className = 'rd-p' + (it.cont ? ' cont' : '') + (it.head ? ' rd-h' : '');
        p.textContent = t;
        frag.appendChild(p);
      }
      el.textContent = '';
      el.appendChild(frag);
    }
    fits(items) { this._paint(this.measure, items, -1); return this.measure.scrollHeight <= this.avail + 1; }
    fitsPart(items, len) { this._paint(this.measure, items, len); return this.measure.scrollHeight <= this.avail + 1; }
    maxFull(items) {
      let lo = 0, hi = items.length, best = 0;
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (this.fits(items.slice(0, m))) { best = m; lo = m; } else hi = m - 1;
      }
      return best;
    }
    maxPrefix(items, k) {
      let lo = 0, hi = RUNES(items[k].text).length, best = 0;
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (this.fitsPart(items.slice(0, k + 1), m)) { best = m; lo = m; } else hi = m - 1;
      }
      return best;
    }
    cut(text, max) {
      if (max <= 1) return 1;
      const a = RUNES(text), min = Math.max(1, Math.ceil(max * 0.6));
      for (let i = max; i >= min; i--) {
        if (!TERM.test(a[i - 1])) continue;
        let c = i;
        while (c < max && CLOSE.test(a[c])) c++;
        return c;
      }
      return max;
    }
    async after(pos) {
      let p = this.buf.indexAt(pos), guard = 0;
      while (!this.buf.atEnd && (p < 0 || p + 1 >= this.buf.paras.length) && guard++ < 4) {
        await this.buf.more();
        p = this.buf.indexAt(pos);
      }
      p = this.buf.indexAt(pos);
      if (p >= 0 && p + 1 < this.buf.paras.length) return { pos: this.buf.paras[p + 1].pos, ch: 0 };
      const cur = p >= 0 ? this.buf.paras[p] : null;
      return { pos: cur ? cur.pos + cur.bytes : pos, ch: 0 };
    }
    async layout(cursor) {
      const items = await this.collect(cursor, 80);
      if (!items.length) return { items: [], next: cursor };
      let k = this.maxFull(items), at = -1, part = -1;
      if (k < items.length) {
        const m = this.maxPrefix(items, k);
        if (m > 0) { at = k; part = this.cut(items[k].text, m); }
      }
      if (k === 0 && part < 0) { at = 0; part = 1; }
      const disp = items.slice(0, k);
      let next;
      if (part >= 0) {
        const it = items[at], full = RUNES(it.full).length, used = it.ch + part;
        next = used >= full ? await this.after(it.pos) : { pos: it.pos, ch: used };
        disp.push({ pos: it.pos, ch: it.ch, text: RUNES(it.text).slice(0, part).join(''),
          cont: it.cont, head: it.head });
      } else next = await this.after(items[k - 1].pos);
      return { items: disp, next: next };
    }
    async render(cursor) {
      const r = await this.layout(cursor);
      this.start = cursor; this.next = r.next;
      this._paint(this.page, r.items, -1);
      const d = r.next.pos - cursor.pos;
      if (d > 0) this.lastBytes = d;
      this.page.dataset.start = String(cursor.pos);
      return r;
    }
    async first(cursor) { this.stack = []; await this.render(cursor); }
    async nextPage() {
      if ((this.buf.total && this.next.pos >= this.buf.total) || cmp(this.next, this.start) <= 0) return false;
      this.stack.push(this.start);
      if (this.stack.length > 200) this.stack.shift();
      await this.render(this.next);
      return true;
    }
    async prevPage() {
      if (!this.stack.length) {
        const p = await this.rewind(this.start);
        if (!p) return false;
        await this.render(p);
        return true;
      }
      await this.render(this.stack.pop());
      if (!this.stack.length) {
        const p = await this.rewind(this.start);
        if (p && cmp(p, this.start) < 0) this.stack.push(p);
      }
      return true;
    }
    async goTo(cursor) { this.stack = []; await this.render(cursor); }
    async rewind(anchor) {
      if (anchor.pos <= 0 || !this.buf.paras.length) return null;
      const target = Math.max(0, anchor.pos - (anchor.ch ? Math.max(1024, this.lastBytes * 3) : 1));
      let guard = 0;
      while (this.buf.firstPos > target && guard++ < 4) if (!(await this.buf.prepend())) break;
      let i = this.buf.indexAt(target);
      if (i < 0) i = 0;
      let cur = { pos: this.buf.paras[i].pos, ch: 0 }, last = null;
      for (let n = 0; n < 64; n++) {
        if (cmp(cur, anchor) === 0) return null;
        const r = await this.layout(cur), c = cmp(r.next, anchor);
        if (c >= 0) return cur;
        last = cur; cur = r.next;
      }
      return last;
    }
    /* 字号/行距/字体/版心/resize 后：保留锚点重排当前页，并回退算出上一页 */
    async relayout(anchor) {
      this.measureBox(); this.stack = [];
      await this.render(anchor);
      const prev = await this.rewind(anchor);
      if (prev && cmp(prev, anchor) < 0) this.stack.push(prev);
    }
    cursorAt(pos, ch) {
      const i = this.buf.indexAt(pos);
      if (i < 0) return { pos: Math.max(0, pos | 0), ch: 0 };
      const p = this.buf.paras[i];
      if (pos >= p.pos + p.bytes) { const nx = this.buf.paras[i + 1]; return { pos: nx ? nx.pos : p.pos, ch: 0 }; }
      if (p.pos === pos) return { pos: pos, ch: Math.min(ch || 0, RUNES(p.text).length) };
      return { pos: p.pos, ch: 0 };
    }
  }
  HL.Paginator = Pager;
})();
