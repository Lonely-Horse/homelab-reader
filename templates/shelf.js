/* shelf.js — 书架渲染、上传（仅 .txt）、删除确认、进度条 */
(function () {
  window.HL = window.HL || {};
  const $ = s => document.querySelector(s);
  const UNLOCK = '<div class="big"></div><p class="empty-title">书架未解锁</p><p class="empty-hint">登录后即可看到你的藏书。</p>';
  let books = [], pending = null;
  const label = t => String(t || '').replace(/\.(txt|epub)$/i, '');
  const fmt = f => String(f || '').replace('.', '').toUpperCase() || 'TXT';
  const pctOf = b => Math.max(0, Math.min(100, Number(b.progress) || 0));

  function card(b) {
    const t = label(b.title), p = pctOf(b);
    const enc = b.encoding ? '<span class="book-enc">' + escapeHtml(b.encoding) + '</span>' : '';
    return '<div class="book-card' + (p > 0 ? ' has-progress' : '') + '" data-id="' + b.id + '" title="' + escapeHtml(t) + '" tabindex="0" role="button">' +
      '<div class="book-cover"><span class="cover-title">' + escapeHtml(t) + '</span>' +
      '<span class="cover-mark">' + escapeHtml(fmt(b.format)) + '</span>' +
      '<button class="book-del" data-del="' + b.id + '" title="删除" aria-label="删除《' + escapeHtml(t) + '》">✕</button></div>' +
      '<div class="book-caption"><div class="book-title">' + escapeHtml(t) + '</div>' +
      '<div class="book-meta">' + enc + '<span>' + fmtSize(b.size) + '</span></div></div>' +
      '<div class="book-progress" aria-hidden="true"><i style="width:' + p.toFixed(1) + '%"></i></div>' +
      '<div class="book-cont">' + (p > 0 ? '继续阅读 ' + p.toFixed(1) + '%' : '开始阅读') + '</div></div>';
  }
  function empty(html) { const w = $('#shelfList'), e = $('#shelfEmpty'); w.textContent = ''; e.style.display = 'block'; e.innerHTML = html; }

  async function load() {
    if (!getStoredUsername()) { books = []; return empty(UNLOCK); }
    try {
      const r = await jfetch(API.books);
      if (!r.ok) {
        const denied = r.status === 401 || r.status === 403;
        return empty(denied ? UNLOCK : '<div class="big"></div><p class="empty-title">书架读取失败</p><p class="empty-hint">服务端返回 ' + r.status + '，刷新页面再试一次。</p>');
      }
      books = Array.isArray(r.body) ? r.body : [];
      if (!books.length) return empty('<div class="big"></div><p class="empty-title">书架还是空的</p><p class="empty-hint">用右上角的「添加书籍」放入第一本 TXT。</p>');
      $('#shelfEmpty').style.display = 'none';
      $('#shelfList').innerHTML = books.map(card).join('');
    } catch (e) {
      empty('<div class="big"></div><p class="empty-title">没能读到书架</p><p class="empty-hint">检查服务是否在运行，然后刷新页面。</p>');
    }
  }
  function openBook(id) {
    if (!getStoredUsername()) { openAuthModal('login'); toast('请先登录'); return; }
    const b = books.find(x => String(x.id) === String(id));
    if (HL.reader) HL.reader.open(id, b ? label(b.title) : '');
  }
  function openDel(b) {
    pending = b.id;
    $('#delHint').textContent = '确定删除《' + label(b.title) + '》吗？删除后无法恢复。';
    $('#delMsg').textContent = ''; $('#delMask').classList.add('open');
  }
  function askDelete(id) {
    if (!getStoredUsername()) { openAuthModal('login'); return; }
    const b = books.find(x => String(x.id) === String(id));
    if (b) openDel(b);
  }
  function initShelf() {
    $('#shelfList').addEventListener('click', e => {
      const d = e.target.closest('[data-del]');
      if (d) { e.stopPropagation(); askDelete(d.dataset.del); return; }
      const c = e.target.closest('.book-card');
      if (c) openBook(c.dataset.id);
    });
    $('#shelfList').addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('book-card')) { e.preventDefault(); openBook(e.target.dataset.id); }
    });
    $('#btnAddBook').addEventListener('click', () => {
      if (!getStoredUsername()) { openAuthModal('login'); toast('请先登录'); return; }
      $('#addMsg').textContent = ''; $('#addMask').classList.add('open');
    });
    $('#closeAdd').addEventListener('click', () => $('#addMask').classList.remove('open'));
    $('#addForm').addEventListener('submit', async e => {
      e.preventDefault();
      const f = $('#bkFile'), msg = $('#addMsg');
      if (!f.files || !f.files[0]) { msg.className = 'msg err'; msg.textContent = '请选择要上传的文件'; return; }
      if (!/\.txt$/i.test(f.files[0].name)) { msg.className = 'msg err'; msg.textContent = '仅支持 .txt 文件'; return; }
      const fd = new FormData(); fd.append('file', f.files[0]);
      msg.className = 'msg'; msg.textContent = '正在上传…';
      try {
        const res = await fetch(API.upload, { method: 'POST', body: fd, credentials: 'include' });
        const ct = res.headers.get('content-type') || '';
        const body = ct.indexOf('json') >= 0 ? await res.json() : await res.text();
        if (res.ok) {
          msg.className = 'msg ok'; msg.textContent = '上传成功'; $('#addForm').reset();
          setTimeout(() => { $('#addMask').classList.remove('open'); load(); }, 600);
        } else {
          msg.className = 'msg err';
          msg.textContent = (body && body.error) || (typeof body === 'string' && body) || ('失败：' + res.status);
        }
      } catch (err) { msg.className = 'msg err'; msg.textContent = '上传失败，请检查网络'; }
    });
    $('#closeDel').addEventListener('click', () => $('#delMask').classList.remove('open'));
    $('#btnCancelDel').addEventListener('click', () => { $('#delMask').classList.remove('open'); pending = null; });
    $('#btnConfirmDel').addEventListener('click', async () => {
      if (pending == null) return;
      const msg = $('#delMsg'); msg.className = 'msg'; msg.textContent = '正在删除…';
      try {
        const r = await jfetch('/api/books/' + pending, { method: 'DELETE' });
        if (r.ok) { pending = null; $('#delMask').classList.remove('open'); toast('已删除'); load(); return; }
        msg.className = 'msg err'; msg.textContent = (r.body && r.body.error) || ('删除失败：' + r.status);
      } catch (e) { msg.className = 'msg err'; msg.textContent = '删除失败，请检查网络'; }
    });
  }
  function init() { initShelf(); initAuth(load); document.addEventListener('hl:logout', load); load(); }
  document.addEventListener('DOMContentLoaded', init);
  HL.shelf = { reload: load };
})();
