// BASE live collaboration extras (loaded after app.js):
//  1. Google-Docs-style remote carets and selections, with each teammate's name and colour.
//  2. A short flash + name tag on any block a teammate (or the AI) just changed.
//  3. Select text anywhere on a page → "Summarize" → a quick AI summary card (Copy / Insert below).
// Uses globals from app.js: S, H, send, req, docBlock, addBlock, canEdit, curPage, esc, md, toast.
(() => {
  'use strict';

  // ---------------------------------------------------------------- my caret → server
  function caretInfo() {
    const sel = getSelection(); if (!sel.rangeCount) return null;
    const r = sel.getRangeAt(0), node = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const ed = node && node.closest && node.closest('.ed'); if (!ed) return null;
    const blk = ed.closest('.blk'); if (!blk || !blk.dataset.id) return null;
    const pre = document.createRange(); pre.selectNodeContents(ed); pre.setEnd(r.startContainer, r.startOffset);
    return { block: blk.dataset.id, off: pre.toString().length, len: ed.contains(r.endContainer) ? r.toString().length : 0 };
  }
  let lastKey = '', selT = 0;
  function sendCaret(bid) {
    if (!S.pid) return; const c = caretInfo() || (bid ? { block: bid, off: -1, len: 0 } : null); if (!c) return;
    const k = c.block + ':' + c.off + ':' + c.len; if (k === lastKey) return; lastKey = k;
    send({ t: 'cursor', page: S.pid, block: c.block, off: c.off, len: c.len });
  }
  // app.js calls cursor(bid) on focus; route it through the caret-aware sender.
  window.cursor = bid => { clearTimeout(selT); selT = setTimeout(() => sendCaret(bid), 90); };
  document.addEventListener('selectionchange', () => { clearTimeout(selT); selT = setTimeout(() => sendCaret(), 90); });

  // ---------------------------------------------------------------- teammates' carets → screen
  function rangeAt(ed, off, len) {
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT), r = document.createRange(), end = off + len;
    let n, pos = 0, started = false;
    while ((n = w.nextNode())) {
      const L = n.length;
      if (!started && off <= pos + L) { r.setStart(n, off - pos); started = true; }
      if (started && end <= pos + L) { r.setEnd(n, end - pos); return r; }
      pos += L;
    }
    if (!started) { r.selectNodeContents(ed); r.collapse(false); return r; }
    r.setEnd(ed, ed.childNodes.length); return r;
  }
  const color = (h, a) => a == null ? `hsl(${h} 68% 44%)` : `hsl(${h} 80% 55% / ${a})`;
  let raf = 0; const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  function draw() {
    let L = document.getElementById('rcur');
    if (!L) { L = document.createElement('div'); L.id = 'rcur'; L.setAttribute('aria-hidden', 'true'); document.body.append(L); }
    L.innerHTML = ''; document.querySelectorAll('.blk.hascar').forEach(e => e.classList.remove('hascar'));
    if (!S.me || !S.users || !document.getElementById('pres').classList.contains('hidden')) return;
    const main = document.getElementById('main').getBoundingClientRect();
    const inView = q => q.bottom > main.top + 4 && q.top < main.bottom - 4;
    S.users.forEach(u => {
      if (u.id === S.me.id || u.page !== S.pid || !u.block || u.off == null || u.off < 0) return;
      const el = docBlock(u.block), ed = el && el.querySelector('.ed'); if (!ed) return;
      const tl = ed.textContent.length, off = Math.min(u.off, tl), n = Math.max(0, Math.min(u.len || 0, tl - off));
      let r; try { r = rangeAt(ed, off, n); } catch { return; }
      if (n > 0) [...r.getClientRects()].forEach(q => { if (!inView(q) || q.width < 1) return;
        const h = document.createElement('i'); h.className = 'rsel';
        h.style.cssText = `left:${q.left}px;top:${q.top}px;width:${q.width}px;height:${q.height}px;background:${color(u.hue, .24)}`; L.append(h); });
      const c = r.cloneRange(); c.collapse(false);
      let q = c.getClientRects()[0];
      if (!q || !q.height) { const b = ed.getBoundingClientRect(); q = { left: b.left + 2, top: b.top + 4, height: 22, bottom: b.top + 26 }; }
      if (!inView(q)) return;
      const k = document.createElement('div'); k.className = 'rcar';
      k.style.cssText = `left:${q.left}px;top:${q.top}px;height:${q.height}px;--c:${color(u.hue)}`;
      k.innerHTML = `<b>${esc(u.name)}</b>`; L.append(k); el.classList.add('hascar');
    });
  }
  const P = H.presence; H.presence = m => { P(m); later(); };
  document.addEventListener('scroll', later, true); addEventListener('resize', later);
  new MutationObserver(later).observe(document.getElementById('doc'), { childList: true, subtree: true, characterData: true });

  // ---------------------------------------------------------------- flash blocks others changed
  function flash(bid, by) {
    if (!by || (S.me && by === S.me.name)) return;
    const el = docBlock(bid); if (!el) return;
    const u = (S.users || []).find(x => x.name === by);
    el.style.setProperty('--fh', u ? u.hue : (by === 'AI' ? 265 : 160)); el.dataset.edit = by;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    clearTimeout(el._ft); el._ft = setTimeout(() => { el.classList.remove('flash'); delete el.dataset.edit; }, 2400);
  }
  const U = H['block.upd']; H['block.upd'] = m => { U(m); if (m.page === S.pid) flash(m.bid, m.by); later(); };
  const N = H['block.new']; H['block.new'] = m => { N(m); if (m.page === S.pid && m.block) flash(m.block.id, m.block.by); later(); };

  // ---------------------------------------------------------------- select → summarize
  let bar = null, card = null;
  const hideBar = () => { bar && bar.remove(); bar = null; };
  const hideCard = () => { card && card.remove(); card = null; };
  const words = s => (s.trim().match(/\S+/g) || []).length;
  function selectionInfo() {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return null;
    const text = sel.toString().trim(); if (text.length < 25) return null;
    const r = sel.getRangeAt(0), host = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
    if (!host || !host.closest('#doc,#chat,.pres')) return null;
    const endNode = r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement;
    const blk = endNode && endNode.closest('.blk');
    return { text, rect: r.getBoundingClientRect(), after: blk ? blk.dataset.id : null };
  }
  function place(el, rect, below) {
    const W = el.offsetWidth, Hh = el.offsetHeight, m = 10;
    let x = Math.min(innerWidth - W - m, Math.max(m, rect.left + rect.width / 2 - W / 2));
    let y = below ? rect.bottom + 10 : rect.top - Hh - 10;
    if (y < m) y = rect.bottom + 10; if (y + Hh > innerHeight - m) y = Math.max(m, innerHeight - Hh - m);
    el.style.left = x + 'px'; el.style.top = y + 'px';
  }
  function showBar(info) {
    hideBar(); bar = document.createElement('div'); bar.className = 'seltb'; bar.setAttribute('role', 'toolbar');
    bar.innerHTML = `<button data-a="sum" title="Summarize the selection (Alt+S)">✦ Summarize</button><button data-a="copy" title="Copy the selection">Copy</button><span>${words(info.text)} words</span>`;
    bar.onmousedown = e => e.preventDefault(); // keep the selection
    bar.onclick = e => { const a = e.target.closest('button')?.dataset.a; if (a === 'sum') summarize(info); if (a === 'copy') copy(info.text, 'Selection copied'); };
    document.body.append(bar); place(bar, info.rect, false);
  }
  function copy(t, msg) { (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast(msg), () => toast('Copy failed: select and press Ctrl+C', true)); }
  // Local fallback: first sentences, so the button always gives something even offline.
  function extract(t) { const s = t.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) || [t]; return s.slice(0, 3).join(' ').trim(); }
  const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r({ t: 'error', msg: 'timeout' }), ms))]);
  async function summarize(info) {
    hideBar(); hideCard();
    card = document.createElement('div'); card.className = 'sumcard'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Summary');
    card.innerHTML = `<header><b>✦ Summary</b><span class="sm">${words(info.text)} words selected</span><button class="x" title="Close (Esc)">✕</button></header><div class="sb"><div class="sk"></div><div class="sk"></div><div class="sk s"></div></div><footer class="hidden"><button data-a="copy" class="btn">Copy</button>${canEdit() && info.after ? '<button data-a="ins" class="btn">Insert below</button>' : ''}<span class="sumsrc"></span></footer>`;
    document.body.append(card); place(card, info.rect, true);
    card.querySelector('.x').onclick = hideCard;
    const mine = card;
    let r = await withTimeout(req({ t: 'ai.sum', text: info.text }), 25000), how = 'AI';
    if (r.t === 'error' || !r.text) { // older server without ai.sum: ask the book's AI instead
      const a = await withTimeout(req({ t: 'ask', q: 'Summarize the following text in 2-4 short sentences. Use only this text:\n\n' + info.text.slice(0, 6000) }), 30000);
      if (a.t !== 'error' && a.text) { r = { text: a.text.replace(/\s*\[\d+\]/g, '') }; } else { r = { text: extract(info.text) }; how = 'quick extract (AI unavailable)'; }
    } else if (r.ai === false) how = 'quick extract (AI offline)';
    if (card !== mine) return;
    const out = String(r.text).trim();
    card.querySelector('.sb').innerHTML = md(out);
    const f = card.querySelector('footer'); f.classList.remove('hidden'); f.querySelector('.sumsrc').textContent = `${words(out)} words · ${how}`;
    f.onclick = e => { const a = e.target.closest('button')?.dataset.a;
      if (a === 'copy') copy(out, 'Summary copied');
      if (a === 'ins') { addBlock(info.after, 'callout', '**Summary.** ' + out.replace(/\n+/g, ' ')); toast('Summary added below'); hideCard(); } };
    place(card, info.rect, true);
  }
  const check = () => setTimeout(() => { const i = selectionInfo(); if (i) showBar(i); else hideBar(); }, 10);
  document.addEventListener('mouseup', e => { if (e.target.closest && e.target.closest('.seltb,.sumcard')) return; check(); });
  document.addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift') check(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (card || bar)) { hideCard(); hideBar(); }
    if (e.altKey && (e.key === 's' || e.key === 'S')) { const i = selectionInfo(); if (i) { e.preventDefault(); summarize(i); } }
  }, true);
  document.addEventListener('mousedown', e => { if (card && !card.contains(e.target)) hideCard(); if (bar && !bar.contains(e.target)) hideBar(); });
  document.addEventListener('scroll', () => hideBar(), true);
})();
