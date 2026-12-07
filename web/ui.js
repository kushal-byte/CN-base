/* BASE visual specs: a small deterministic renderer for HTML visuals.
 * The AI writes a JSON spec (which sections, what data); this file draws it. No AI-written code runs.
 *
 * {
 *   "ui": 1, "title": "…", "subtitle": "…", "theme": "light" | "dark", "accent": "#1f6f5c", "cols": 1-4,
 *   "show": { "title": true, "subtitle": true, "values": true, "legend": true, "grid": true },
 *   "blocks": [                                    // drawn in order on a grid of "cols" columns
 *     { "type": "stats",    "items": [{ "label": "Users", "value": "12.4k", "delta": "+8%" }] },
 *     { "type": "cards",    "items": [{ "title": "Pro", "value": "$19", "sub": "/month", "points": ["…"], "cta": "Choose", "highlight": true }] },
 *     { "type": "bar" | "line" | "pie", "title": "…", "labels": ["Jan", …], "series": [{ "name": "2025", "data": [1, 2] }] },
 *     { "type": "table",    "columns": ["Name", …], "rows": [["…", …]] },
 *     { "type": "progress", "items": [{ "label": "…", "value": 0-100 }] },
 *     { "type": "steps",    "items": [{ "title": "…", "text": "…" }] },               // process / timeline
 *     { "type": "list",     "style": "check|bullet|number", "items": ["…"] },
 *     { "type": "compare",  "items": [{ "title": "…", "points": ["…"] }, …] },
 *     { "type": "callout",  "tone": "info|good|warn|bad", "text": "…" },
 *     { "type": "heading" | "text", "text": "…" }
 *   ]
 *   // every block may also have "title", "span" (columns it covers) and "hidden": true
 * }
 */
(function () {
  const TYPES = ['stats', 'cards', 'bar', 'line', 'pie', 'table', 'progress', 'steps', 'list', 'compare', 'callout', 'heading', 'text'];
  const SERIES = ['#1f6f5c', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#ef4444'];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : 0; };
  const arr = v => Array.isArray(v) ? v : [];
  const hex = c => /^#[0-9a-f]{3,8}$/i.test(String(c || '')) ? c : null;

  function normalize(s) {
    if (!s || !Array.isArray(s.blocks) || !s.blocks.length) throw new Error('visual needs "blocks"');
    const show = Object.assign({ title: true, subtitle: true, values: true, legend: true, grid: true }, s.show || {});
    const cols = Math.min(4, Math.max(1, Math.round(+s.cols || 1)));
    const blocks = s.blocks.map((b, i) => {
      const t = String(b.type || '').toLowerCase();
      const type = TYPES.includes(t) ? t : t === 'chart' ? (b.kind || 'bar') : t === 'donut' ? 'pie' : t === 'timeline' ? 'steps' : t === 'kpi' || t === 'metrics' ? 'stats' : t === 'pricing' ? 'cards' : 'text';
      return Object.assign({}, b, { type, i, span: Math.min(cols, Math.max(1, Math.round(+b.span || (['table', 'heading', 'callout', 'text'].includes(type) ? cols : 1)))) });
    });
    return { title: String(s.title || ''), subtitle: String(s.subtitle || ''), dark: s.theme === 'dark', accent: hex(s.accent) || '#1f6f5c', cols, show, blocks };
  }

  function css(S) {
    const d = S.dark, fg = d ? '#e2e8f0' : '#1b1f2a', mut = d ? '#94a3b8' : '#64748b', bg = d ? '#0b1120' : '#f6f7fb', card = d ? '#131c31' : '#ffffff', line = d ? '#25314d' : '#e3e6ef', a = S.accent;
    return `.uv{--fg:${fg};--mut:${mut};--bg:${bg};--card:${card};--line:${line};--a:${a};background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,Segoe UI,Arial,sans-serif;padding:16px;border-radius:12px;box-sizing:border-box}
.uv *{box-sizing:border-box}.uv h1{font-size:20px;margin:0 0 2px}.uv .sub{color:var(--mut);margin:0 0 12px}
.uv .grid{display:grid;gap:12px;grid-template-columns:repeat(${S.cols},minmax(0,1fr))}
@media(max-width:560px){.uv .grid{grid-template-columns:1fr}.uv .grid>*{grid-column:auto!important}}
.uv .bk{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;min-width:0}
.uv .bt{font-weight:700;font-size:13px;margin:0 0 8px}.uv .mut{color:var(--mut)}
.uv .row{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(130px,1fr))}
.uv .st{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.uv .st b{display:block;font-size:22px;margin-top:2px;font-variant-numeric:tabular-nums}
.uv .up{color:#10b981;font-weight:600;font-size:12px}.uv .dn{color:#ef4444;font-weight:600;font-size:12px}
.uv .cd{border:1px solid var(--line);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:6px}.uv .cd.hl{border:2px solid var(--a);box-shadow:0 6px 22px color-mix(in srgb,var(--a) 22%,transparent)}
.uv .cd .v{font-size:26px;font-weight:800}.uv .cd .v small{font-size:13px;font-weight:500;color:var(--mut)}.uv .cd ul{margin:4px 0;padding:0;list-style:none}.uv .cd li{padding:2px 0}.uv .cd li:before{content:"✓ ";color:var(--a);font-weight:700}
.uv .btn{margin-top:auto;border:0;border-radius:8px;padding:8px;background:var(--a);color:#fff;font-weight:600;text-align:center}.uv .cd:not(.hl) .btn{background:transparent;color:var(--a);border:1px solid var(--a)}
.uv .tag{align-self:flex-start;font-size:11px;font-weight:700;background:var(--a);color:#fff;border-radius:99px;padding:1px 8px}
.uv table{width:100%;border-collapse:collapse;font-size:13px}.uv th{text-align:left;color:var(--mut);font-weight:600;border-bottom:1px solid var(--line);padding:6px 8px}.uv td{border-bottom:1px solid var(--line);padding:6px 8px}.uv tr:last-child td{border-bottom:0}
.uv .pg{margin:6px 0}.uv .pg .l{display:flex;justify-content:space-between;font-size:13px}.uv .pg .tr{height:8px;border-radius:99px;background:var(--line);overflow:hidden;margin-top:3px}.uv .pg .f{height:100%;border-radius:99px;background:var(--a);transition:width .9s ease}
.uv .sp{display:flex;gap:10px;position:relative;padding-bottom:10px}.uv .sp .n{flex:none;width:24px;height:24px;border-radius:50%;background:var(--a);color:#fff;font-weight:700;font-size:12px;display:grid;place-items:center}.uv .sp:not(:last-child):after{content:"";position:absolute;left:11px;top:26px;bottom:0;width:2px;background:var(--line)}
.uv .ls{margin:0;padding-left:20px}.uv .ls.check{list-style:none;padding:0}.uv .ls.check li:before{content:"✓ ";color:#10b981;font-weight:700}.uv .ls li{padding:2px 0}
.uv .cmp{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}.uv .cmp>div{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.uv .cmp ul{margin:4px 0 0;padding-left:18px}
.uv .co{border-radius:10px;padding:10px 14px;border-left:4px solid}.uv .co.info{background:color-mix(in srgb,#0ea5e9 12%,transparent);border-color:#0ea5e9}.uv .co.good{background:color-mix(in srgb,#10b981 12%,transparent);border-color:#10b981}.uv .co.warn{background:color-mix(in srgb,#f59e0b 14%,transparent);border-color:#f59e0b}.uv .co.bad{background:color-mix(in srgb,#ef4444 12%,transparent);border-color:#ef4444}
.uv .hd2{font-size:16px;font-weight:700;margin:4px 0 0}.uv .lg{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;color:var(--mut);margin-top:4px}.uv .lg i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}
.uv svg text{fill:var(--mut);font:11px system-ui,Arial,sans-serif}.uv svg .vl{fill:var(--fg);font-weight:600}.uv svg .gl{stroke:var(--line)}
.uv .tip{position:absolute;pointer-events:none;background:#111827;color:#fff;font-size:12px;padding:4px 8px;border-radius:6px;white-space:nowrap;transform:translate(-50%,-120%);opacity:0;transition:opacity .12s}`;
  }

  // ---------- charts (inline SVG, static so exports can snapshot them) ----------
  function series(b) {
    let ss = arr(b.series).map((s, i) => ({ name: String(s.name ?? ''), color: hex(s.color) || SERIES[i % SERIES.length], data: arr(s.data).map(num) }));
    if (!ss.length && arr(b.data).length) ss = [{ name: '', color: SERIES[0], data: arr(b.data).map(num) }];
    if (!ss.length && arr(b.items).length) { ss = [{ name: '', color: SERIES[0], data: b.items.map(x => num(x.value)) }]; b.labels = b.labels || b.items.map(x => x.label); }
    return ss;
  }
  function legend(ss, S) { return S.show.legend && ss.length > 1 ? `<div class="lg">${ss.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : ''; }
  const fmt = v => Math.abs(v) >= 1e6 ? +(v / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 1e4 ? +(v / 1e3).toFixed(1) + 'k' : String(+v.toFixed(2));
  function axes(W, H, P, max, S) {
    let g = ''; if (!S.show.grid) return g;
    for (let i = 0; i <= 4; i++) { const y = H - P.b - (H - P.t - P.b) * i / 4; g += `<line class="gl" x1="${P.l}" x2="${W - P.r}" y1="${y}" y2="${y}"/><text x="${P.l - 6}" y="${y + 4}" text-anchor="end">${fmt(max * i / 4)}</text>`; }
    return g;
  }
  function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); return [1, 2, 2.5, 5, 10].map(m => m * p).find(m => m >= v) || v; }
  function barChart(b, S) {
    const ss = series(b), labels = arr(b.labels).map(String), n = Math.max(labels.length, ...ss.map(s => s.data.length));
    const W = 460, H = 220, P = { l: S.show.grid ? 38 : 8, r: 8, t: 14, b: 26 }, max = niceMax(Math.max(0, ...ss.flatMap(s => s.data)));
    const cw = (W - P.l - P.r) / Math.max(1, n), bw = Math.min(42, cw * .75 / ss.length);
    let g = axes(W, H, P, max, S);
    for (let i = 0; i < n; i++) {
      const x0 = P.l + cw * i + (cw - bw * ss.length) / 2;
      ss.forEach((s, k) => { const v = s.data[i] ?? 0, h = (H - P.t - P.b) * Math.max(0, v) / max, x = x0 + k * bw, y = H - P.b - h;
        g += `<rect data-tip="${esc((labels[i] ?? '') + (s.name ? ' · ' + s.name : '') + ': ' + fmt(v))}" x="${x + 1}" y="${y}" width="${Math.max(1, bw - 2)}" height="${h}" rx="3" fill="${s.color}" style="transform-origin:${x}px ${H - P.b}px"/>`;
        if (S.show.values && ss.length * n <= 16) g += `<text class="vl" x="${x + bw / 2}" y="${y - 4}" text-anchor="middle">${fmt(v)}</text>`; });
      g += `<text x="${P.l + cw * i + cw / 2}" y="${H - 8}" text-anchor="middle">${esc(labels[i] ?? '')}</text>`;
    }
    return `<svg class="ch bar" viewBox="0 0 ${W} ${H}" width="100%">${g}</svg>` + legend(ss, S);
  }
  function lineChart(b, S) {
    const ss = series(b), labels = arr(b.labels).map(String), n = Math.max(2, labels.length, ...ss.map(s => s.data.length));
    const W = 460, H = 220, P = { l: S.show.grid ? 38 : 10, r: 12, t: 14, b: 26 }, max = niceMax(Math.max(0, ...ss.flatMap(s => s.data)));
    const X = i => P.l + (W - P.l - P.r) * i / (n - 1), Y = v => H - P.b - (H - P.t - P.b) * Math.max(0, v) / max;
    let g = axes(W, H, P, max, S);
    labels.forEach((l, i) => { g += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`; });
    ss.forEach(s => {
      const pts = s.data.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
      if (ss.length === 1) g += `<polygon points="${X(0)},${H - P.b} ${pts} ${X(s.data.length - 1)},${H - P.b}" fill="${s.color}" opacity=".12"/>`;
      g += `<polyline class="ln" points="${pts}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
      s.data.forEach((v, i) => { g += `<circle data-tip="${esc((labels[i] ?? '') + (s.name ? ' · ' + s.name : '') + ': ' + fmt(v))}" cx="${X(i)}" cy="${Y(v)}" r="3.5" fill="${s.color}"/>`;
        if (S.show.values && ss.length === 1 && s.data.length <= 12) g += `<text class="vl" x="${X(i)}" y="${Y(v) - 8}" text-anchor="middle">${fmt(v)}</text>`; });
    });
    return `<svg class="ch line" viewBox="0 0 ${W} ${H}" width="100%">${g}</svg>` + legend(ss, S);
  }
  function pieChart(b, S) {
    const ss = series(b), labels = arr(b.labels).map(String), data = (ss[0]?.data || []).map(v => Math.max(0, v)), tot = data.reduce((a, c) => a + c, 0) || 1;
    let a0 = -Math.PI / 2, g = ''; const R = 80, r = b.donut === false ? 0 : 46, C = 100;
    data.forEach((v, i) => { const a1 = a0 + 2 * Math.PI * v / tot, big = a1 - a0 > Math.PI ? 1 : 0, col = SERIES[i % SERIES.length];
      const p = (ang, rad) => `${(C + rad * Math.cos(ang)).toFixed(2)},${(C + rad * Math.sin(ang)).toFixed(2)}`;
      const d = v >= tot ? `M${C - R},${C}a${R},${R} 0 1,0 ${2 * R},0a${R},${R} 0 1,0 ${-2 * R},0` + (r ? `M${C - r},${C}a${r},${r} 0 1,1 ${2 * r},0a${r},${r} 0 1,1 ${-2 * r},0` : '')
        : `M${p(a0, R)}A${R},${R} 0 ${big},1 ${p(a1, R)}` + (r ? `L${p(a1, r)}A${r},${r} 0 ${big},0 ${p(a0, r)}Z` : `L${C},${C}Z`);
      g += `<path data-tip="${esc((labels[i] ?? '') + ': ' + fmt(v) + ' (' + Math.round(v / tot * 100) + '%)')}" d="${d}" fill="${col}" fill-rule="evenodd" stroke="var(--card)" stroke-width="2"/>`; a0 = a1; });
    const lg = `<div class="lg" style="flex-direction:column">${data.map((v, i) => `<span><i style="background:${SERIES[i % SERIES.length]}"></i>${esc(labels[i] ?? '')}${S.show.values ? ` <b style="color:var(--fg)">${Math.round(v / tot * 100)}%</b>` : ''}</span>`).join('')}</div>`;
    return `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap"><svg class="ch pie" viewBox="0 0 200 200" width="170" style="flex:none">${g}</svg>${S.show.legend ? lg : ''}</div>`;
  }

  // ---------- blocks ----------
  function block(b, S) {
    const title = b.title && !['heading', 'text', 'callout'].includes(b.type) ? `<div class="bt">${esc(b.title)}</div>` : '';
    let body = '';
    switch (b.type) {
      case 'stats': body = `<div class="row">${arr(b.items).map(x => { const d = String(x.delta ?? ''); const up = !/^-|down|↓/.test(d) && x.trend !== 'down';
        return `<div class="st"><span class="mut">${esc(x.label)}</span><b data-count="${esc(x.value)}">${esc(x.value)}</b>${d ? `<span class="${up ? 'up' : 'dn'}">${up ? '▲' : '▼'} ${esc(d.replace(/^[+\-]/, ''))}</span>` : ''}${x.note ? ` <span class="mut" style="font-size:12px">${esc(x.note)}</span>` : ''}</div>`; }).join('')}</div>`; break;
      case 'cards': body = `<div class="row" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">${arr(b.items).map(x => `<div class="cd${x.highlight ? ' hl' : ''}">${x.badge ? `<span class="tag">${esc(x.badge)}</span>` : ''}<b>${esc(x.title)}</b>${x.value != null ? `<div class="v">${esc(x.value)}${x.sub ? ` <small>${esc(x.sub)}</small>` : ''}</div>` : ''}${x.text ? `<div class="mut">${esc(x.text)}</div>` : ''}${arr(x.points).length ? `<ul>${x.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}${x.cta ? `<div class="btn">${esc(x.cta)}</div>` : ''}</div>`).join('')}</div>`; break;
      case 'bar': body = barChart(b, S); break;
      case 'line': body = lineChart(b, S); break;
      case 'pie': body = pieChart(b, S); break;
      case 'table': body = `<div style="overflow-x:auto"><table><thead><tr>${arr(b.columns).map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${arr(b.rows).map(r => `<tr>${arr(r).map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; break;
      case 'progress': body = arr(b.items).map(x => { const v = Math.min(100, Math.max(0, num(x.value))); return `<div class="pg"><div class="l"><span>${esc(x.label)}</span>${S.show.values ? `<b>${Math.round(v)}%</b>` : ''}</div><div class="tr"><div class="f" data-w="${v}" style="width:${v}%${x.color && hex(x.color) ? ';background:' + x.color : ''}"></div></div></div>`; }).join(''); break;
      case 'steps': body = arr(b.items).map((x, i) => { x = typeof x === 'string' ? { title: x } : x; return `<div class="sp"><span class="n">${i + 1}</span><div><b>${esc(x.title)}</b>${x.text ? `<div class="mut">${esc(x.text)}</div>` : ''}</div></div>`; }).join(''); break;
      case 'list': { const tag = b.style === 'number' ? 'ol' : 'ul'; body = `<${tag} class="ls ${b.style === 'check' ? 'check' : ''}">${arr(b.items).map(x => `<li>${esc(typeof x === 'string' ? x : x.text ?? x.title)}</li>`).join('')}</${tag}>`; break; }
      case 'compare': body = `<div class="cmp">${arr(b.items).map(x => `<div><b>${esc(x.title)}</b><ul>${arr(x.points).map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>`).join('')}</div>`; break;
      case 'callout': return `<div class="co ${['info', 'good', 'warn', 'bad'].includes(b.tone) ? b.tone : 'info'}" style="grid-column:span ${b.span}">${b.title ? `<b>${esc(b.title)}</b> ` : ''}${esc(b.text)}</div>`;
      case 'heading': return `<div class="hd2" style="grid-column:span ${b.span}">${esc(b.text ?? b.title)}</div>`;
      default: return `<div style="grid-column:span ${b.span}">${b.title ? `<b>${esc(b.title)}</b><br>` : ''}${esc(b.text ?? '')}</div>`;
    }
    return `<div class="bk" style="grid-column:span ${b.span}">${title}${body}</div>`;
  }

  /** Static HTML (style + markup, no script): used by the live view and by PDF/PPTX export. */
  function html(raw) {
    const S = normalize(raw);
    const head = (S.show.title && S.title ? `<h1>${esc(S.title)}</h1>` : '') + (S.show.subtitle && S.subtitle ? `<p class="sub">${esc(S.subtitle)}</p>` : S.show.title && S.title ? '<div style="height:10px"></div>' : '');
    return `<style>${css(S)}</style><div class="uv">${head}<div class="grid">${S.blocks.filter(b => !b.hidden).map(b => block(b, S)).join('')}</div></div>`;
  }

  /** Live view: static HTML plus count-up numbers, growing bars and hover tooltips. */
  function run(raw, root) {
    root.innerHTML = html(raw);
    const uv = root.querySelector('.uv'); uv.style.position = 'relative';
    const tip = document.createElement('div'); tip.className = 'tip'; uv.appendChild(tip);
    uv.addEventListener('mousemove', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (!t) { tip.style.opacity = 0; return; }
      const r = uv.getBoundingClientRect(); tip.textContent = t.getAttribute('data-tip'); tip.style.left = (e.clientX - r.left) + 'px'; tip.style.top = (e.clientY - r.top) + 'px'; tip.style.opacity = 1; });
    uv.addEventListener('mouseleave', () => tip.style.opacity = 0);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    uv.querySelectorAll('[data-count]').forEach(elm => { const txt = elm.getAttribute('data-count'), m = /-?[\d,]*\.?\d+/.exec(txt); if (!m) return;
      const target = parseFloat(m[0].replace(/,/g, '')), dec = (m[0].split('.')[1] || '').length, comma = m[0].includes(','), t0 = performance.now();
      const step = now => { const k = Math.min(1, (now - t0) / 900), v = target * (1 - Math.pow(1 - k, 3));
        let s = v.toFixed(dec); if (comma) s = Number(s).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
        elm.textContent = txt.slice(0, m.index) + s + txt.slice(m.index + m[0].length); if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step); });
    uv.querySelectorAll('.ch.bar rect').forEach((r, i) => r.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 700, delay: i * 25, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
    uv.querySelectorAll('.ch.line .ln').forEach(l => { const L = l.getTotalLength ? l.getTotalLength() : 600; l.style.strokeDasharray = L; l.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: 1000, easing: 'ease-out' }); });
    uv.querySelectorAll('.ch.pie path').forEach((p, i) => p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: i * 90, fill: 'backwards' }));
    uv.querySelectorAll('.pg .f').forEach(f => f.animate([{ width: '0%' }, { width: f.getAttribute('data-w') + '%' }], { duration: 900, easing: 'ease-out' }));
  }

  window.UiSpec = { run, html, normalize, TYPES };
})();
