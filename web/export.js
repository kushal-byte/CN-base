// BASE export: PDF (print-ready doc via the browser's "Save as PDF") and PowerPoint (.pptx built in the browser, no libraries).
// Uses globals from app.js: curPage, isDeck, slidesOf, sBlock, renderDiagram, esc, toast, download.

const fname = (p, ext) => (p.title || 'page').replace(/[^\w\-]+/g, '_') + '.' + ext;
const plainText = s => String(s || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
const fileInfo = b => { try { return JSON.parse(b.content || '{}'); } catch { return {}; } };

/** Splits a page into slides: decks by their dividers, docs at each H1/H2/divider (same rule as Present). */
function exportSlides(p) {
  if (isDeck(p)) return slidesOf(p).map(s => s.blocks).filter(b => b.length);
  const out = []; let cur = [];
  p.blocks.forEach(b => {
    if (b.type === 'h1' || b.type === 'h2' || b.type === 'divider') { if (cur.length) out.push(cur); cur = b.type === 'divider' ? [] : [b]; }
    else cur.push(b);
  });
  if (cur.length) out.push(cur);
  return out;
}

// ---------------------------------------------------------------- visual snapshots
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Renders a visual/animation block offscreen, still sandboxed, and returns a PNG of what it shows.
 *  The frame serializes its own DOM (SNAP responder in app.js); we paint that through SVG foreignObject. */
async function snapVisual(c, width = 960) {
  const k = 'x' + Math.random().toString(36).slice(2, 9);
  const box = document.createElement('div'); box.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;pointer-events:none`;
  const fr = document.createElement('iframe'); fr.setAttribute('sandbox', 'allow-scripts');
  fr.style.cssText = `width:${width}px;height:200px;border:0;background:#fff`;
  frames[k] = fr; fr.srcdoc = frameDoc(c, k); box.append(fr); document.body.append(box);
  try {
    await new Promise(r => { fr.onload = r; setTimeout(r, 5000); });
    await sleep(typeof isScene === 'function' && isScene(c) ? 2600 : 1000); // let charts draw / the animation get going
    const res = await new Promise(r => {
      const id = 's' + k, on = e => { if (e.source === fr.contentWindow && e.data && e.data.snapR === id) { removeEventListener('message', on); r(e.data); } };
      addEventListener('message', on); fr.contentWindow.postMessage({ snap: id }, '*');
      setTimeout(() => { removeEventListener('message', on); r(null); }, 3000);
    });
    if (!res || !res.html) return null;
    const w = Math.max(1, Math.min(res.w, 2000)), h = Math.max(1, Math.min(res.h, 2400));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${res.html}</foreignObject></svg>`;
    const im = await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    const sc = 2, cv = document.createElement('canvas'); cv.width = w * sc; cv.height = h * sc;
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.scale(sc, sc); g.drawImage(im, 0, 0, w, h);
    return { url: cv.toDataURL('image/png'), w, h };
  } catch (e) { console.warn('BASE: visual snapshot failed', e); return null; }
  finally { delete frames[k]; box.remove(); }
}
/** Snapshots every visual on the page once (shared by PDF and PowerPoint). */
async function snapAll(blocks, progress) {
  const out = {}, vis = blocks.filter(b => (b.type === 'html' || b.type === 'anim') && (b.content || '').trim());
  for (let n = 0; n < vis.length; n++) { progress && progress(n + 1, vis.length); out[vis[n].id] = await snapVisual(vis[n].content); }
  return out;
}

// ---------------------------------------------------------------- PDF
/** Opens a print-ready copy of the page in a new tab (visuals as images) and starts "Save as PDF". */
async function exportPdf(p) {
  p = p || curPage(); if (!p) return;
  // open the tab now, while we still have the click (popup blockers allow it), then fill it in
  let w = null; try { w = window.open('', '_blank'); } catch { w = null; }
  if (w) { w.document.write('<!doctype html><title>Preparing PDF…</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh;color:#555">Preparing your PDF…</body>'); w.document.close(); }
  try {
    const deck = isDeck(p);
    const snaps = await snapAll(p.blocks, (n, t) => toast(`Preparing PDF: visual ${n} of ${t}…`));
    const css = await (await fetch('app.css')).text();
    const blockHtml = b => {
      if (b.type === 'file') return fileHtml(b);
      if ((b.type === 'html' || b.type === 'anim') && snaps[b.id]) return `<figure class="ph vis"><img src="${snaps[b.id].url}" alt="${b.type === 'anim' ? 'Animation' : 'Visual'} (snapshot)"></figure>`;
      return sBlock(b);
    };
    const body = deck
      ? exportSlides(p).map((bl, n) => `<section class="pslide"><div class="pin">${bl.map(blockHtml).join('')}</div><span class="pnum">${n + 1}</span></section>`).join('')
      : `<main class="doc pdoc"><h1 class="ptt">${esc(p.icon || '')} ${esc(p.title)}</h1>${p.blocks.map(blockHtml).join('')}</main>`;
    const html = `<!doctype html><html data-theme="light"><head><meta charset=utf-8><title>${esc(p.title || 'BASE')}</title>
    <link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700,900&display=swap"><base href="${location.origin}/"><style>${css}
    html,body{background:#fff!important;color:#1b1f2a;height:auto;overflow:visible}
    .bar0{position:sticky;top:0;z-index:5;display:flex;gap:12px;align-items:center;padding:10px 18px;background:#1c1b18;color:#fff;font:500 14px var(--sans)}
    .bar0 button{font:600 14px var(--sans);background:#1f6f5c;color:#fff;border:0;border-radius:8px;padding:8px 16px;cursor:pointer}
    .bar0 span{opacity:.75}
    .pdoc{max-width:760px;padding:28px 8px;margin:0 auto;animation:none}
    .ptt{font:700 34px/1.1 var(--sans);letter-spacing:-.025em;margin:0 0 18px}
    .vis{margin:.8em 0}.vis img{width:100%;border-radius:10px;border:1px solid #e6e2d8}
    .pslide{width:297mm;height:210mm;box-sizing:border-box;padding:16mm 20mm 14mm;break-after:page;page-break-after:always;position:relative;overflow:hidden;margin:0 auto 12px;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.12)}
    .pslide .pin{transform-origin:top left;font-size:19px}
    .pslide h1{font:700 40px/1.08 var(--sans);letter-spacing:-.025em;margin:0 0 .35em}.pslide h2{font:700 32px/1.1 var(--sans);letter-spacing:-.02em;margin:0 0 .5em}
    .pslide svg.dg{display:block;width:100%;max-width:100%!important;height:auto;max-height:120mm;margin:6px auto}
    .pslide .vis img{max-height:125mm;width:auto;max-width:100%;display:block;margin:0 auto}
    .pnum{position:absolute;right:14mm;bottom:9mm;font:500 11px var(--sans);color:#999}
    .ph{break-inside:avoid}
    @page{size:${deck ? 'A4 landscape' : 'A4'};margin:${deck ? '0' : '16mm 0'}}
    @media print{.bar0{display:none}.pslide{margin:0;box-shadow:none}body{background:#fff}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head>
    <body><div class="bar0"><button onclick="print()">Save as PDF</button><span>In the print dialog choose “Save as PDF” as the destination.</span></div>${body}
    <script>
    // shrink any slide whose content is taller than the page
    function fitSlides(){document.querySelectorAll('.pslide').forEach(function(s){var i=s.querySelector('.pin');i.style.zoom=1;var cs=getComputedStyle(s),av=s.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom),h=i.scrollHeight;if(h>av)i.style.zoom=Math.max(.4,av/h);});}
    window.addEventListener('load',function(){fitSlides();setTimeout(function(){fitSlides();print();},500);});
    <\/script></body></html>`;
    if (w && !w.closed) { w.document.open(); w.document.write(html); w.document.close(); w.focus(); toast('PDF ready in the new tab: choose “Save as PDF”'); return; }
    // popup blocked: print from a hidden frame instead
    toast('Preparing PDF… choose “Save as PDF” in the print dialog');
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:900px;border:0';
    document.body.append(fr); fr.srcdoc = html.replace(/print\(\);\},500\)/, '},500)');
    await new Promise(r => fr.onload = r); await sleep(900);
    fr.contentWindow.focus(); fr.contentWindow.print();
    setTimeout(() => fr.remove(), 60000);
  } catch (e) { console.error(e); if (w && !w.closed) w.close(); toast('PDF export failed: ' + e.message, true); }
}
function fileHtml(b) {
  const f = fileInfo(b); if (!f.url) return '';
  if ((f.type || '').startsWith('image/')) return `<p class="ph"><img src="${esc(f.url)}" alt="${esc(f.name)}"></p>`;
  return `<p class="ph">📎 <a href="${esc(location.origin + f.url)}">${esc(f.name || 'file')}</a></p>`;
}

// ---------------------------------------------------------------- PPTX
const EMU = 914400, SW = 12192000, SH = 6858000; // 13.333 x 7.5 in (16:9)
const xe = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error('image failed')); i.src = src; }); }
async function toPng(src, maxW = 1600) {
  const im = await loadImg(src);
  const w0 = im.naturalWidth || im.width || 800, h0 = im.naturalHeight || im.height || 450, s = Math.min(1, maxW / w0);
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
  const bin = atob(c.toDataURL('image/png').split(',')[1]); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return { data: u, w: c.width, h: c.height };
}
const svgUrl = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
function diagramSvg(src) {
  let svg = renderDiagram(src); if (!svg.includes('<svg')) return null;
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg); const W = vb ? +vb[1] : 600, H = vb ? +vb[2] : 300;
  const style = `<style>svg{--fg:#1b1f2a;--mut:#64748b;--bg:#ffffff;color:#64748b}.dn .sh{fill:hsl(var(--h) 85% 94%);stroke:hsl(var(--h) 55% 52%);stroke-width:1.5}.dn text{fill:#1b1f2a;font:600 13px Arial,sans-serif;text-anchor:middle}.de{fill:none;stroke:#64748b;stroke-width:1.6}.dl rect{fill:#fff}.dl text{font:12px Arial,sans-serif;fill:#64748b;text-anchor:middle}</style>`;
  return svg.replace(/<svg [^>]*>/, m => m.replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="${W * 2}" height="${H * 2}" `).replace(/style="[^"]*"/, '') + style);
}
/** Static HTML/CSS visuals (no <script>) can be snapshotted through SVG foreignObject; scripted ones cannot. */
function htmlSvg(html) {
  if (/<script/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml" style="width:960px;font:15px Arial,sans-serif;color:#1b1f2a;background:#fff">${html.replace(/<!doctype[^>]*>/i, '')}</div>`, 'text/html');
  const xhtml = new XMLSerializer().serializeToString(doc.body.firstChild);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="400"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
}

/** One slide's blocks → {title, items:[{t,bullet,mono,bold}], pics:[png]} */
async function slideModel(blocks, notes) {
  const m = { title: '', items: [], pics: [] };
  for (const b of blocks) {
    const c = b.content || '';
    try {
      switch (b.type) {
        case 'h1': case 'h2': if (!m.title) m.title = plainText(c); else m.items.push({ t: plainText(c), bold: true }); break;
        case 'p': case 'quote': case 'callout': if (c.trim()) c.split('\n').filter(x => x.trim()).forEach(x => m.items.push({ t: plainText(x) })); break;
        case 'list': c.split('\n').filter(x => x.trim()).forEach(x => m.items.push({ t: plainText(x), bullet: true })); break;
        case 'todo': c.split('\n').filter(x => x.trim()).forEach(x => { const d = /^\[[xX]\]/.test(x); m.items.push({ t: (d ? '[x] ' : '[ ] ') + plainText(x.replace(/^\[[ xX]\]\s?/, '')) }); }); break;
        case 'code': if (c.trim()) m.items.push({ t: c.split('\n').slice(0, 14).join('\n'), mono: true }); break;
        case 'image': if (c) m.pics.push(await toPng(c)); break;
        case 'file': { const f = fileInfo(b); if (f.url && (f.type || '').startsWith('image/')) m.pics.push(await toPng(f.url)); else if (f.url) m.items.push({ t: 'File: ' + (f.name || 'file') + ' - ' + location.origin + f.url }); break; }
        case 'diagram': { const s = diagramSvg(c); if (s) m.pics.push(await toPng(svgUrl(s))); break; }
        case 'html': case 'anim': {
          let pic = null; const v = notes.snaps && notes.snaps[b.id];
          if (v) { try { pic = await toPng(v.url, 1800); } catch { pic = null; } }
          if (pic) m.pics.push(pic); else { m.items.push({ t: (b.type === 'anim' ? 'Animation' : 'Visual') + ': open this page in BASE to see it live' }); notes.n++; }
          break; }
        case 'embed': if (c) m.items.push({ t: 'Link: ' + c }); break;
        case 'gh': { let g = {}; try { g = JSON.parse(c); } catch {} m.items.push({ t: g.title || 'GitHub reference', bold: true }); if (g.text) m.items.push({ t: String(g.text).split('\n').slice(0, 12).join('\n'), mono: true }); break; }
      }
    } catch { m.items.push({ t: '(could not include a ' + b.type + ' block)' }); }
  }
  return m;
}

function spText(id, x, y, w, h, paras, anchor = 't') {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}
function para(t, { sz = 2000, bold = false, bullet = false, mono = false, color = '1B1F2A' } = {}) {
  const ppr = bullet ? '<a:pPr marL="342900" indent="-342900"><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/></a:pPr>' : '<a:pPr><a:buNone/></a:pPr>';
  const font = mono ? 'Consolas' : 'Calibri';
  return String(t).split('\n').map((line, i) => `<a:p>${i === 0 ? ppr : '<a:pPr><a:buNone/></a:pPr>'}<a:r><a:rPr lang="en-US" sz="${sz}"${bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${font}"/><a:cs typeface="${font}"/></a:rPr><a:t>${xe(line) || ' '}</a:t></a:r></a:p>`).join('');
}
function spRect(id, x, y, w, h, color) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Bar ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
}
function spPic(id, rid, x, y, w, h) {
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const TREE0 = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

/** Lays out one slide; returns {xml, rels, media:[{name,data}]} */
function slideXml(m, n, mediaStart, isTitle) {
  let id = 2, shapes = spRect(id++, 0, 0, SW, 91440, '4F46E5'); const rels = [], media = [];
  const M = 0.6 * EMU, top = isTitle ? 2.3 * EMU : 0.45 * EMU;
  if (m.title) shapes += spText(id++, M, top, SW - 2 * M, (isTitle ? 1.6 : 1.0) * EMU, para(m.title, { sz: isTitle ? 4400 : 3200, bold: true }), isTitle ? 'ctr' : 'b');
  const y0 = isTitle ? top + 1.7 * EMU : top + 1.15 * EMU, hAvail = SH - y0 - 0.45 * EMU;
  const lines = m.items.reduce((a, it) => a + Math.max(1, Math.ceil(it.t.length / (m.pics.length ? 45 : 90))) + (it.t.match(/\n/g) || []).length, 0);
  const sz = Math.max(1100, Math.min(isTitle ? 2400 : 2200, Math.round(2600 - lines * 70)));
  const textW = m.pics.length && m.items.length ? (SW - 2 * M) * 0.48 : SW - 2 * M;
  if (m.items.length) shapes += spText(id++, M, y0, textW, hAvail, m.items.map(it => para(it.t, { sz: it.mono ? Math.min(sz, 1400) : sz, bold: it.bold, bullet: it.bullet, mono: it.mono, color: isTitle ? '64748B' : '1B1F2A' })).join(''));
  if (m.pics.length) {
    const pics = m.pics.slice(0, 3), gx = m.items.length ? M + textW + 0.3 * EMU : M, gw = (m.items.length ? SW - M - gx : SW - 2 * M), gap = 0.2 * EMU;
    const cellW = (gw - gap * (pics.length - 1)) / pics.length;
    pics.forEach((pc, i) => {
      const k = mediaStart + media.length + 1, rid = 'rId' + (rels.length + 2), name = `image${k}.png`;
      media.push({ name, data: pc.data }); rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${name}"/>`);
      const s = Math.min(cellW / pc.w, hAvail / pc.h), w = pc.w * s, h = pc.h * s;
      shapes += spPic(id++, rid, gx + i * (cellW + gap) + (cellW - w) / 2, y0 + (hAvail - h) / 2, w, h);
    });
  }
  shapes += spText(id++, SW - 1.4 * EMU, SH - 0.45 * EMU, 1.0 * EMU, 0.35 * EMU, `<a:p><a:pPr algn="r"><a:buNone/></a:pPr><a:r><a:rPr lang="en-US" sz="1000" dirty="0"><a:solidFill><a:srgbClr val="94A3B8"/></a:solidFill></a:rPr><a:t>${n}</a:t></a:r></a:p>`);
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS}><p:cSld><p:spTree>${TREE0}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  const relXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>${rels.join('')}</Relationships>`;
  return { xml, rels: relXml, media };
}

function themeXml() {
  const c = (n, v) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="BASE"><a:themeElements><a:clrScheme name="BASE">${c('dk1', '1B1F2A')}${c('lt1', 'FFFFFF')}${c('dk2', '1E293B')}${c('lt2', 'F1F5F9')}${c('accent1', '4F46E5')}${c('accent2', '0EA5E9')}${c('accent3', '10B981')}${c('accent4', 'F59E0B')}${c('accent5', 'EC4899')}${c('accent6', '8B5CF6')}${c('hlink', '2563EB')}${c('folHlink', '7C3AED')}</a:clrScheme><a:fontScheme name="BASE"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="BASE"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

async function exportPptx(p) {
  try { return await exportPptx0(p); } catch (e) { console.error(e); toast('PowerPoint export failed: ' + e.message, true); }
}
async function exportPptx0(p) {
  p = p || curPage(); if (!p) return;
  toast('Building PowerPoint…');
  const notes = { n: 0, snaps: await snapAll(p.blocks, (n, t) => toast(`Building PowerPoint: visual ${n} of ${t}…`)) }, models = [];
  if (!isDeck(p)) models.push({ title: p.title || 'Untitled', items: [{ t: new Date().toLocaleDateString() }], pics: [], isTitle: true });
  for (const bl of exportSlides(p)) models.push(await slideModel(bl, notes));
  if (!models.length) return toast('Nothing to export', true);
  const files = [], slides = [], allMedia = [];
  models.forEach((m, i) => { const s = slideXml(m, i + 1, allMedia.length, m.isTitle); slides.push(s); allMedia.push(...s.media); });
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const add = (name, text) => files.push({ name, data: typeof text === 'string' ? new TextEncoder().encode(text) : text });
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  add('[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
  add('_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${R}/extended-properties" Target="docProps/app.xml"/></Relationships>`);
  add('docProps/core.xml', `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xe(p.title || 'BASE')}</dc:title><dc:creator>BASE</dc:creator></cp:coreProperties>`);
  add('docProps/app.xml', `${head}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>BASE</Application><Slides>${slides.length}</Slides></Properties>`);
  add('ppt/presentation.xml', `${head}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${SW}" cy="${SH}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr lang="en-US"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>`);
  add('ppt/_rels/presentation.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="${R}/theme" Target="theme/theme1.xml"/>${slides.map((_, i) => `<Relationship Id="rId${i + 3}" Type="${R}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`);
  add('ppt/slideMasters/slideMaster1.xml', `${head}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE0}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2000"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`);
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${R}/theme" Target="../theme/theme1.xml"/></Relationships>`);
  add('ppt/slideLayouts/slideLayout1.xml', `${head}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${TREE0}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`);
  add('ppt/theme/theme1.xml', themeXml());
  slides.forEach((s, i) => { add(`ppt/slides/slide${i + 1}.xml`, s.xml); add(`ppt/slides/_rels/slide${i + 1}.xml.rels`, s.rels); });
  allMedia.forEach(m => add('ppt/media/' + m.name, m.data));
  const blob = new Blob([zipStore(files)], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname(p, 'pptx'); a.style.display = 'none'; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 8000);
  toast(`PowerPoint ready: ${slides.length} slides` + (notes.n ? ` (${notes.n} live visual${notes.n > 1 ? 's' : ''} noted as links)` : ''));
}

// ---------------------------------------------------------------- minimal ZIP (stored, no compression)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {
  const parts = [], central = []; let off = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), crc = crc32(f.data), n = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, n, 4], [22, n, 4], [26, name.length, 2], [28, 0, 2]].forEach(([o, v, s]) => s === 4 ? lh.setUint32(o, v, true) : lh.setUint16(o, v, true));
    parts.push(new Uint8Array(lh.buffer), name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, n, 4], [24, n, 4], [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, s]) => s === 4 ? ch.setUint32(o, v, true) : ch.setUint16(o, v, true));
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + n;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0), end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, cdSize, 4], [16, off, 4], [20, 0, 2]].forEach(([o, v, s]) => s === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true));
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)]);
}
