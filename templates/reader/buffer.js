/* reader/buffer.js — 连续窗口缓冲：只认 resp.next，段落切分，跨窗口续段，超长段强制分块 */
(function () {
  window.HL = window.HL || {};
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const LEAD = /^[\s\u3000]+/;
  const TRAIL = /\s+$/;
  const bytes = function (s) { return enc.encode(s).length; };
  const FORCE = 204800, ASC = /[A-Za-z0-9.,;:!?'"()\[\]{}\-]/;
  function plain(seg, mode) {
    const t = seg.replace(LEAD, '').replace(TRAIL, '');
    return mode === 'blank' ? t.replace(/\n/g, (m, o, s) => ASC.test(s[o - 1] || '') && ASC.test(s[o + 1] || '') ? ' ' : '') : t;
  }

  function parseWindow(content, base, mode, dropFirst) {
    const sep = mode === 'blank' ? '\n\n' : '\n';
    const out = [];
    let i = 0, used = 0;
    for (;;) {
      const j = content.indexOf(sep, i);
      if (j < 0) break;
      const seg = content.slice(i, j);
      push(seg, base + used);
      let k = j + sep.length;
      if (mode === 'blank') { while (content[k] === '\n') k++; }
      used += bytes(seg) + (k - j);
      i = k;
    }
    if (dropFirst && out.length) out.shift();
    return out;
    function push(seg, pos) {
      const text = plain(seg, mode);
      if (text) out.push({ pos: pos, text: text, bytes: bytes(seg), cont: false });
    }
  }

  class TextBuffer {
    constructor(id, meta, signal) {
      this.id = id;
      this.signal = signal;
      this.mode = meta && meta.para_mode === 'line' ? 'line' : 'blank';
      this.total = (meta && meta.total) || 0;
      this.win = 16384;
      this.paras = [];
      this.raw = '';
      this.rawStart = 0;
      this.rawBytes = 0;
      this.next = 0;
      this.atEnd = false;
      this.longCont = false;
    }
    get firstPos() { return this.paras.length ? this.paras[0].pos : this.next; }

    indexAt(pos) { let lo = 0, hi = this.paras.length - 1, ans = -1;
      while (lo <= hi) {
        const m = (lo + hi) >> 1;
        if (this.paras[m].pos <= pos) { ans = m; lo = m + 1; } else { hi = m - 1; }
      }
      return ans;
    }

    indexContaining(pos) {
      const i = this.indexAt(pos);
      return i >= 0 && pos < this.paras[i].pos + this.paras[i].bytes ? i : -1;
    }

    async _window(start, retry) {
      const r = await HL.api.text(this.id, start, this.win, this.signal);
      if (!r.ok) throw r;
      const b = r.body || {};
      const rs = Number(b.start), nx = Number(b.next);
      const good = rs >= 0 && nx >= rs && bytes(b.content || '') === nx - rs && (b.at_end || nx > start);
      if (!good) {
        if (retry) throw { status: 0, error: '窗口数据异常，请重试' };
        const back = rs >= 0 ? rs : start;
        this._clear(back);
        this.atEnd = false;
        return this._window(back, true);
      }
      return { content: b.content || '', start: rs, next: nx, at_end: !!b.at_end };
    }

    _clear(start) {
      this.paras = []; this.raw = ''; this.rawBytes = 0;
      this.rawStart = start; this.next = start; this.longCont = false;
    }

    _take(seg, pos, cont, blen) {
      const text = plain(seg, this.mode);
      const nb = blen || bytes(seg);
      if (text) this.paras.push({ pos: pos, text: text, bytes: nb, cont: !!cont });
      return nb;
    }

    _parse() {
      let i = 0, used = 0;
      for (;;) {
        const j = this.raw.indexOf(this.mode === 'blank' ? '\n\n' : '\n', i);
        if (j < 0) break;
        used += this._take(this.raw.slice(i, j), this.rawStart + used, this.longCont);
        let k = j + (this.mode === 'blank' ? 2 : 1);
        if (this.mode === 'blank') { while (this.raw[k] === '\n') k++; }
        used += k - j; i = k; this.longCont = false;
      }
      if (this.atEnd && i < this.raw.length) {
        used += this._take(this.raw.slice(i), this.rawStart + used, this.longCont);
        i = this.raw.length;
      }
      if (used > 0) {
        this.raw = this.raw.slice(i);
        this.rawStart += used;
        this.rawBytes -= used;
      }
      if (!this.atEnd && this.rawBytes >= FORCE) {
        const all = enc.encode(this.raw);
        let cut = Math.min(all.length, FORCE);
        while (cut > 0 && cut < all.length && (all[cut] & 0xC0) === 0x80) cut--;
        if (cut > 0) {
          const head = dec.decode(all.slice(0, cut));
          this._take(head, this.rawStart, this.longCont, cut);
          this.raw = this.raw.slice(head.length);
          this.rawStart += cut; this.rawBytes -= cut; this.longCont = true;
        }
      }
    }

    _append(w, reqStart) {
      const from = Math.max(reqStart, w.start);
      let content = w.content;
      const skip = from - w.start;
      if (skip > 0) content = dec.decode(enc.encode(content).slice(skip));
      if (!this.raw) this.rawStart = from; else if (from > this.rawStart + this.rawBytes) { this.raw = ''; this.rawBytes = 0; this.rawStart = from; }
      this.raw += content;
      this.rawBytes += bytes(content);
      this.next = w.next;
      this.atEnd = w.at_end;
      this._parse();
    }

    async open(pos) {
      const start = Math.max(0, pos | 0);
      const w = await this._window(start, false);
      this._clear(w.start);
      this._append(w, w.start);
      let guard = 0;
      while (!this.paras.length && !this.atEnd && guard++ < 16) await this.more();
      if (this.atEnd && start > 0 && (start >= this.total - 1 || !this.paras.length)) {
        const b = await this._window(Math.max(0, this.total - this.win), false);
        this._clear(b.start); this._append(b, b.start);
        guard = 0; while ((!this.paras.length || !this.atEnd) && guard++ < 16) await this.more();
      }
      return this.paras;
    }

    async more() {
      if (this.atEnd) return 0;
      const before = this.paras.length;
      const w = await this._window(this.next, false);
      this._append(w, this.next);
      return this.paras.length - before;
    }

    async ensure(absPos) { let guard = 0; while (!this.atEnd && this.next < absPos && guard++ < 16) await this.more(); }

    async ensurePara(pos) {
      let guard = 0;
      while (!this.atEnd && this.indexContaining(pos) < 0 && guard++ < 16) await this.more();
      return this.indexContaining(pos);
    }

    async prepend() {
      const first = this.firstPos;
      if (first <= 0) return 0;
      const w = await this._window(Math.max(0, first - this.win), false);
      const list = parseWindow(w.content, w.start, this.mode, w.start > 0);
      const have = {};
      for (let i = 0; i < this.paras.length; i++) have[this.paras[i].pos] = 1;
      const add = list.filter(function (p) { return p.pos < first && !have[p.pos]; });
      if (add.length) this.paras = add.concat(this.paras);
      return add.length;
    }

    trimAfter(pos) {
      const i = this.indexAt(pos); if (i < 0) return;
      const cut = this.paras[i].pos + this.paras[i].bytes;
      this.paras = this.paras.slice(0, i + 1);
      if (this.next > cut) { this.next = cut; this.raw = ''; this.rawBytes = 0; this.rawStart = cut; this.atEnd = cut >= this.total; }
    }

    trimBefore(pos) {
      let i = 0;
      while (i < this.paras.length - 1 && this.paras[i].pos + this.paras[i].bytes <= pos) i++;
      if (i > 0) this.paras = this.paras.slice(i);
    }
  }

  HL.TextBuffer = TextBuffer;
})();
