/* BASE flow scenes: a small, deterministic animation engine for systems and processes.
 * The AI writes a JSON scene (what exists, what moves, in which order, by which rule); this file animates it.
 *
 * Scene format (all fields optional except nodes + steps):
 * {
 *   "scene": 1, "title": "…", "theme": "dark" | "light", "every": 900, "speed": 1,
 *   "show": { "title", "controls", "groups", "links", "counters", "caption", "legend", "stats" }  // each true/false, default true
 *   "groups": [{ "id": "clients", "label": "Clients" }, …],             // column order, left → right
 *   "nodes":  [{ "id": "c1", "label": "Client 1", "group": "clients", "shape": "box|pill|db|user", "color": "#hex" }, …],
 *   "steps":  [                                                          // one journey = these steps in order
 *     { "from": "clients", "to": "lb", "label": "HTTP request" },        // from/to: node id, group id
 *     { "to": "servers", "pick": "round-robin", "label": "forward" },    // pick: round-robin | random | least | all
 *     { "to": "back", "label": "response", "wait": 600 },                // back = return to the node it came from
 *     { "to": "back", "label": "response", "fail": 0.1 },                // origin = first node; fail = error chance
 *     { "to": "db", "label": "cache miss", "p": 0.3, "otherwise": 6 }     // taken 30% of the time, else jump to step 6
 *   ]
 * }
 */
(function () {
  const PALETTE = ['#22d3ee', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#60a5fa', '#fb923c', '#4ade80'];
  const NODE_COLORS = ['#1f6f5c', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#ef4444'];
  const SVGNS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };
  const autoShape = l => /\b(db|database|sql|postgres|mysql|mongo|redis|cache|storage|disk|s3|bucket|store)\b/i.test(l) ? 'db'
    : /\b(user|client|browser|phone|mobile|customer|person|device|app)\b/i.test(l) ? 'user' : 'box';

  function normalize(s) {
    if (!s || !Array.isArray(s.nodes) || !s.nodes.length) throw new Error('scene needs "nodes"');
    if (!Array.isArray(s.steps) || !s.steps.length) throw new Error('scene needs "steps"');
    const nodes = s.nodes.map((n, i) => ({ id: String(n.id ?? 'n' + i), label: String(n.label ?? n.id ?? 'Node ' + (i + 1)), group: String(n.group ?? n.id ?? 'n' + i), shape: n.shape, color: n.color }));
    nodes.forEach(n => { if (!['box', 'pill', 'db', 'user'].includes(n.shape)) n.shape = autoShape(n.label + ' ' + n.group); });
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    const groupIds = [...new Set(nodes.map(n => n.group))];
    const gmeta = Object.fromEntries((s.groups || []).map(g => [String(g.id), g]));
    // column order: explicit groups, else order of appearance in steps, else node order
    const order = [];
    const pushG = g => { if (g && groupIds.includes(g) && !order.includes(g)) order.push(g); };
    (s.groups || []).forEach(g => pushG(String(g.id)));
    let cur = null;
    s.steps.forEach(st => { const f = st.from != null ? String(st.from) : cur; const t = st.to != null ? String(st.to) : null;
      [f, t].forEach(r => { if (r == null || r === 'back' || r === 'origin') return; pushG(byId[r] ? byId[r].group : r); });
      if (t && t !== 'back' && t !== 'origin') cur = t; });
    groupIds.forEach(pushG);
    const groups = order.map((g, i) => ({ id: g, label: gmeta[g]?.label ?? (nodes.filter(n => n.group === g).length > 1 ? g : ''), col: i, members: nodes.filter(n => n.group === g) }));
    groups.forEach((g, gi) => g.members.forEach(n => { if (!n.color) n.color = NODE_COLORS[gi % NODE_COLORS.length]; }));
    const steps = s.steps.map((st, i) => ({ from: st.from != null ? String(st.from) : null, to: String(st.to ?? 'back'), label: String(st.label ?? ''), pick: st.pick || 'round-robin',
      color: st.color || PALETTE[i % PALETTE.length], ms: Math.max(150, +st.ms || 900), wait: Math.max(0, +st.wait || 0), fail: Math.min(1, Math.max(0, +st.fail || 0)),
      p: st.p == null ? 1 : Math.min(1, Math.max(0, +st.p)), otherwise: st.otherwise == null ? null : Math.round(+st.otherwise) - 1 }));
    // check references
    const ok = r => r == null || r === 'back' || r === 'origin' || byId[r] || groupIds.includes(r);
    const bad = steps.flatMap(st => [st.from, st.to]).filter(r => !ok(r));
    if (bad.length) throw new Error('unknown node/group in steps: ' + [...new Set(bad)].join(', '));
    return { title: s.title || '', dark: s.theme !== 'light', every: Math.max(150, +s.every || 900), speed: Math.max(0.1, +s.speed || 1),
      show: Object.assign({ title: true, controls: true, groups: true, links: true, counters: s.counters !== false, caption: true, legend: true, stats: s.stats !== false }, s.show || {}), nodes, byId, groups, steps };
  }

  function run(raw, root) {
    const S = normalize(raw);
    const fg = S.dark ? '#e2e8f0' : '#1b1f2a', mut = S.dark ? '#94a3b8' : '#64748b', line = S.dark ? '#334155' : '#cbd5e1', bg = S.dark ? '#0b1120' : '#f8fafc';
    root.innerHTML = '';
    root.style.cssText = `background:${bg};color:${fg};font:13px system-ui,-apple-system,Segoe UI,sans-serif;border-radius:12px;padding:10px 12px 8px;box-sizing:border-box;position:relative;user-select:none`;
    const head = document.createElement('div'); head.style.cssText = 'display:flex;align-items:center;gap:8px;min-height:22px';
    head.innerHTML = `<b style="font-size:14px;flex:1">${esc(S.title)}</b>`;
    const btn = t => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = `border:1px solid ${line};background:transparent;color:${fg};border-radius:7px;padding:2px 8px;font:12px system-ui;cursor:pointer`; head.appendChild(b); return b; };
    const bPause = btn('❚❚'), bSpeed = btn('1×');
    if (!S.show.title) head.firstChild.textContent = '';
    if (!S.show.controls) { bPause.style.display = bSpeed.style.display = 'none'; }
    if (S.show.title || S.show.controls) root.appendChild(head);

    // ---------- layout ----------
    const W = 900, maxStack = Math.max(...S.groups.map(g => g.members.length)), H = Math.max(230, Math.min(560, maxStack * 64 + 90));
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', style: 'display:block;overflow:visible' }); root.appendChild(svg);
    const cols = S.groups.length, mx = 90;
    S.groups.forEach(g => {
      const x = cols === 1 ? W / 2 : mx + g.col * (W - 2 * mx) / (cols - 1);
      const k = g.members.length, gap = Math.min(70, (H - 70) / Math.max(1, k));
      g.members.forEach((n, i) => { n.x = x; n.y = H / 2 + 10 + (i - (k - 1) / 2) * gap; n.w = Math.min(130, Math.max(84, n.label.length * 7.4 + 24)); n.h = 38; });
      if (g.label && S.show.groups) el('text', { x, y: 16, 'text-anchor': 'middle', fill: mut, 'font-size': 11, 'font-weight': 700, 'letter-spacing': '.06em' }, svg).textContent = g.label.toUpperCase();
    });
    // static link sets (who can talk to whom), from the step sequence
    const members = r => S.byId[r] ? [S.byId[r]] : (S.groups.find(g => g.id === r)?.members || []);
    const links = new Map(); let prev = null; const stackStatic = [];
    S.steps.forEach((st, i) => {
      const from = st.from != null ? members(st.from) : (prev || (i === 0 ? S.groups[0].members : []));
      let to;
      if (st.to === 'back') to = stackStatic.pop() || [];
      else if (st.to === 'origin') to = stackStatic[0] || [];
      else { to = members(st.to); stackStatic.push(from); }
      from.forEach(a => to.forEach(b => { if (a !== b) { const k = [a.id, b.id].sort().join('|'); if (!links.has(k)) links.set(k, [a, b]); } }));
      prev = to;
    });
    const gLinks = el('g', S.show.links ? {} : { display: 'none' }, svg);
    links.forEach(([a, b]) => el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: line, 'stroke-width': 1.3 }, gLinks));
    const gPk = el('g', {}, svg), gNodes = el('g', {}, svg);
    S.nodes.forEach(n => {
      if (n.x == null) return;
      const g = el('g', { transform: `translate(${n.x},${n.y})` }, gNodes);
      n.ring = el('rect', { x: -n.w / 2 - 4, y: -n.h / 2 - 4, width: n.w + 8, height: n.h + 8, rx: n.shape === 'pill' || n.shape === 'user' ? (n.h + 8) / 2 : 12, fill: 'none', stroke: n.color, 'stroke-width': 2, opacity: 0 }, g);
      if (n.shape === 'db') {
        el('rect', { x: -n.w / 2, y: -n.h / 2 + 5, width: n.w, height: n.h - 5, rx: 4, fill: n.color }, g);
        el('ellipse', { cx: 0, cy: -n.h / 2 + 5, rx: n.w / 2, ry: 6, fill: shade(n.color, 25) }, g);
      } else el('rect', { x: -n.w / 2, y: -n.h / 2, width: n.w, height: n.h, rx: n.shape === 'pill' || n.shape === 'user' ? n.h / 2 : 9, fill: n.color }, g);
      el('text', { y: 4.5, 'text-anchor': 'middle', fill: '#fff', 'font-size': 12.5, 'font-weight': 650 }, g).textContent = (n.shape === 'user' ? '● ' : '') + n.label;
      n.badge = el('text', { x: n.w / 2 + 2, y: -n.h / 2 - 3, 'text-anchor': 'middle', fill: mut, 'font-size': 10.5, 'font-weight': 700 }, g);
      n.count = 0; n.active = 0; n.rr = 0;
    });

    // ---------- footer: caption, legend, stats ----------
    const foot = document.createElement('div'); foot.style.cssText = `display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:12px;color:${mut};margin-top:4px;min-height:20px`;
    const cap = document.createElement('span'); cap.style.cssText = `flex:1 1 260px;color:${fg};font-weight:600;transition:opacity .2s`;
    const legend = document.createElement('span'); legend.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px 12px';
    const seen = new Set(); S.steps.forEach(st => { const k = st.label + st.color; if (!st.label || seen.has(k)) return; seen.add(k); legend.insertAdjacentHTML('beforeend', `<span><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${st.color};margin-right:5px"></i>${esc(st.label)}</span>`); });
    const stats = document.createElement('span'); stats.style.fontVariantNumeric = 'tabular-nums';
    if (S.show.caption) foot.append(cap); if (S.show.legend) foot.append(legend); if (S.show.stats) foot.append(stats);
    if (foot.childNodes.length) root.appendChild(foot);

    // ---------- simulation ----------
    let speed = S.speed, paused = false, last = performance.now(), simT = 0, nextSpawn = 0, srcRR = 0, done = 0, failed = 0, totalMs = 0;
    const live = [];
    bPause.onclick = () => { paused = !paused; bPause.textContent = paused ? '▶' : '❚❚'; };
    const speeds = [0.5, 1, 2]; bSpeed.onclick = () => { speed = speeds[(speeds.indexOf(speed) + 1) % 3] || 1; bSpeed.textContent = speed + '×'; };

    function choose(set, st, avoid) {
      const c = set.filter(n => n !== avoid); const pool = c.length ? c : set;
      if (!pool.length) return [];
      if (st.pick === 'all') return pool;
      if (st.pick === 'random') return [pool[Math.floor(Math.random() * pool.length)]];
      if (st.pick === 'least') return [pool.reduce((a, b) => (b.active < a.active ? b : a))];
      const key = '__rr_' + S.steps.indexOf(st); pool[key] = pool[key] || 0; // round-robin per step
      st.__rr = (st.__rr || 0) + 1; return [pool[(st.__rr - 1) % pool.length]];
    }
    function spawn() {
      const st0 = S.steps[0];
      const srcSet = st0.from != null ? members(st0.from) : S.groups[0].members;
      const src = srcSet[srcRR++ % srcSet.length];
      live.push({ at: src, stack: [], hist: [src], step: 0, phase: 'ready', t0: simT, born: simT });
    }
    function pulse(n, color) { n.count++; if (S.show.counters) n.badge.textContent = n.count; n.ring.setAttribute('stroke', color || n.color); n.ring.setAttribute('opacity', 1); n.pulseT = simT; }
    function say(text) { cap.textContent = text; }

    function startStep(j) {
      let st = S.steps[j.step];
      // conditional step: taken with probability p, otherwise jump (cache hit, approval, retry…)
      for (let guard = 0; st && st.p < 1 && Math.random() >= st.p && guard < 20; guard++) { j.step = st.otherwise != null && st.otherwise > j.step ? st.otherwise : j.step + 1; st = S.steps[j.step]; }
      if (!st) { j.phase = 'end'; done++; totalMs += simT - j.born; return; }
      let targets;
      if (st.to === 'back') targets = j.stack.length ? [j.stack.pop()] : [];
      else if (st.to === 'origin') targets = [j.hist[0]];
      else targets = choose(members(st.to), st, j.at);
      if (!targets.length) { j.phase = 'end'; done++; return; }
      if (st.to !== 'back' && st.to !== 'origin') j.stack.push(j.at);
      const extra = targets.slice(1).map(t => ({ ...j, stack: j.stack.slice(), hist: j.hist.slice(), to: t }));
      j.to = targets[0];
      [j, ...extra].forEach(x => {
        x.phase = 'move'; x.t0 = simT; x.dur = st.ms; x.st = st; x.reply = st.to === 'back' || st.to === 'origin';
        x.dot = el('circle', { r: 6, fill: st.color, cx: x.at.x, cy: x.at.y }, gPk);
        x.failNow = Math.random() < st.fail;
        if (x !== j) live.push(x);
      });
      say(`${j.at.label} → ${targets.length > 1 ? targets.length + ' × ' + (S.groups.find(g => g.members.includes(targets[0]))?.label || 'nodes') : j.to.label}${st.label ? ': ' + st.label : ''}`);
    }
    function tick(now) {
      const dt = Math.min(64, now - last) * (paused ? 0 : speed); last = now; simT += dt;
      if (!paused && simT >= nextSpawn && live.length < 60) { spawn(); nextSpawn = simT + S.every; }
      for (const j of live) {
        if (j.phase === 'ready') startStep(j);
        if (j.phase === 'move') {
          const k = Math.min(1, (simT - j.t0) / j.dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          const dx = j.to.x - j.at.x, dy = j.to.y - j.at.y, len = Math.hypot(dx, dy) || 1, off = j.reply ? 7 : -7;
          const x = j.at.x + dx * e + (-dy / len) * off * Math.sin(Math.PI * e), y = j.at.y + dy * e + (dx / len) * off * Math.sin(Math.PI * e);
          j.dot.setAttribute('cx', x); j.dot.setAttribute('cy', y);
          if (j.failNow && k > .55) { j.dot.setAttribute('fill', '#ef4444'); j.dot.setAttribute('r', 8); say(`✕ ${j.at.label} → ${j.to.label}: ${j.st.label || 'message'} failed`); failed++; j.phase = 'dying'; j.t0 = simT; continue; }
          if (k >= 1) { j.dot.remove(); pulse(j.to, j.st.color); j.at = j.to; j.hist.push(j.to); j.step++;
            if (j.st.wait) { j.phase = 'wait'; j.t0 = simT; j.at.active++; } else j.phase = 'ready'; }
        } else if (j.phase === 'wait') {
          if (simT - j.t0 >= j.st.wait) { j.at.active--; j.phase = 'ready'; }
        } else if (j.phase === 'dying') {
          const k = (simT - j.t0) / 500; j.dot.setAttribute('opacity', Math.max(0, 1 - k)); if (k >= 1) { j.dot.remove(); j.phase = 'end'; }
        }
      }
      for (let i = live.length - 1; i >= 0; i--) if (live[i].phase === 'end') live.splice(i, 1);
      S.nodes.forEach(n => { if (!n.ring) return; const a = n.active > 0 ? 0.55 + 0.45 * Math.sin(simT / 120) : Math.max(0, 1 - (simT - (n.pulseT || -1e9)) / 450); n.ring.setAttribute('opacity', a.toFixed(2)); });
      if (S.show.stats) stats.textContent = `done ${done} · in flight ${live.length}` + (failed ? ` · failed ${failed}` : '') + (done ? ` · avg ${Math.round(totalMs / done / speed)} ms` : '');
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  function shade(hex, pct) { const n = parseInt(String(hex).replace('#', ''), 16); if (isNaN(n)) return hex; const f = c => Math.min(255, Math.round(c + (255 - c) * pct / 100)); return `rgb(${f(n >> 16 & 255)},${f(n >> 8 & 255)},${f(n & 255)})`; }
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  window.FlowScene = { run, normalize };
})();
