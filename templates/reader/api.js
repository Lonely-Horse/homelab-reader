/* reader/api.js — 契约 §③ 的四个请求 + 状态码中文提示（classic script） */
(function () {
  window.HL = window.HL || {};
  const enc = new TextEncoder();
  const MSG = { 401: '请先登录', 404: '书籍不存在或已删除', 415: 'EPUB 暂不支持在线阅读' };
  const api = '/api/books/';

  function bytes(s) { return enc.encode(s).length; }

  function reason(status, body) {
    if (MSG[status]) return MSG[status];
    const e = body && body.error;
    return typeof e === 'string' && e ? e : '请求失败（' + status + '）';
  }

  async function req(url, opts) {
    try {
      const res = await fetch(url, Object.assign({ credentials: 'include' }, opts || {}));
      const ct = res.headers.get('content-type') || '';
      const body = ct.indexOf('json') >= 0 ? await res.json() : await res.text();
      return { ok: res.ok, status: res.status, body, error: reason(res.status, body) };
    } catch (e) {
      const abort = e && e.name === 'AbortError';
      return { ok: false, status: 0, body: null, error: abort ? '已取消' : '网络异常，请重试', aborted: abort };
    }
  }

  HL.api = {
    bytes,
    reason,
    meta: function (id, signal) { return req(api + encodeURIComponent(id) + '/meta', { signal: signal }); },
    progress: function (id, signal) { return req(api + encodeURIComponent(id) + '/progress', { signal: signal }); },
    text: function (id, start, size, signal) {
      const q = api + encodeURIComponent(id) + '/text?start=' + Math.max(0, start | 0) + '&bytes=' + (size | 0);
      return req(q, { signal: signal });
    },
    /* 进度保存：失败静默；关闭/后台时 keepalive 立即发出 */
    save: function (id, pos, ch) {
      try {
        return fetch(api + encodeURIComponent(id) + '/progress', {
          method: 'POST',
          credentials: 'include',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pos: Math.max(0, pos | 0), ch: Math.max(0, ch | 0) }),
        }).then(function (r) { return r.ok; }, function () { return false; });
      } catch (e) { return Promise.resolve(false); }
    },
  };
})();
