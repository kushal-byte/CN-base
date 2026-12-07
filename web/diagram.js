// Plain-text diagram -> SVG. Syntax: "A -> B -> C: label", A[rect] A(pill) A{decision}, "direction: TB".
function renderDiagram(src){
  const nodes=new Map(), edges=[]; let dir='LR';
  const NR=/^\s*([A-Za-z0-9_.\-]+)\s*(?:\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})?\s*$/;
  const addNode=t=>{const m=NR.exec(t); if(!m) return null; const id=m[1], label=m[2]??m[3]??m[4], shape=m[2]!=null?'rect':m[3]!=null?'pill':m[4]!=null?'diamond':null;
    let n=nodes.get(id); if(!n){n={id,label:label??id,shape:shape||'rect'};nodes.set(id,n);} else if(label!=null){n.label=label;n.shape=shape;} return n;};
  for(let line of String(src).split('\n')){
    line=line.trim(); if(!line||line[0]==='#'||line.startsWith('//')) continue;
    const d=/^direction\s*:\s*(LR|TB)/i.exec(line); if(d){dir=d[1].toUpperCase();continue;}
    const parts=line.split(/\s*-{1,2}>\s*/); let label='';
    if(parts.length>1){const lm=/^([^:\[({]*(?:\[[^\]]*\]|\([^)]*\)|\{[^}]*\})?)\s*:\s*(.+)$/.exec(parts[parts.length-1]); if(lm){parts[parts.length-1]=lm[1];label=lm[2].trim();}}
    const ns=parts.map(addNode); if(ns.some(x=>!x)) continue;
    for(let i=0;i<ns.length-1;i++) edges.push({a:ns[i].id,b:ns[i+1].id,label:i===ns.length-2?label:''});
  }
  if(!nodes.size) return '<div class="dg-empty">Write edges like: <code>Client -> Server: request</code></div>';
  const adj=new Map(); nodes.forEach((_,k)=>adj.set(k,[])); edges.forEach(e=>adj.get(e.a).push(e));
  const st={}, back=new Set(); const dfs=u=>{st[u]=1; for(const e of adj.get(u)){ if(st[e.b]===1) back.add(e); else if(!st[e.b]) dfs(e.b);} st[u]=2;};
  nodes.forEach((_,k)=>{if(!st[k]) dfs(k);});
  nodes.forEach(n=>n.r=0);
  for(let it=0;it<nodes.size;it++){let ch=false; edges.forEach(e=>{ if(back.has(e)||e.a===e.b) return; const a=nodes.get(e.a),b=nodes.get(e.b); if(b.r<a.r+1){b.r=a.r+1;ch=true;} }); if(!ch) break;}
  nodes.forEach(n=>{ const w=String(n.label).split(' '); const lines=[]; let cur=''; w.forEach(x=>{ if((cur+' '+x).trim().length>20&&cur){lines.push(cur);cur=x;} else cur=(cur+' '+x).trim(); }); if(cur) lines.push(cur);
    n.lines=lines; const tw=Math.max(...lines.map(l=>l.length))*7.4+30; n.w=Math.max(96,n.shape==='diamond'?tw+34:tw); n.h=Math.max(42,lines.length*17+20)+(n.shape==='diamond'?18:0); });
  const maxR=Math.max(...[...nodes.values()].map(n=>n.r)); const ranks=Array.from({length:maxR+1},()=>[]); nodes.forEach(n=>ranks[n.r].push(n));
  for(let r=1;r<=maxR;r++){ const pi=new Map(ranks[r-1].map((n,i)=>[n.id,i])); const bc=n=>{const ps=edges.filter(e=>e.b===n.id&&pi.has(e.a)).map(e=>pi.get(e.a)); return ps.length?ps.reduce((a,b)=>a+b,0)/ps.length:99;}; ranks[r].sort((a,b)=>bc(a)-bc(b)); }
  const LR=dir==='LR', G1=74, G2=26, PAD=16;
  const main=ranks.map(r=>Math.max(...r.map(n=>LR?n.w:n.h))), cross=ranks.map(r=>r.reduce((s,n)=>s+(LR?n.h:n.w),0)+(r.length-1)*G2), maxC=Math.max(...cross);
  // gap after each rank: wide enough for the longest edge label crossing it (labels sit mid-edge, horizontal)
  const gaps=ranks.map((_,i)=>{ let g=G1; edges.forEach(e=>{ if(!e.label||back.has(e)) return; const a=nodes.get(e.a), b=nodes.get(e.b); if(a&&b&&a.r<=i&&b.r>i) g=Math.max(g, LR? e.label.length*6.4+48 : 64); }); return g; });
  let pos=PAD; ranks.forEach((r,i)=>{let c=PAD+(maxC-cross[i])/2; r.forEach(n=>{ if(LR){n.x=pos+(main[i]-n.w)/2;n.y=c;c+=n.h+G2;} else {n.y=pos+(main[i]-n.h)/2;n.x=c;c+=n.w+G2;} }); pos+=main[i]+gaps[i];});
  const lastGap=gaps[gaps.length-1]; let W=LR?pos-lastGap+PAD:maxC+2*PAD, H=LR?maxC+2*PAD:pos-lastGap+PAD; if(back.size){ if(LR) H+=64; else W+=64; }
  const uid='a'+Math.random().toString(36).slice(2,7); let svg='';
  const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  edges.forEach(e=>{ const a=nodes.get(e.a), b=nodes.get(e.b); let x1,y1,x2,y2,c1x,c1y,c2x,c2y;
    if(back.has(e)||a===b){ if(LR){x1=a.x+a.w/2;y1=a.y+a.h;x2=b.x+b.w/2;y2=b.y+b.h;const y=Math.max(y1,y2)+52;c1x=x1;c1y=y;c2x=x2;c2y=y;} else {x1=a.x+a.w;y1=a.y+a.h/2;x2=b.x+b.w;y2=b.y+b.h/2;const x=Math.max(x1,x2)+52;c1x=x;c1y=y1;c2x=x;c2y=y2;} }
    else if(LR){x1=a.x+a.w;y1=a.y+a.h/2;x2=b.x;y2=b.y+b.h/2;const dx=Math.max(30,(x2-x1)/2);c1x=x1+dx;c1y=y1;c2x=x2-dx;c2y=y2;}
    else {x1=a.x+a.w/2;y1=a.y+a.h;x2=b.x+b.w/2;y2=b.y;const dy=Math.max(30,(y2-y1)/2);c1x=x1;c1y=y1+dy;c2x=x2;c2y=y2-dy;}
    svg+=`<path class="de" d="M${x1},${y1} C${c1x},${c1y} ${c2x},${c2y} ${x2},${y2}" marker-end="url(#${uid})"/>`;
    if(e.label){const t=.5,mx=(1-t)**3*x1+3*(1-t)**2*t*c1x+3*(1-t)*t*t*c2x+t**3*x2,my=(1-t)**3*y1+3*(1-t)**2*t*c1y+3*(1-t)*t*t*c2y+t**3*y2; const lw=e.label.length*6.4+12; svg+=`<g class="dl"><rect x="${mx-lw/2}" y="${my-9}" width="${lw}" height="18" rx="6"/><text x="${mx}" y="${my+4}">${esc(e.label)}</text></g>`;}
  });
  nodes.forEach(n=>{ const hue=(n.r*47+215)%360, cx=n.x+n.w/2, cy=n.y+n.h/2; let sh;
    if(n.shape==='pill') sh=`<rect class="sh" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.h/2}"/>`;
    else if(n.shape==='diamond') sh=`<polygon class="sh" points="${cx},${n.y} ${n.x+n.w},${cy} ${cx},${n.y+n.h} ${n.x},${cy}"/>`;
    else sh=`<rect class="sh" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10"/>`;
    const t=n.lines.map((l,i)=>`<tspan x="${cx}" y="${cy-(n.lines.length-1)*8.5+i*17+4.5}">${esc(l)}</tspan>`).join('');
    svg+=`<g class="dn" style="--h:${hue}">${sh}<text>${t}</text></g>`; });
  return `<svg class="dg" viewBox="0 0 ${W} ${H}" style="max-width:${Math.round(W)}px" role="img"><defs><marker id="${uid}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="currentColor"/></marker></defs>${svg}</svg>`;
}
