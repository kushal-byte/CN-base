'use strict';
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>Math.random().toString(36).slice(2,10).replace(/[^a-z0-9]/g,'a');
function inline(s){return esc(s).replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g,'<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g,'$1<i>$2</i>').replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,'$1<a href="$2" target="_blank" rel="noopener">$2</a>');}
const PLAIN=(()=>{const d=document.createElement('div');try{d.contentEditable='plaintext-only';return d.contentEditable==='plaintext-only'}catch{return false}})();
const S={ws:null,me:null,books:[],book:null,pid:null,ai:{live:false},composio:false,pending:{},retry:0,users:[],hue:h=>`hsl(${h} 38% 44%)`};
const canEdit=()=>S.book&&S.book.role!=='viewer';
const curPage=()=>S.book&&S.book.pages.find(p=>p.id===S.pid);
const findBlock=(p,id)=>p&&p.blocks.find(b=>b.id===id);

// ---------- net ----------
function send(o){ if(S.ws&&S.ws.readyState===1) S.ws.send(JSON.stringify(o)); }
function req(o){ return new Promise(res=>{const id=uid(); S.pending[id]=res; send({...o,id}); setTimeout(()=>{ if(S.pending[id]){delete S.pending[id];res({t:'error',msg:'timeout'});} },300000); }); }
function connect(){
  const ws=S.ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws`);
  ws.onopen=()=>{S.retry=0;$('#conn').classList.add('on');};
  ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return} const f=S.pending[m.re]; if(f){delete S.pending[m.re];f(m);} (H[m.t]||(()=>{}))(m);};
  ws.onclose=()=>{$('#conn').classList.remove('on'); setTimeout(connect,Math.min(4000,300*2**Math.min(S.retry++,5)));};
}
function showLogin(){ $('#login').classList.remove('hidden'); $('#app').classList.add('hidden'); setTimeout(()=>$('#aEmail').focus(),50); }
// In-app replacement for prompt()/confirm(): never blocks the page, matches the theme.
function dlg(o){ return new Promise(res=>{ const w=document.createElement('div'); w.className='dlg'; w.setAttribute('role','dialog'); w.setAttribute('aria-modal','true');
  w.innerHTML='<form class="dlgbox"><h3></h3><p></p>'+(o.input?'<input autocomplete="off" spellcheck="false">':'')+'<div class="dlgact"><button type="button" class="btn ghost">Cancel</button><button type="submit" class="btn"></button></div></form>';
  const fm=$('form',w), inp=$('input',w), go=$('button[type=submit]',w), prev=document.activeElement;
  $('h3',w).textContent=o.title; const p=$('p',w); if(o.msg) p.textContent=o.msg; else p.remove();
  go.textContent=o.ok||'OK'; go.classList.add(o.danger?'danger':'pri'); w.setAttribute('aria-label',o.title);
  if(inp){ inp.value=o.value||''; inp.placeholder=o.placeholder||''; inp.setAttribute('aria-label',o.title); }
  const done=v=>{ w.remove(); document.removeEventListener('keydown',key,true); prev&&prev.focus&&prev.focus(); res(v); };
  const no=()=>done(inp?null:false), key=e=>{ if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); no(); } };
  fm.onsubmit=e=>{ e.preventDefault(); done(inp?inp.value.trim():true); }; $('button.ghost',w).onclick=no; w.onmousedown=e=>{ if(e.target===w) no(); };
  document.addEventListener('keydown',key,true); document.body.append(w); (inp||go).focus(); inp&&inp.select(); }); }
const ask=(title,o={})=>dlg({...o,title,input:true}), sure=(title,o={})=>dlg({...o,title,input:false});
function toast(msg,err){const d=document.createElement('div'); if(err)d.className='e'; d.textContent=msg; $('#toast').append(d); setTimeout(()=>d.remove(),err?5000:2600);}

// ---------- server events ----------
const H={
  welcome(m){ S.me=m.user; S.ai=m.ai; S.composio=m.composio; S.books=m.books; localStorage.bt=m.user.token; drawMe();
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); drawBookBtn();
    const last=S.book?.id||localStorage.bb; if(last&&S.books.some(b=>b.id===last)) send({t:'book.open',book:last});
    else if(S.books.length) send({t:'book.open',book:S.books[0].id});
    else ask('Name your first team book',{value:'My Team Book',msg:'You can rename it, or add more books, later.',ok:'Create book'}).then(n=>send({t:'book.create',name:n||'My Team Book'})); },
  config(m){ S.cfg=m.auth; $('#clerkBtn').classList.toggle('hidden',!m.auth.clerk); $('#guestBtn').classList.toggle('hidden',!m.auth.open); $('#aOr').classList.toggle('hidden',!m.auth.clerk&&!m.auth.open); const t=localStorage.bt; t?send({t:'hello',token:t}):showLogin(); },
  'auth.required'(){ localStorage.removeItem('bt'); showLogin(); },
  'book.list'(m){S.books=m.books;drawBookBtn();},
  'book.state'(m){ const same=S.book&&S.book.id===m.id; S.book=m; localStorage.bb=m.id;
    const saved=localStorage['bp'+m.id]; S.pid=(same&&m.pages.some(p=>p.id===S.pid)?S.pid:null)||(m.pages.some(p=>p.id===saved)?saved:null)||m.pages[0]?.id||null;
    drawBookBtn();drawSide();drawPage();drawSources();drawTeam(); },
  'page.new'(m){ if(!S.book)return; S.book.pages.push(m.page); drawSide(); if(m.open===S.me.id||!S.pid) openPage(m.page.id); },
  'page.upd'(m){ const p=S.book.pages.find(x=>x.id===m.page); if(!p)return; p.title=m.title;p.icon=m.icon; if(m.kind&&m.kind!==p.kind){p.kind=m.kind; if(p.id===S.pid) drawPage();} drawSide(); if(p.id===S.pid){const t=$('.tt'); if(t&&document.activeElement!==t)t.textContent=p.title; const i=$('.ico'); if(i)i.textContent=p.icon;} },
  'page.del'(m){ S.book.pages=S.book.pages.filter(p=>p.id!==m.page); if(S.pid===m.page) S.pid=S.book.pages[0]?.id||null; drawSide(); drawPage(); },
  'block.new'(m){ const p=S.book.pages.find(x=>x.id===m.page); if(!p)return; const i=m.after==null?p.blocks.length:m.after===''?0:p.blocks.findIndex(b=>b.id===m.after)+1; p.blocks.splice(Math.max(0,i),0,m.block);
    if(p.id===S.pid&&isDeck(p)) deckSync(); else if(p.id===S.pid){ const el=blockEl(m.block); const prev=m.after?docBlock(m.after):null; if(prev) prev.after(el); else if(m.after==='') $('#blocks').prepend(el); else $('#blocks').append(el); } },
  'block.upd'(m){ const p=S.book.pages.find(x=>x.id===m.page); const b=findBlock(p,m.bid); if(!b)return;
    const el=p.id===S.pid?docBlock(b.id):null; const busy=el&&el.contains(document.activeElement)&&!m.force&&pend[b.id];
    ['content','type','lang','ver','by','prompt'].forEach(k=>{ if(m[k]!==undefined&&!(busy&&k==='content')) b[k]=m[k]; });
    if(el&&!busy){ const focused=el.contains(document.activeElement)&&!m.force; if(!focused||m.type) fill($('.body',el),b); if(m.type) el.dataset.type=b.type; }
    if(isDeck(p)&&p.id===S.pid) thumbsLater();
    if(m.by==='AI'&&el) el.scrollIntoView({block:'nearest'}); },
  'block.del'(m){ const p=S.book.pages.find(x=>x.id===m.page); if(!p)return; p.blocks=p.blocks.filter(b=>b.id!==m.bid); if(p.id===S.pid){ if(isDeck(p)) deckSync(); else docBlock(m.bid)?.remove(); } },
  'block.mov'(m){ const p=S.book.pages.find(x=>x.id===m.page); if(!p)return; const i=p.blocks.findIndex(b=>b.id===m.bid); if(i<0)return; const [b]=p.blocks.splice(i,1); const at=m.after===''?0:p.blocks.findIndex(x=>x.id===m.after)+1; p.blocks.splice(at,0,b);
    if(p.id===S.pid&&isDeck(p)){ deckSync(); return; }
    if(p.id===S.pid){ const el=docBlock(b.id); if(!el)return; if(m.after==='') $('#blocks').prepend(el); else docBlock(m.after)?.after(el); } },
  presence(m){ S.users=m.users; drawAvatars(); drawMarks(); if(isDeck(curPage())) thumbsLater(); },
  members(m){ if(S.book){S.book.members=m.members; const me=m.members.find(x=>x.id===S.me.id); if(me&&me.role!==S.book.role){S.book.role=me.role;drawPage();} drawTeam();} },
  'source.new'(m){ const l=S.book.sources; const i=l.findIndex(x=>x.id===m.source.id); i>=0?l[i]=m.source:l.push(m.source); drawSources(); },
  'source.del'(m){ S.book.sources=S.book.sources.filter(x=>x.id!==m.source); drawSources(); },
  toast(m){toast(m.msg);}, error(m){ if(!m.re) toast(m.msg,true); },
};

// ---------- top bar / books ----------
function drawBookBtn(){ $('#bookBtn').textContent=S.book?.name||'Books'; }
$('#bookBtn').onclick=e=>{ const it=S.books.map(b=>({l:b.name,i:b.id===S.book?.id?'✓':'',s:b.role,fn:()=>send({t:'book.open',book:b.id})}));
  showMenu(e.currentTarget,[...it,'-',{l:'New book…',i:'＋',fn:async()=>{const n=await ask('New book',{placeholder:'Book name',ok:'Create book'}); if(n) send({t:'book.create',name:n});}},{l:'Join with code…',i:'🔑',fn:async()=>{const c=await ask('Join a book',{placeholder:'Invite code',msg:'Paste the code a teammate shared with you.',ok:'Join'}); if(c) send({t:'book.join',code:c});}}]); };
function drawAvatars(){ const box=$('#avatars'); box.innerHTML=''; S.users.slice(0,6).forEach(u=>{const a=document.createElement('div'); a.className='av'; a.style.background=S.hue(u.hue); a.title=u.name+(u.id===S.me.id?' (you)':''); a.textContent=u.name.slice(0,1).toUpperCase(); box.append(a);}); }
function drawMarks(){ $$('.blk[data-who]').forEach(e=>{delete e.dataset.who;}); S.users.forEach(u=>{ if(u.id===S.me.id||u.page!==S.pid||!u.block) return; const el=docBlock(u.block); if(el){el.dataset.who=u.name; el.style.setProperty('--wh',u.hue);} }); }
$('#btnSide').onclick=()=>$('#app').classList.toggle('sideOpen');
$('#scrim').onclick=()=>{$('#app').classList.remove('sideOpen','drw');};
$('#btnDrawer').onclick=()=>$('#app').classList.toggle('drw'); $('#closeDrawer').onclick=()=>$('#app').classList.remove('drw');

// ---------- sidebar ----------
function drawSide(){ const box=$('#pages'); box.innerHTML=''; (S.book?.pages||[]).forEach(p=>{ const d=document.createElement('div'); d.className='pg'+(p.id===S.pid?' on':''); d.innerHTML=`<span>${esc(p.icon||'📄')}</span><span class="t">${esc(p.title||'Untitled')}</span>${canEdit()?'<button class="more">⋯</button>':''}`;
  d.onclick=e=>{ if(e.target.classList.contains('more')){ showMenu(e.target,[{l:'Present',i:'▶',fn:()=>present(p)},{l:p.kind==='deck'?'View as page':'View as deck',i:'🎞',fn:()=>{ p.kind=p.kind==='deck'?'doc':'deck'; send({t:'page.set',page:p.id,kind:p.kind}); if(p.id===S.pid) drawPage(); drawSide(); }},{l:'Export PDF',i:'📄',fn:()=>exportPdf(p)},{l:'Export PowerPoint',i:'📊',fn:()=>exportPptx(p)},{l:'Export HTML',i:'⤓',fn:()=>exportHtml(p)},{l:'Export Markdown',i:'⤓',fn:()=>exportMd(p)},'-',{l:'Delete page',i:'🗑',fn:async()=>{ if(await sure('Delete "'+p.title+'"?',{msg:'The page is removed for everyone in this book.',ok:'Delete page',danger:true})) send({t:'page.del',page:p.id}); }}]); return; } openPage(p.id); $('#app').classList.remove('sideOpen'); };
  box.append(d); }); }
function openPage(id){ S.pid=id; localStorage['bp'+S.book.id]=id; drawSide(); drawPage(); $('#main').scrollTop=0; }
const TEMPLATES=[
 ['Blank page','📄',''],
 ['Project brief','🎯','# Project brief\n\n## Goal\nOne sentence on what success looks like.\n\n## Scope\n- In scope\n- Out of scope\n\n## Plan\n```diagram\nIdea -> Design -> Build -> Review -> Ship\n```\n\n## Tasks\n- [ ] Define owners\n- [ ] Set deadline\n\n> [!note] Keep this page the single source of truth.'],
 ['Architecture doc','🏗','# Architecture\n\n## Overview\nWhy this system exists.\n\n## Components\n```diagram\nClient -> API -> Service -> DB[Database]\nService -> Queue(Jobs): async\n```\n\n## Decisions\n- Decision, reason, date\n\n## Risks\n- [ ] Scaling\n- [ ] Security review'],
 ['Socket protocol spec','🔌','# Client–Server protocol\n\n## Handshake\n```diagram\nClient -> Server: TCP connect\nServer -> Client: 101 Upgrade\nClient -> Server: hello {name, token}\nServer -> Client: welcome\n```\n\n## Message format\nEvery frame is one JSON object with a `t` type field.\n\n```json\n{"t":"block.set","page":"p1","bid":"b2","content":"hello"}\n```\n\n## Live flow\n```anim\n<style>body{margin:0;display:grid;place-items:center;height:150px;font:600 14px system-ui;background:#f6f7fb}.row{display:flex;align-items:center;width:min(520px,92vw)}.n{padding:12px 16px;border-radius:12px;background:#1f6f5c;color:#fff}.s{background:#0ea5e9}.w{position:relative;flex:1;height:2px;background:#c7cbe0;margin:0 8px}.p{position:absolute;top:-6px;width:14px;height:14px;border-radius:4px;background:#f59e0b;animation:g 2.2s linear infinite}.p:nth-child(2){animation-delay:.7s}.p:nth-child(3){animation-delay:1.4s}@keyframes g{from{left:0}to{left:calc(100% - 14px)}}</style><div class=row><div class=n>Client</div><div class=w><i class=p></i><i class=p></i><i class=p></i></div><div class="n s">Server</div></div>\n```'],
 ['Meeting notes','🗒','# Meeting notes\n\n## Attendees\n- \n\n## Agenda\n- \n\n## Decisions\n- \n\n## Action items\n- [ ] Owner — task — due'],
];
$('#btnNew').onclick=e=>{ if(!canEdit()) return toast('Read-only access',true);
  showMenu(e.currentTarget,[...TEMPLATES.map(t=>({l:t[0],i:t[1],fn:()=>send({t:'page.create',title:t[2]?undefined:'Untitled',md:t[2]||'',icon:t[1]})})),'-',{l:'✦ Write with AI…',i:'',fn:()=>{ $('#app').classList.add('drw'); tab('ask'); $('#askIn').focus(); }}]); };
let qt; $('#q').oninput=e=>{ clearTimeout(qt); const v=e.target.value.trim(); const box=$('#hits'); if(!v){box.classList.add('hidden');return;} qt=setTimeout(async()=>{ const r=await req({t:'search',q:v}); box.innerHTML=''; box.classList.remove('hidden'); if(!r.hits?.length){box.innerHTML='<div class="hint">No matches</div>';return;}
  r.hits.forEach(h=>{ const d=document.createElement('div'); d.className='hit'; d.innerHTML=`<b>${esc(h.title)}</b><i>${esc(h.ref)}</i><br>${esc(h.snippet)}`; d.onclick=()=>{ if(h.src.startsWith('page:')) openPage(h.src.slice(5)); else { $('#app').classList.add('drw'); tab('src'); } }; box.append(d); }); },160); };
document.addEventListener('keydown',e=>{ if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();openPalette('');} });

// ---------- page ----------
const PH={p:"Type '/' for blocks…",h1:'Heading 1',h2:'Heading 2',list:'List — one item per line',quote:'Quote',callout:'Callout'};
const TYPES=[['p','Text','¶'],['h1','Heading 1','H1'],['h2','Heading 2','H2'],['list','Bulleted list','•'],['todo','Tasks','☑'],['quote','Quote','❝'],['callout','Callout','💡'],['code','Code','</>'],['diagram','Diagram','◇'],['html','HTML visual','◧'],['anim','Animation','✺'],['image','Image','🖼'],['file','File / upload','📎'],['embed','Link card','🔗'],['gh','GitHub ref','🐙'],['divider','Divider','―']];
const PRESETS={
 'Packets (client ⇄ server)':`<style>body{margin:0;display:grid;place-items:center;height:170px;font:600 14px system-ui;background:#f6f7fb}.row{display:flex;align-items:center;width:min(560px,92vw)}.n{padding:14px 18px;border-radius:12px;background:#1f6f5c;color:#fff}.s{background:#0ea5e9}.w{position:relative;flex:1;height:2px;background:#c7cbe0;margin:0 8px}.p{position:absolute;top:-6px;width:14px;height:14px;border-radius:4px;background:#f59e0b;animation:g 2.4s linear infinite}.p:nth-child(2){animation-delay:.8s}.p:nth-child(3){animation-delay:1.6s}.r{background:#10b981;top:8px;animation-name:b}@keyframes g{from{left:0}to{left:calc(100% - 14px)}}@keyframes b{from{left:calc(100% - 14px)}to{left:0}}</style><div class=row><div class=n>Client</div><div class=w><i class=p></i><i class=p></i><i class="p r"></i></div><div class="n s">Server</div></div>`,
 'Pulse':`<style>body{margin:0;display:grid;place-items:center;height:140px;background:#0f172a}i{display:inline-block;width:18px;height:18px;margin:0 6px;border-radius:50%;background:#7fcab2;animation:p 1.2s ease-in-out infinite}i:nth-child(2){animation-delay:.15s}i:nth-child(3){animation-delay:.3s}i:nth-child(4){animation-delay:.45s}@keyframes p{0%,100%{transform:scale(.5);opacity:.4}50%{transform:scale(1.2);opacity:1}}</style><div><i></i><i></i><i></i><i></i></div>`,
 'Typewriter':`<style>body{margin:0;display:grid;place-items:center;height:120px;font:700 28px ui-monospace,monospace;background:#fff;color:#111}span{border-right:3px solid #1f6f5c;white-space:nowrap;overflow:hidden;width:0;animation:t 3s steps(24) infinite alternate}@keyframes t{to{width:13.5em}}</style><span>Ship docs people read.</span>`,
 'Counter':`<style>body{margin:0;display:grid;place-items:center;height:130px;font:800 56px system-ui;color:#1f6f5c;background:#e2eee9}</style><div id=n>0</div><script>let v=0,t=1234;const e=document.getElementById('n');(function f(){v+=Math.ceil((t-v)/12);e.textContent=v.toLocaleString();if(v<t)requestAnimationFrame(f)})()<\/script>`};
const DEF={diagram:()=>'Client -> Server: request\nServer -> Client: response',html:()=>'<div style="font:16px system-ui;padding:20px;border-radius:14px;background:linear-gradient(135deg,#f3f1ec,#e2eee9)"><h2 style="margin:0 0 6px">Hello team 👋</h2><p style="margin:0;color:#475569">Any HTML, CSS or JS. It runs in a sandbox.</p></div>',anim:()=>Object.values(PRESETS)[0],todo:()=>'[ ] ',embed:()=>'',gh:()=>''};

function drawPage(){ const doc=$('#doc'); const p=curPage(); doc.innerHTML=''; doc.className='doc'+(p&&p.kind==='deck'?' wide':''); $('#btnPresent').disabled=!p;
  if(!p){ doc.innerHTML=`<div class="empty"><h2>This book is empty.</h2><p>${canEdit()?'Start with a blank page or a template, or describe what you need and let the AI draft it from your sources.':'Nothing has been written here yet. Pages appear as soon as an editor adds them.'}</p>${canEdit()?'<div class="row"><button class="btn pri" data-e="new">New page</button><button class="btn" data-e="ai">✦ Write with AI</button></div>':''}</div>`;
    const nb=$('[data-e=new]',doc); if(nb){ nb.onclick=()=>$('#btnNew').click(); $('[data-e=ai]',doc).onclick=()=>{ $('#app').classList.add('drw'); tab('ask'); $('#askIn').focus(); }; } return; }
  const head=document.createElement('div'); head.className='ptitle'; head.innerHTML=`<button class="ico">${esc(p.icon||'📄')}</button><div class="tt" contenteditable="${canEdit()?(PLAIN?'plaintext-only':'true'):'false'}" spellcheck="false"></div>`;
  const tt=$('.tt',head); tt.textContent=p.title; let t;
  tt.oninput=()=>{ p.title=tt.innerText.replace(/\n/g,' '); drawSideLite(); clearTimeout(t); t=setTimeout(()=>send({t:'page.set',page:p.id,title:p.title}),250); };
  tt.onkeydown=e=>{ if(e.key==='Enter'){e.preventDefault(); const f=p.blocks[0]; f?focusBlock(f.id):addBlock('', 'p');} };
  $('.ico',head).onclick=e=>{ if(!canEdit())return; const em=['📄','🎯','🏗','🔌','🧠','🚀','📊','🗒','🧪','🔒','📦','💡','⚙️','🌐']; showMenu(e.currentTarget,em.map(x=>({l:x,fn:()=>{p.icon=x;$('.ico').textContent=x;drawSideLite();send({t:'page.set',page:p.id,icon:x});}}))); };
  doc.append(head); if(isDeck(p)){ drawDeck(p); drawMarks(); return; } const bl=document.createElement('div'); bl.id='blocks'; p.blocks.forEach(b=>bl.append(blockEl(b))); doc.append(bl);
  if(canEdit()) doc.append(quickAdd(()=>p.blocks.at(-1)?.id??null));
  const end=document.createElement('div'); end.className='addend'; end.onclick=()=>{ if(!canEdit())return; const last=p.blocks[p.blocks.length-1]; if(last&&last.type==='p'&&!last.content) focusBlock(last.id); else addBlock(last?.id,'p'); }; doc.append(end);
  drawMarks(); }
function drawSideLite(){ const p=curPage(); const el=$('.pg.on .t'); if(el) el.textContent=p.title||'Untitled'; }
const docBlock=id=>$(`.blk[data-id="${id}"]`);

// ---------- blocks ----------
const pend={};
function save(b,patch){ Object.assign(b,patch); if(isDeck(curPage())) thumbsLater(); const pid=S.pid; const e=pend[b.id]||(pend[b.id]={patch:{},t:null,pid}); Object.assign(e.patch,patch); clearTimeout(e.t);
  e.t=setTimeout(()=>{ send({t:'block.set',page:e.pid,bid:b.id,...e.patch}); delete pend[b.id]; },180); }
function blockEl(b){ const el=document.createElement('div'); el.className='blk'; el.dataset.id=b.id; el.dataset.type=b.type;
  if(canEdit()){ const g=document.createElement('div'); g.className='gut'; g.innerHTML='<button title="Add block below">＋</button><button title="Block options">⋮⋮</button>';
    g.children[0].onclick=e=>typeMenu(e.currentTarget,t=>t==='file'?pickUpload(b.id):addAndFocus(b.id,t)); g.children[1].onclick=e=>blockMenu(e.currentTarget,b); el.append(g); }
  const body=document.createElement('div'); body.className='body'; el.append(body); fill(body,b);
  el.addEventListener('focusin',()=>cursor(b.id)); return el; }
let curT; function cursor(bid){ clearTimeout(curT); curT=setTimeout(()=>send({t:'cursor',page:S.pid,block:bid}),120); }
function fill(body,b){ body.innerHTML=''; const f={h1:textBody,h2:textBody,p:textBody,list:textBody,quote:textBody,callout:textBody,todo:todoBody,code:codeBody,diagram:vizBody,html:vizBody,anim:vizBody,image:imageBody,file:fileBody,embed:embedBody,gh:ghBody,divider:()=>{const h=document.createElement('hr');h.className='div';return h;}}[b.type]||textBody; body.append(f(b)); }
function caretEnd(el){ const r=document.createRange(); r.selectNodeContents(el); r.collapse(false); const s=getSelection(); s.removeAllRanges(); s.addRange(r); }
function focusBlock(id,end=true){ const el=docBlock(id); if(!el)return; const f=$('.ed,textarea,input[type=text]',el); if(f){f.focus(); if(f.classList.contains('ed')&&end) caretEnd(f);} }

function textBody(b){ const d=document.createElement('div'); d.className='ed '+b.type; d.dataset.ph=PH[b.type]||''; const edit=canEdit(); d.contentEditable=edit?(PLAIN?'plaintext-only':'true'):'false'; d.spellcheck=true;
  const view=()=>{ const h=b.type==='list'?'<ul>'+b.content.split('\n').filter(x=>x.trim()).map(x=>'<li>'+inline(x)+'</li>').join('')+'</ul>':inline(b.content); if(h!==esc(b.content)){d.innerHTML=h;d.dataset.r='1';} else {d.textContent=b.content;d.dataset.r='0';} };
  view(); if(!edit) return d;
  d.onfocus=()=>{ if(d.dataset.r==='1'){ d.textContent=b.content; d.dataset.r='0'; caretEnd(d); } };
  d.oninput=()=>{ let v=d.innerText.replace(/\n$/,''); if(v==='') d.textContent=''; save(b,{content:v}); };
  d.onblur=()=>{ if(d.dataset.r==='0') view(); };
  d.onpaste=e=>{ const f=[...(e.clipboardData?.files||[])].find(x=>x.type.startsWith('image/')); if(f){e.preventDefault(); imageFromFile(f,b.id); return;} e.preventDefault(); document.execCommand('insertText',false,e.clipboardData.getData('text/plain')); };
  d.onkeydown=e=>{ const v=d.innerText.replace(/\n$/,'');
    if(e.key==='/'&&v===''){ e.preventDefault(); typeMenu(d,t=>turnInto(b,t),true); return; }
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
      if(b.type==='list'){ if(v===''||v.endsWith('\n')){ e.preventDefault(); const nv=v.replace(/\n+$/,''); d.textContent=nv; save(b,{content:nv}); addBlock(b.id,'p'); } return; }
      e.preventDefault(); addBlock(b.id,'p'); return; }
    if(e.key==='Backspace'&&v===''){ e.preventDefault(); if(b.type!=='p') turnInto(b,'p'); else delBlock(b.id,true); } };
  return d; }

function todoBody(b){ const w=document.createElement('div'); w.className='todo'; const edit=canEdit();
  const parse=l=>{const m=/^\[([ xX])\]\s?(.*)$/.exec(l); return m?{d:m[1]!==' ',t:m[2]}:{d:false,t:l};};
  let rows=(b.content?b.content.split('\n'):['[ ] ']).map(parse);
  const sync=()=>save(b,{content:rows.map(r=>`[${r.d?'x':' '}] ${r.t}`).join('\n')});
  const draw=fi=>{ w.innerHTML=''; rows.forEach((r,i)=>{ const row=document.createElement('div'); row.className='row'; const c=document.createElement('input'); c.type='checkbox'; c.checked=r.d; c.disabled=!edit; const t=document.createElement('input'); t.type='text'; t.value=r.t; t.readOnly=!edit; t.placeholder='Task'; if(r.d) t.className='done';
    c.onchange=()=>{r.d=c.checked;t.classList.toggle('done',r.d);sync();}; t.oninput=()=>{r.t=t.value;sync();};
    t.onkeydown=e=>{ if(e.key==='Enter'){e.preventDefault(); rows.splice(i+1,0,{d:false,t:''}); sync(); draw(i+1);} else if(e.key==='Backspace'&&t.value===''){ e.preventDefault(); if(rows.length>1){rows.splice(i,1);sync();draw(Math.max(0,i-1));} else delBlock(b.id,true);} };
    row.append(c,t); w.append(row); if(fi===i) setTimeout(()=>t.focus()); }); };
  draw(); return w; }

function autosize(ta){ ta.style.height='auto'; ta.style.height=Math.min(ta.scrollHeight,640)+'px'; }
function taKeys(ta){ ta.onkeydown=e=>{ if(e.key==='Tab'){ e.preventDefault(); const s=ta.selectionStart; ta.setRangeText('  ',s,ta.selectionEnd,'end'); ta.dispatchEvent(new Event('input')); } }; }
function codeBody(b){ const w=document.createElement('div'); w.className='code'; const edit=canEdit();
  w.innerHTML=`<div class="hd"><input placeholder="language" value="${esc(b.lang||'')}" ${edit?'':'disabled'}><span class="grow"></span><button class="ic" title="Copy">⧉ copy</button></div>`;
  const ta=document.createElement('textarea'); ta.className='mono'; ta.value=b.content; ta.readOnly=!edit; ta.spellcheck=false; w.append(ta); setTimeout(()=>autosize(ta));
  ta.oninput=()=>{ save(b,{content:ta.value}); autosize(ta); }; taKeys(ta);
  $('input',w).oninput=e=>save(b,{lang:e.target.value}); $('button',w).onclick=()=>{ navigator.clipboard?.writeText(ta.value); toast('Copied'); };
  return w; }

const frames={}, vizErr={}; addEventListener('message',e=>{ const d=e.data; if(!d||!d.k) return; if(d.err){ vizErr[d.k]&&vizErr[d.k](String(d.err).slice(0,400)); return; } if(frames[d.k]&&d.h) frames[d.k].style.height=Math.min(900,Math.max(60,d.h))+'px'; });
let FLOW_SRC='', UI_SRC=''; fetch('flow.js').then(r=>r.text()).then(t=>FLOW_SRC=t).catch(()=>{}); fetch('ui.js').then(r=>r.text()).then(t=>UI_SRC=t).catch(()=>{});
const isScene=c=>{ const t=(c||'').trim(); return t.startsWith('{')&&t.includes('"steps"')&&t.includes('"nodes"'); };
/** Flow-scene JSON → engine page (inline engine so exports work offline; errors surface through the normal error hook). */
const BSL=String.fromCharCode(92);
function sceneDoc(c){ const data=JSON.stringify(c).split('<').join(BSL+'u003c'); const eng=FLOW_SRC?'<script>'+FLOW_SRC.split('</script').join('<'+BSL+'/script')+'</'+'script>':'<script src="'+location.origin+'/flow.js"></'+'script>';
  return '<div id="fs"></div>'+eng+'<script>(function(){var r=document.getElementById("fs");try{FlowScene.run(JSON.parse('+data+'),r)}catch(e){r.textContent="Scene problem: "+e.message;r.style.cssText="padding:14px;color:#ef4444;font:13px system-ui";setTimeout(function(){throw new Error("Scene: "+e.message)})}})()</'+'script>'; }
/** Visual-spec JSON ({"ui":1,...}) → page drawn by web/ui.js (inlined, like the flow engine). */
const isUi=c=>{ const t=(c||'').trim(); return t.startsWith('{')&&/"ui"s*:s*1/.test(t)&&t.includes('"blocks"'); };
function uiDoc(c){ const data=JSON.stringify(c).split('<').join(BSL+'u003c'); const eng=UI_SRC?'<script>'+UI_SRC.split('</script').join('<'+BSL+'/script')+'</'+'script>':'<script src="'+location.origin+'/ui.js"></'+'script>';
  return '<div id="uv"></div>'+eng+'<script>(function(){var r=document.getElementById("uv");try{UiSpec.run(JSON.parse('+data+'),r)}catch(e){r.textContent="Visual problem: "+e.message;r.style.cssText="padding:14px;color:#ef4444;font:13px system-ui";setTimeout(function(){throw new Error("Visual: "+e.message)})}})()</'+'script>'; }
const SNAP=`<script>addEventListener('message',e=>{const d=e.data;if(!d||!d.snap)return;try{const R=document.documentElement,w=Math.ceil(Math.max(R.scrollWidth,R.clientWidth)),h=Math.ceil(R.scrollHeight);const c=R.cloneNode(true),src=[...document.querySelectorAll('canvas')],dst=[...c.querySelectorAll('canvas')];src.forEach((cv,i)=>{try{const im=document.createElement('img');im.src=cv.toDataURL();im.setAttribute('style',cv.getAttribute('style')||'');im.style.width=cv.clientWidth+'px';im.style.height=cv.clientHeight+'px';dst[i].replaceWith(im)}catch(x){}});c.querySelectorAll('script').forEach(x=>x.remove());const st=document.createElement('style');st.textContent='*,*::before,*::after{animation-play-state:paused!important;transition:none!important}html,body{overflow:hidden!important}';(c.querySelector('head')||c).append(st);parent.postMessage({snapR:d.snap,html:new XMLSerializer().serializeToString(c),w,h},'*')}catch(err){parent.postMessage({snapR:d.snap,err:String(err)},'*')}});<\/script>`;
function frameDoc(c,k){ if(isScene(c)) c=sceneDoc(c); else if(isUi(c)) c=uiDoc(c); return `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>:root{color-scheme:light}body{margin:0;font:15px system-ui;color:#1b1f2a}</style>${k?`<script>addEventListener('error',e=>parent.postMessage({k:'${k}',err:(e.message||'Script error')+(e.lineno?' (line '+e.lineno+')':'')},'*'));addEventListener('unhandledrejection',e=>parent.postMessage({k:'${k}',err:'Unhandled promise: '+(e.reason&&e.reason.message||e.reason)},'*'))<\/script>`:''}${c.replace(/<!doctype[^>]*>/i,'')}${k?`<script>new ResizeObserver(()=>parent.postMessage({k:'${k}',h:document.documentElement.scrollHeight},'*')).observe(document.documentElement)<\/script>`:''}${SNAP}`; }
function vizBody(b){ const edit=canEdit(); const w=document.createElement('div'); w.className='viz m-'+(edit?(b._m||'prev'):'prev');
  const names={diagram:'◇ Diagram',html:'◧ HTML visual',anim:'✺ Animation'};
  const hd=document.createElement('div'); hd.className='hd'; hd.innerHTML=`<b>${names[b.type]}</b><span class="grow"></span>${b.type==='anim'&&edit?'<select><option value="">Presets…</option>'+Object.keys(PRESETS).map(k=>`<option>${esc(k)}</option>`).join('')+'</select>':''}${b.type!=='diagram'?'<button data-a="re" title="Replay">↻</button>':''}${edit?'<button data-m="edit">Code</button><button data-m="split">Split</button><button data-m="prev">View</button>':''}`;
  const split=document.createElement('div'); split.className='split'; const src=document.createElement('div'); src.className='vsrc'; const pv=document.createElement('div'); pv.className='pv'; split.append(src,pv);
  const ta=document.createElement('textarea'); ta.className='mono'; ta.value=b.content; ta.spellcheck=false; ta.readOnly=!edit; src.append(ta); w.append(hd);
  if(edit) w.append(vizPrompt(b)); const eb=document.createElement('div'); eb.className='verr'; eb.hidden=true; w.append(eb,split);
  let fr=null; const k=b.id+uid(); const draw=()=>{ if(b.type==='diagram'){ pv.innerHTML=renderDiagram(b.content); } else { if(!fr){ fr=document.createElement('iframe'); fr.setAttribute('sandbox','allow-scripts'); fr.style.height='160px'; frames[k]=fr; pv.innerHTML=''; pv.append(fr);} fr.srcdoc=frameDoc(b.content,k); } };
  let t; ta.oninput=()=>{ save(b,{content:ta.value}); autosize(ta); clearTimeout(t); t=setTimeout(draw,b.type==='diagram'?120:450); }; taKeys(ta);
  $$('[data-m]',hd).forEach(x=>{ x.classList.toggle('on',x.dataset.m===(edit?(b._m||'prev'):'prev')); x.onclick=()=>{ b._m=x.dataset.m; w.className='viz m-'+b._m; $$('[data-m]',hd).forEach(y=>y.classList.toggle('on',y===x)); autosize(ta); }; });
  const re=$('[data-a=re]',hd); if(re) re.onclick=draw; const sel=$('select',hd); if(sel) sel.onchange=()=>{ if(sel.value){ ta.value=PRESETS[sel.value]; ta.oninput(); draw(); sel.value=''; } };
  if(b.type!=='diagram') vizErr[k]=msg=>{ if(eb.dataset.busy) return; eb.hidden=false;
    const auto=edit&&(b._fix|0)>0;
    eb.innerHTML=`<span>⚠ ${esc(msg)}</span><span class="grow"></span>`+(edit?`<button>${auto?'✦ Auto-fixing…':'✦ Fix with AI'}</button>`:'');
    const fix=async()=>{ eb.dataset.busy=1; const bt=$('button',eb); if(bt){bt.disabled=true; bt.textContent='✦ Fixing…';}
      const r=await req({t:'ai.viz',page:curPage().id,bid:b.id,prompt:msg,mode:'fix'}); delete eb.dataset.busy;
      if(r.t==='error'){ toast(r.msg,true); if(bt){bt.disabled=false; bt.textContent='✦ Fix with AI';} } };
    if(edit) $('button',eb).onclick=()=>{ b._fix=1; fix(); };
    if(auto){ b._fix--; fix(); } };
  draw(); setTimeout(()=>autosize(ta)); return w; }

const VIZ_HINT={diagram:'Describe the flow… e.g. "user logs in, server checks token, then loads dashboard"',html:'Describe the visual… e.g. "pricing card with 3 tiers"',anim:'Describe the animation… e.g. "packets flowing client to server to database and back"'};
const VIZ_MOD={diagram:'Change it… e.g. "add a cache between API and DB"',html:'Change it… e.g. "make it dark and add a 4th tier"',anim:'Change it… e.g. "slower, and add a reply going back"'};
function isDefaultViz(b){ return !b.content.trim()||b.content===(DEF[b.type]&&DEF[b.type]())||Object.values(PRESETS).includes(b.content); }
function vizPrompt(b){ const bar=document.createElement('div'); bar.className='vprompt';
  const has=()=>!isDefaultViz(b);
  bar.innerHTML=`<span class="spark">✦</span><input maxlength="4000"><button class="go"></button><button class="alt" title="Ignore the current one and make a fresh one">New</button>`;
  const inp=$('input',bar), go=$('.go',bar), alt=$('.alt',bar);
  const paint=()=>{ const h=has(); inp.placeholder=h?VIZ_MOD[b.type]:VIZ_HINT[b.type]; go.textContent=h?'Modify':'Generate'; alt.style.display=h?'':'none'; };
  paint(); if(b.prompt) inp.title='Last prompt: '+b.prompt;
  const run=async mode=>{ const prompt=inp.value.trim(); if(!prompt){ inp.focus(); return; } const p=curPage();
    bar.classList.add('busy'); inp.disabled=go.disabled=alt.disabled=true; const was=go.textContent; go.textContent='Working…';
    b._fix=2; const r=await req({t:'ai.viz',page:p.id,bid:b.id,prompt,mode});
    bar.classList.remove('busy'); inp.disabled=go.disabled=alt.disabled=false; go.textContent=was;
    if(r.t==='error') return toast(r.msg,true);
    inp.value=''; paint(); if(r.offline) toast('Made offline from your words. Set OPENROUTER_API_KEY for full AI.'); };
  go.onclick=()=>run(has()?'modify':'new'); alt.onclick=()=>run('new');
  inp.onkeydown=e=>{ e.stopPropagation(); if(e.key==='Enter'){ e.preventDefault(); run(e.shiftKey||!has()?'new':'modify'); } };
  return bar; }
function toDataUrl(file){ return new Promise((res,rej)=>{ const r=new FileReader(); r.onerror=rej; r.onload=()=>{ if(file.type==='image/svg+xml'||file.type==='image/gif') return res(r.result); const im=new Image(); im.onerror=rej; im.onload=()=>{ const s=Math.min(1,1600/Math.max(im.width,im.height)); const c=document.createElement('canvas'); c.width=Math.round(im.width*s); c.height=Math.round(im.height*s); c.getContext('2d').drawImage(im,0,0,c.width,c.height); res(file.type==='image/png'&&file.size<350000?r.result:c.toDataURL('image/jpeg',.82)); }; im.src=r.result; }; r.readAsDataURL(file); }); }
async function imageFromFile(file,bid){ try{ const url=await toDataUrl(file); const p=curPage(); let b=bid&&findBlock(p,bid); if(b&&b.type==='image'){ save(b,{content:url}); fill($('.body',docBlock(b.id)),b); } else if(b&&b.type==='p'&&!b.content){ b.type='image'; save(b,{type:'image',content:url}); const el=docBlock(b.id); el.dataset.type='image'; fill($('.body',el),b); } else addBlock(bid,'image',url); }catch{ toast('Could not read image',true); } }
function imageBody(b){ const w=document.createElement('div'); w.className='imgb';
  if(b.content){ const i=document.createElement('img'); i.src=b.content; i.loading='lazy'; w.append(i); return w; }
  if(!canEdit()){ w.textContent='(empty image)'; return w; }
  w.innerHTML='<div class="drop"><button class="btn">Upload image</button><span>or</span><input placeholder="Paste image URL, press Enter"></div><input type="file" accept="image/*" hidden>';
  const f=$('input[type=file]',w); $('button',w).onclick=()=>f.click(); f.onchange=()=>f.files[0]&&imageFromFile(f.files[0],b.id);
  $('.drop input',w).onkeydown=e=>{ if(e.key==='Enter'&&e.target.value.trim()){ save(b,{content:e.target.value.trim()}); fill(w.parentNode,b); } }; return w; }
function embedBody(b){ const w=document.createElement('div'); w.className='embed'; const i=document.createElement('input'); i.placeholder='https://… paste a link'; i.value=b.content; i.readOnly=!canEdit(); const a=document.createElement('a'); a.target='_blank'; a.rel='noopener'; a.textContent='Open ↗';
  const up=()=>{ a.href=/^https?:/i.test(i.value)?i.value:'#'; a.style.display=i.value?'':'none'; }; i.oninput=()=>{save(b,{content:i.value});up();}; up(); w.append('🔗',i,a); return w; }

// ---------- block ops ----------
function addBlock(after,type='p',content,lang){ const p=curPage(); if(!p||!canEdit())return; content=content??(DEF[type]?DEF[type]():''); const b={id:uid(),type,content,ver:1}; if(lang) b.lang=lang;
  const i=after==null?p.blocks.length:after===''?0:p.blocks.findIndex(x=>x.id===after)+1; p.blocks.splice(i,0,b);
  const inCur=!isDeck(p)||!!slidesOf(p)[S.slide]?.blocks.includes(b); let el=null;
  if(inCur){ el=blockEl(b); if(after==='') $('#blocks').prepend(el); else if(after&&docBlock(after)) docBlock(after).after(el); else $('#blocks').append(el); } else thumbsLater();
  const m={t:'block.add',page:p.id,bid:b.id,type,content}; if(after!=null) m.after=after; if(lang) m.lang=lang; send(m);
  if(el) setTimeout(()=>{ focusBlock(b.id); el.scrollIntoView({block:'nearest'}); },0); return b; }
function turnInto(b,type){ const el=docBlock(b.id); const content=b.content||(DEF[type]&&['diagram','html','anim','todo'].includes(type)?DEF[type]():''); b.type=type; b.content=content; save(b,{type,content}); el.dataset.type=type; fill($('.body',el),b); setTimeout(()=>focusBlock(b.id),0); }
function delBlock(id,focusPrev){ const p=curPage(); const i=p.blocks.findIndex(b=>b.id===id); if(i<0)return; if(p.blocks.length===1){ const b=p.blocks[0]; b.type='p'; save(b,{type:'p',content:''}); fill($('.body',docBlock(id)),b); return; }
  const prev=p.blocks[i-1]||p.blocks[i+1]; p.blocks.splice(i,1); docBlock(id)?.remove(); send({t:'block.del',page:p.id,bid:id}); if(isDeck(p)){ if(!slidesOf(p)[S.slide]?.blocks.length) renderSlide(); else thumbsLater(); } if(focusPrev&&prev) setTimeout(()=>focusBlock(prev.id),0); }
function moveBlock(id,dir){ const p=curPage(); if(isDeck(p)) return moveInSlide(id,dir); const i=p.blocks.findIndex(b=>b.id===id), j=i+dir; if(j<0||j>=p.blocks.length)return; const [b]=p.blocks.splice(i,1); p.blocks.splice(j,0,b); const el=docBlock(id); dir<0?el.previousElementSibling?.before(el):el.nextElementSibling?.after(el); send({t:'block.mov',page:p.id,bid:id,after:j===0?'':p.blocks[j-1].id}); }
const TEXTY=['p','h1','h2','list','quote','callout','todo'];
function blockMenu(anchor,b){ const p=curPage(); const ai=a=>()=>send({t:'ai.block',page:p.id,bid:b.id,action:a});
  const items=[{l:'Turn into…',i:'↻',fn:()=>setTimeout(()=>typeMenu(anchor,t=>turnInto(b,t)),0)},{l:'Move up',i:'↑',fn:()=>moveBlock(b.id,-1)},{l:'Move down',i:'↓',fn:()=>moveBlock(b.id,1)},{l:'Duplicate',i:'⧉',fn:()=>addBlock(b.id,b.type,b.content,b.lang)},'-'];
  if(TEXTY.includes(b.type)&&b.type!=='todo') items.push({l:'Improve writing',i:'✦',fn:ai('improve')});
  items.push({l:'Make diagram',i:'✦',fn:ai('diagram')},{l:'Make visual',i:'✦',fn:ai('visual')},{l:'Summarize page',i:'✦',fn:ai('summarize')});
  if(b.type==='code') items.push({l:'Explain code',i:'✦',fn:ai('explain')});
  items.push('-',{l:'Delete',i:'🗑',fn:()=>delBlock(b.id)}); showMenu(anchor,items); }
function typeMenu(anchor,cb,cmds){ const it=TYPES.map(t=>({l:t[1],i:t[2],fn:()=>cb(t[0])}));
  if(cmds) it.push('-',{l:'Write page with AI',i:'✦',fn:()=>openPalette('/write ')},{l:'Make slides with AI',i:'🎞',fn:()=>openPalette('/slides ')},{l:'Pin GitHub code',i:'📌',fn:()=>openPalette('/file ')},{l:'Pin GitHub commit',i:'📌',fn:()=>openPalette('/commit ')},{l:'All commands…',i:'/',fn:()=>openPalette('/')});
  showMenu(anchor,it); }

// ---------- menu ----------
function showMenu(anchor,items){ const m=$('#menu'); m.innerHTML=''; items.forEach(it=>{ if(it==='-'){m.append(document.createElement('hr'));return;} const b=document.createElement('button'); b.innerHTML=`<span style="width:22px;text-align:center">${esc(it.i||'')}</span><span>${esc(it.l)}</span>${it.s?`<small>${esc(it.s)}</small>`:''}`; b.onclick=()=>{hideMenu();it.fn&&it.fn();}; m.append(b); });
  m.classList.remove('hidden'); const r=anchor.getBoundingClientRect(); const w=m.offsetWidth,h=m.offsetHeight; m.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px'; m.style.top=(r.bottom+h+8>innerHeight?Math.max(8,r.top-h-4):r.bottom+4)+'px'; }
function hideMenu(){ $('#menu').classList.add('hidden'); }
document.addEventListener('mousedown',e=>{ if(!e.target.closest('#menu')) hideMenu(); },true); document.addEventListener('keydown',e=>{ if(e.key==='Escape') hideMenu(); });
document.addEventListener('scroll',hideMenu,true);

// drop / paste files onto the page
$('#main').addEventListener('dragover',e=>e.preventDefault());
$('#main').addEventListener('drop',async e=>{ e.preventDefault(); if(!canEdit()) return toast('You have view-only access',true); const at=dropAnchor(e); for(const f of e.dataTransfer.files) await handleFile(f,at); });
document.addEventListener('paste',e=>{ if(e.target.closest('.ed,input,textarea')) return; const fs=[...(e.clipboardData?.files||[])]; if(fs.length&&canEdit()){ e.preventDefault(); fs.forEach(f=>handleFile(f)); } });
function dropAnchor(e){ const el=e.target.closest?.('.blk'); return el?.dataset.id||null; }
const TEXTISH=/\.(md|markdown|txt|json|csv|js|ts|jsx|tsx|java|c|h|cpp|py|go|rs|html|css|ya?ml|xml|sql|sh|kt|swift|rb|php)$/i;
async function handleFile(f,after){ const p=curPage(); if(!p) return toast('Open a page first',true); after=after??visibleTail();
  if(f.type.startsWith('image/')&&f.size<8e6) return imageFromFile(f,after);
  if(/\.(md|markdown)$/i.test(f.name)){ send({t:'page.create',md:await f.text(),icon:'📝'}); return toast('Imported '+f.name+' as a page'); }
  const info=await uploadFile(f); if(!info) return; addBlock(after,'file',JSON.stringify(info));
  if(TEXTISH.test(f.name)&&f.size<2e6){ send({t:'source.add',kind:'text',title:f.name,text:await f.text()}); toast('Also indexed for AI search: '+f.name); } }
function visibleTail(){ const p=curPage(); if(!p) return null; if(isDeck(p)){ const sl=slidesOf(p)[S.slide]; return sl?.blocks.at(-1)?.id??sl?.prev?.id??''; } return p.blocks.at(-1)?.id??null; }
async function uploadFile(f){ if(f.size>25*1024*1024){ toast(f.name+' is over 25 MB',true); return null; }
  toast('Uploading '+f.name+'…');
  try{ const r=await fetch('/upload',{method:'POST',headers:{'x-token':localStorage.bt||'','x-name':encodeURIComponent(f.name)},body:f}); const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||('HTTP '+r.status)); return {url:j.url,name:f.name,size:f.size,type:f.type||''}; }
  catch(err){ toast('Upload failed: '+err.message,true); return null; } }
function pickUpload(after){ if(!canEdit()) return toast('You have view-only access',true); const i=document.createElement('input'); i.type='file'; i.multiple=true; i.onchange=async()=>{ let at=after??visibleTail(); for(const f of i.files){ await handleFile(f,at); at=visibleTail(); } }; i.click(); }
const fmtSize=n=>n>1e6?(n/1e6).toFixed(1)+' MB':n>1e3?Math.round(n/1e3)+' KB':n+' B';
function fileBody(b){ const w=document.createElement('div'); w.className='fileb'; let f={}; try{ f=JSON.parse(b.content||'{}'); }catch{}
  if(!f.url){ if(!canEdit()){ w.textContent='(empty file)'; return w; }
    w.innerHTML='<div class="drop"><button class="btn">📎 Upload file</button><span>or drop any file here: PDF, video, audio, docs, zip… (max 25 MB)</span><input type="file" hidden></div>';
    const inp=$('input',w); $('button',w).onclick=()=>inp.click();
    inp.onchange=async()=>{ const x=inp.files[0]; if(!x) return; const info=await uploadFile(x); if(info){ save(b,{content:JSON.stringify(info)}); fill(w.parentNode,b); } };
    w.ondragover=e=>{e.preventDefault(); w.classList.add('over');}; w.ondragleave=()=>w.classList.remove('over');
    w.ondrop=async e=>{ e.preventDefault(); e.stopPropagation(); w.classList.remove('over'); const x=e.dataTransfer.files[0]; if(!x) return; const info=await uploadFile(x); if(info){ save(b,{content:JSON.stringify(info)}); fill(w.parentNode,b); } };
    return w; }
  const t=f.type||'', ext=(f.name||'').split('.').pop().toLowerCase(), ic=t.startsWith('video/')?'🎬':t.startsWith('audio/')?'🎵':ext==='pdf'?'📕':/^(docx?|odt|rtf)$/.test(ext)?'📝':/^(xlsx?|csv|ods)$/.test(ext)?'📊':/^(pptx?|key|odp)$/.test(ext)?'📽':/^(zip|rar|7z|gz|tar)$/.test(ext)?'🗜':'📎';
  w.innerHTML=`<div class="fhead"><span class="fic">${ic}</span><div class="fmeta"><b>${esc(f.name||'file')}</b><span>${fmtSize(f.size||0)}</span></div><span class="grow"></span><a class="btn" href="${esc(f.url)}" target="_blank" rel="noopener">Open</a><a class="btn" href="${esc(f.url)}" download="${esc(f.name||'file')}">Download</a></div>`;
  let pv='';
  if(ext==='pdf') pv=`<iframe src="${esc(f.url)}" title="${esc(f.name)}" loading="lazy"></iframe>`;
  else if(t.startsWith('video/')) pv=`<video src="${esc(f.url)}" controls preload="metadata"></video>`;
  else if(t.startsWith('audio/')) pv=`<audio src="${esc(f.url)}" controls preload="metadata"></audio>`;
  else if(t.startsWith('image/')) pv=`<img src="${esc(f.url)}" alt="${esc(f.name)}" loading="lazy">`;
  if(pv) w.insertAdjacentHTML('beforeend','<div class="fprev">'+pv+'</div>');
  return w; }

/** Always-visible "add block" bar at the end of pages and slides. */
const QUICK=[['p','Text','¶'],['h2','Heading','H'],['list','List','•'],['todo','Tasks','☑'],['image','Image','🖼'],['file','Upload','📎'],['code','Code','</>'],['diagram','Diagram','◇'],['anim','Animation','✺'],['html','Visual','◧']];
function quickAdd(afterFn){ const bar=document.createElement('div'); bar.className='quickadd';
  bar.innerHTML='<span class="qa-l">＋ Add</span>'+QUICK.map(q=>`<button data-t="${q[0]}" title="Add ${q[1]}"><i>${q[2]}</i>${q[1]}</button>`).join('')+'<button data-t="more" title="All block types">More…</button>';
  bar.onclick=e=>{ const bt=e.target.closest('button'); if(!bt) return; const t=bt.dataset.t, after=afterFn();
    if(t==='more') return typeMenu(bt,x=>x==='file'?pickUpload(after):addAndFocus(after,x));
    if(t==='file') return pickUpload(after);
    addAndFocus(after,t); };
  return bar; }
function addAndFocus(after,t){ const b=addBlock(after,t); if(b) setTimeout(()=>{ focusBlock(b.id); docBlock(b.id)?.scrollIntoView({block:'nearest',behavior:'smooth'}); },30); }

// ---------- drawer ----------
function tab(n){ $$('.tabs [data-tab]').forEach(b=>b.classList.toggle('on',b.dataset.tab===n)); $$('.tab').forEach(t=>t.classList.add('hidden')); $('#tab-'+n).classList.remove('hidden'); }
$$('.tabs [data-tab]').forEach(b=>b.onclick=()=>tab(b.dataset.tab));
function md(s){ const lines=esc(s).split('\n'); let h='',inl=false; lines.forEach(l=>{ const m=/^\s*[-*] (.*)$/.exec(l); if(m){ if(!inl){h+='<ul>';inl=true;} h+='<li>'+mi(m[1])+'</li>'; } else { if(inl){h+='</ul>';inl=false;} if(l.trim()) h+='<p style="margin:4px 0">'+mi(l)+'</p>'; } }); if(inl) h+='</ul>'; return h; }
function mi(s){ return s.replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>').replace(/_([^_]+)_/g,'<i>$1</i>'); }
function msg(cls,html){ const d=document.createElement('div'); d.className='msg '+cls; d.innerHTML=html; $('#chat').append(d); d.scrollIntoView({block:'end'}); return d; }
$('#askIn').addEventListener('input',e=>{e.target.style.height='auto';e.target.style.height=Math.min(140,e.target.scrollHeight)+'px';});
$('#askIn').addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('#askForm').requestSubmit();} });
$('#askForm').onsubmit=async e=>{ e.preventDefault(); const q=$('#askIn').value.trim(); if(!q)return; $('#askIn').value=''; msg('u',esc(q)); const w=msg('a','<i>Searching your book…</i>'); const r=await req({t:'ask',q});
  if(r.t==='error'){ w.innerHTML='⚠ '+esc(r.msg); return; }
  w.innerHTML=md(r.text).replace(/\[(\d+)\]/g,'<sup>[$1]</sup>')+(r.cites.length?'<div class="cites">'+r.cites.map(citeHtml).join('')+'</div>':''); $$('.pin',w).forEach(b=>b.onclick=()=>ghInsert('file',b.dataset.spec)); w.scrollIntoView({block:'end'}); };
$('#btnWrite').onclick=async()=>{ const q=$('#askIn').value.trim(); if(!q) return toast('Describe the page first, then press ✦ Write page'); if(!canEdit()) return toast('Read-only access',true); $('#askIn').value=''; msg('u','✦ Write page: '+esc(q)); const w=msg('a','<i>Writing…</i>'); const r=await req({t:'ai.page',prompt:q}); w.innerHTML=r.t==='error'?'⚠ '+esc(r.msg):'Page created ✓'; };

// sources
const KIND={text:'📝',link:'🌐',github:'🐙',local:'📁',composio:'🔌'};
function drawSources(){ const box=$('#srcList'); if(!box||!S.book)return; box.innerHTML=S.book.sources.length?'':'<div class="hint">No sources yet. Add files, links, GitHub, a local folder or a Composio app — then ask questions in the Ask tab.</div>';
  S.book.sources.forEach(s=>{ const d=document.createElement('div'); d.className='src'; d.innerHTML=`<span>${KIND[s.kind]||'📄'}</span><div class="m"><b>${esc(s.title)}</b><i>${s.files} file${s.files===1?'':'s'} · ${Math.round(s.bytes/1024)} KB · ${esc(s.by||'')}</i></div>${s.kind!=='text'&&canEdit()?'<button title="Re-sync">↻</button>':''}${canEdit()?'<button title="Remove">🗑</button>':''}`;
    const [b1,b2]=$$('button',d); if(s.kind!=='text'&&canEdit()){ b1.onclick=async()=>{ const r=await req({t:'source.sync',source:s.id}); toast(r.t==='error'?r.msg:'Synced',r.t==='error'); }; } (b2||b1)&&((b2||b1).onclick=async()=>{ if(await sure('Remove this source?',{msg:'The AI stops using it for answers.',ok:'Remove',danger:true})) send({t:'source.del',source:s.id}); }); box.append(d); }); }
const COMP=[['GitHub · repo issues','GITHUB_LIST_REPOSITORY_ISSUES','{"owner":"","repo":""}'],['Notion · search','NOTION_SEARCH_NOTION_PAGE','{"query":""}'],['Google Drive · list files','GOOGLEDRIVE_LIST_FILES','{}'],['Slack · channel history','SLACK_FETCH_CONVERSATION_HISTORY','{"channel":""}'],['Gmail · recent emails','GMAIL_FETCH_EMAILS','{"max_results":20}']];
function srcForm(){ const k=$('#srcKind').value, f=$('#srcForm'); const go=(t=>`<button class="btn pri" id="srcGo">${t}</button>`);
  if(k==='file') f.innerHTML=`<input type="file" id="fFiles" multiple><input id="fTitle" placeholder="…or paste a note: title"><textarea id="fText" rows="4" placeholder="note text"></textarea>${go('Add')}`;
  if(k==='link') f.innerHTML=`<input id="fUrl" placeholder="https://docs.example.com/page">${go('Fetch & index')}`;
  if(k==='github') f.innerHTML=`<input id="fRepo" placeholder="owner/repo or github URL"><input id="fBranch" placeholder="branch (default: repo default)"><input id="fGpath" placeholder="only this folder/path (optional), e.g. src/net"><label class="hint"><input type="checkbox" id="fCommits" style="width:auto" checked> include commit log (ask “what changed?”)</label><input id="fTok" type="password" placeholder="token for private repos (not stored)"><div class="hint">Public repos work without a token (server env GITHUB_TOKEN also works).</div>${go('Index repo')}`;
  if(k==='local') f.innerHTML=`<input id="fPath" placeholder="/path/to/project (on the BASE server)"><div class="hint">Reads text &amp; code files from the machine running BASE. Owner only.</div>${go('Index folder')}`;
  if(k==='composio') f.innerHTML=`<select id="fPre"><option value="">Preset…</option>${COMP.map((c,i)=>`<option value="${i}">${esc(c[0])}</option>`).join('')}</select><input id="fTool" placeholder="TOOL_SLUG"><textarea id="fArgs" rows="3" placeholder='{"arguments":"json"}'>{}</textarea><input id="fCt" placeholder="source title (optional)"><div class="hint">${S.composio?'Pulls data from any app connected in your Composio account.':'⚠ Set COMPOSIO_API_KEY on the server first.'} Tool slugs &amp; args: see your Composio dashboard.</div>${go('Fetch from app')}`;
  $('#srcGo').onclick=async()=>{ const b=$('#srcGo'); b.disabled=true; try{
    if(k==='file'){ const fs=[...$('#fFiles').files]; for(const x of fs){ if(!(TEXTISH.test(x.name)||x.type.startsWith('text/'))){ toast(x.name+': only text/code files can be AI-indexed. Use 📎 Upload on a page to attach it.',true); continue; } await req({t:'source.add',kind:'text',title:x.name,text:await x.text()}); } if($('#fText').value.trim()) await req({t:'source.add',kind:'text',title:$('#fTitle').value||'Note',text:$('#fText').value}); toast('Added'); srcForm(); return; }
    let m={t:'source.add',kind:k};
    if(k==='link') m.url=$('#fUrl').value; if(k==='github'){m.repo=$('#fRepo').value;m.branch=$('#fBranch').value;m.token=$('#fTok').value;m.path=$('#fGpath').value;m.commits=$('#fCommits').checked;} if(k==='local') m.path=$('#fPath').value;
    if(k==='composio'){ m.tool=$('#fTool').value; m.args=$('#fArgs').value; m.title=$('#fCt').value||m.tool; }
    const r=await req(m); toast(r.t==='error'?r.msg:'Source added',r.t==='error'); if(r.t!=='error') srcForm(); } finally{ b.disabled=false; } };
  const pre=$('#fPre'); if(pre) pre.onchange=()=>{ const c=COMP[pre.value]; if(c){ $('#fTool').value=c[1]; $('#fArgs').value=c[2]; } }; }
$('#srcKind').onchange=srcForm; srcForm();

function drawTeam(){ const b=S.book; if(!b)return; const box=$('#teamBox'); box.innerHTML=`<div class="hint">Invite code — click to copy</div><div class="code-chip" id="code">${esc(b.code)}</div><h4 style="margin:16px 0 4px">Members</h4>`;
  $('#code').onclick=()=>{navigator.clipboard?.writeText(b.code);toast('Code copied');};
  b.members.forEach(m=>{ const d=document.createElement('div'); d.className='mem'; const on=S.users.some(u=>u.id===m.id); d.innerHTML=`<div class="av" style="background:${S.hue(m.hue)}">${esc(m.name.slice(0,1).toUpperCase())}</div><span>${esc(m.name)}${m.id===S.me.id?' (you)':''}${on?' ●':''}</span>`;
    if(b.role==='owner'&&m.role!=='owner'){ const s=document.createElement('select'); s.innerHTML='<option>editor</option><option>viewer</option>'; s.value=m.role; s.onchange=()=>send({t:'role.set',user:m.id,role:s.value}); d.append(s); } else d.append(m.role); box.append(d); }); }

// ---------- present / export ----------
function sBlock(b){ const c=b.content||''; switch(b.type){
  case 'h1': return `<h1>${inline(c)}</h1>`; case 'h2': return `<h2>${inline(c)}</h2>`; case 'p': return `<p class="ph">${inline(c)}</p>`;
  case 'list': return `<ul class="ph">${c.split('\n').filter(x=>x.trim()).map(x=>`<li>${inline(x)}</li>`).join('')}</ul>`;
  case 'todo': return `<div class="ph">${c.split('\n').map(l=>{const m=/^\[([ xX])\]\s?(.*)$/.exec(l)||[0,' ',l]; return `<div><input type=checkbox disabled ${m[1]!==' '?'checked':''}> ${inline(m[2])}</div>`;}).join('')}</div>`;
  case 'quote': return `<div class="ph quote">${inline(c)}</div>`; case 'callout': return `<div class="ph callout">💡 ${inline(c)}</div>`;
  case 'code': return `<pre class="ph"><code>${esc(c)}</code></pre>`; case 'image': return c?`<p class="ph"><img src="${esc(c)}" alt=""></p>`:'';
  case 'html': case 'anim': { const k='v'+uid(); return `<div class="ph iframe-wrap"><iframe sandbox="allow-scripts" data-k="${k}" srcdoc="${esc(frameDoc(c,k))}" style="height:320px" title="${b.type==='anim'?'Animation':'Visual'}"></iframe></div>`; }
  case 'file': return typeof fileHtml==='function'?fileHtml(b):''; case 'gh': return `<div class="ph gh">${ghHtml(c)}</div>`; case 'diagram': return `<div class="ph">${renderDiagram(c)}</div>`; case 'embed': return /^https?:/i.test(c)?`<p class="ph"><a href="${esc(c)}" target="_blank" rel="noopener">${esc(c)}</a></p>`:''; case 'divider': return '<hr class="div">'; default: return ''; } }
function present(p,start){ p=p||curPage(); if(!p)return; let slides=[];
  if(p.kind==='deck'){ slides=slidesOf(p).filter(x=>x.blocks.length).map(x=>({html:x.blocks.map(sBlock),blocks:x.blocks})); }
  else { let cur={html:[`<h1>${esc(p.icon||'')} ${esc(p.title)}</h1>`],blocks:[]}; p.blocks.forEach(b=>{ if(b.type==='h1'||b.type==='h2'||b.type==='divider'){ if(cur.html.length) slides.push(cur); cur={html:b.type==='divider'?[]:[sBlock(b)],blocks:b.type==='divider'?[]:[b]}; } else { cur.html.push(sBlock(b)); cur.blocks.push(b); } }); if(cur.html.length) slides.push(cur); }
  if(!slides.length) return toast('Nothing to present');
  // a "title" slide: one heading plus at most two short text lines → centred, larger
  const isTitle=(sl,n)=>{ const bl=sl.blocks; if(!bl.length) return n===0&&p.kind!=='deck'; const h=bl.filter(b=>b.type==='h1'||b.type==='h2'), rest=bl.filter(b=>!(b.type==='h1'||b.type==='h2')); return h.length===1&&h[0].type==='h1'&&rest.length<=2&&rest.every(b=>b.type==='p'&&(b.content||'').length<140); };
  const el=$('#pres'); let i=0; el.classList.remove('hidden');
  el.innerHTML=`<div class="pmeta">${esc(p.title)}</div><div class="stage"><div class="slide"></div></div><div class="bar"><button class="ic" id="pPrev" title="Previous (←)">←</button><div class="prog"><i></i></div><span id="pNum"></span><button class="ic" id="pNext" title="Next (→)">→</button><button class="ic" id="pFull" title="Full screen (F)">⛶</button><button class="ic" id="pX" title="Exit (Esc)">✕</button></div>`;
  const stage=$('.stage',el), sl=$('.slide',el);
  // scale the slide down (never up) so tall content always fits on one screen
  let fitRaf=0; const fit=()=>{ cancelAnimationFrame(fitRaf); fitRaf=requestAnimationFrame(()=>{ const cs=getComputedStyle(stage), avail=stage.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom); const z=parseFloat(sl.style.zoom)||1, h=sl.getBoundingClientRect().height/z; const want=Math.max(.45,Math.min(1,avail/Math.max(1,h))); if(Math.abs(want-z)>.02) sl.style.zoom=want; }); };
  const ro=new ResizeObserver(fit); ro.observe(sl); ro.observe(stage);
  const show=n=>{ i=Math.max(0,Math.min(slides.length-1,n)); Object.keys(frames).forEach(k=>{ if(k[0]==='v'&&!document.body.contains(frames[k])) delete frames[k]; });
    sl.style.zoom=1; sl.className='slide'+(isTitle(slides[i],i)?' title':''); sl.innerHTML=slides[i].html.join('');
    $$('iframe[data-k]',sl).forEach(f=>frames[f.dataset.k]=f);
    sl.style.animation='none'; void sl.offsetWidth; sl.style.animation='';
    $('.prog i',el).style.width=((i+1)/slides.length*100)+'%'; $('#pNum',el).textContent=(i+1)+' / '+slides.length; fit(); };
  const close=()=>{ ro.disconnect(); el.classList.add('hidden'); el.innerHTML=''; document.removeEventListener('keydown',key); if(document.fullscreenElement) document.exitFullscreen(); };
  const key=e=>{ if(e.target.closest&&e.target.closest('input,textarea,[contenteditable=true]')) return; if(e.key==='Escape')close(); else if(['ArrowRight','PageDown',' ','Enter'].includes(e.key)){e.preventDefault();show(i+1);} else if(['ArrowLeft','PageUp','Backspace'].includes(e.key)){e.preventDefault();show(i-1);} else if(e.key==='Home') show(0); else if(e.key==='End') show(slides.length-1); else if(e.key==='f') el.requestFullscreen?.(); };
  document.addEventListener('keydown',key); $('#pPrev').onclick=()=>show(i-1); $('#pNext').onclick=()=>show(i+1); $('#pX').onclick=close; $('#pFull').onclick=()=>el.requestFullscreen?.();
  let sx=0; el.ontouchstart=e=>sx=e.touches[0].clientX; el.ontouchend=e=>{ const d=e.changedTouches[0].clientX-sx; if(Math.abs(d)>60) show(i+(d<0?1:-1)); }; show(start||0); }
$('#btnPresent').onclick=()=>present();
function download(name,type,text){ const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type})); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000); }
async function exportHtml(p){ p=p||curPage(); if(!p)return; const css=await (await fetch('app.css')).text(); const body=`<main class="doc"><h1 style="font-size:38px">${esc(p.icon||'')} ${esc(p.title)}</h1>${p.blocks.map(sBlock).join('')}</main>`; download((p.title||'page').replace(/[^\w\-]+/g,'_')+'.html','text/html',`<!doctype html><html data-theme="${document.documentElement.dataset.theme}"><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${esc(p.title)}</title><style>${css}body{height:auto}.ph iframe{height:320px}</style></head><body>${body}</body></html>`); }
function toMdText(p){ const out=[`# ${p.title}`,'']; p.blocks.forEach(b=>{ const c=b.content||''; switch(b.type){ case 'h1': out.push('# '+c); break; case 'h2': out.push('## '+c); break; case 'list': c.split('\n').filter(Boolean).forEach(x=>out.push('- '+x)); break;
  case 'todo': c.split('\n').forEach(x=>out.push('- '+x)); break; case 'quote': out.push(c.split('\n').map(x=>'> '+x).join('\n')); break; case 'callout': out.push('> [!note] '+c); break; case 'code': out.push('```'+(b.lang||'')+'\n'+c+'\n```'); break;
  case 'diagram': case 'html': case 'anim': out.push('```'+b.type+'\n'+c+'\n```'); break; case 'image': out.push(`![](${c})`); break; case 'file': { let f={}; try{f=JSON.parse(c)}catch{} if(f.url) out.push(`[📎 ${f.name||'file'}](${location.origin+f.url})`); break; } case 'embed': out.push(c); break; case 'divider': out.push('---'); break; default: out.push(c); } out.push(''); }); return out.join('\n'); }
function exportMd(p){ p=p||curPage(); if(p) download((p.title||'page').replace(/[^\w\-]+/g,'_')+'.md','text/markdown',toMdText(p)); }
const exportItems=p=>[{l:'PDF',i:'📄',fn:()=>exportPdf(p)},{l:'PowerPoint (.pptx)',i:'📊',fn:()=>exportPptx(p)},{l:'Standalone HTML',i:'⤓',fn:()=>exportHtml(p)},{l:'Markdown',i:'⤓',fn:()=>exportMd(p)}];
$('#btnExport').onclick=e=>{ if(!curPage()) return toast('Open a page first',true); showMenu(e.currentTarget,exportItems()); };


// ================= auth =================
let authMode='login';
$$('.seg button').forEach(b=>b.onclick=()=>{ authMode=b.dataset.m; $$('.seg button').forEach(x=>x.classList.toggle('on',x===b)); $('#aNameL').classList.toggle('hidden',authMode!=='register'); $('#aTitle').textContent=authMode==='login'?'Welcome back':'Create your account'; $('#aSub').textContent=authMode==='login'?'Sign in to open your team books.':'Start a team book in under a minute.'; $('#aGo').textContent=authMode==='login'?'Sign in':'Create account'; $('#aPass').autocomplete=authMode==='login'?'current-password':'new-password'; $('#aErr').textContent=''; });
$('#loginForm').onsubmit=async e=>{ e.preventDefault(); $('#aErr').textContent=''; const email=$('#aEmail').value.trim(), password=$('#aPass').value; $('#aGo').disabled=true;
  const r=await req(authMode==='login'?{t:'auth.login',email,password}:{t:'auth.register',email,name:$('#aName').value.trim(),password}); $('#aGo').disabled=false; if(r.t==='error') $('#aErr').textContent=r.msg; else $('#aPass').value=''; };
$('#guestBtn').onclick=async()=>{ const n=await ask('Guest name',{msg:'Dev mode only.',ok:'Continue'}); if(n) send({t:'hello',name:n}); };
let clerkBusy=false;
async function clerkLogin(){ const pk=S.cfg.clerk, dom=S.cfg.clerkDomain; if(!pk||!dom) throw new Error('Clerk not configured');
  if(!window.Clerk) await new Promise((res,rej)=>{ const sc=document.createElement('script'); sc.async=true; sc.crossOrigin='anonymous'; sc.setAttribute('data-clerk-publishable-key',pk); sc.src=`https://${dom}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`; sc.onload=res; sc.onerror=()=>rej(new Error('could not load Clerk')); document.head.append(sc); });
  await window.Clerk.load();
  const go=async()=>{ if(clerkBusy) return; clerkBusy=true; try{ const jwt=await window.Clerk.session.getToken(); const r=await req({t:'auth.clerk',jwt}); if(r.t==='error') $('#aErr').textContent=r.msg; } finally{ clerkBusy=false; } };
  if(window.Clerk.user&&window.Clerk.session) return go();
  window.Clerk.addListener(({session})=>{ if(session) go(); }); window.Clerk.openSignIn({}); }
$('#clerkBtn').onclick=()=>clerkLogin().catch(e=>$('#aErr').textContent=e.message);
function drawMe(){ const b=$('#btnMe'); if(!S.me) return; b.textContent=S.me.name.slice(0,1).toUpperCase(); let h=0; for(const c of S.me.id) h=(h*31+c.charCodeAt(0))%360; b.style.background=S.hue(h); }
$('#btnMe').onclick=e=>showMenu(e.currentTarget,[{l:S.me.name+(S.me.email?'  ·  '+S.me.email:''),i:'👤'},'-',{l:'Theme…',i:'◐',fn:()=>setTimeout(()=>$('#btnTheme').click(),0)},{l:'User manual',i:'?',fn:()=>open('/manual.html','_blank','noopener')},{l:'Log out',i:'⎋',fn:logout}]);
async function logout(){ await req({t:'auth.logout'}); localStorage.removeItem('bt'); try{ window.Clerk?.signOut?.(); }catch{} S.book=null; S.me=null; $('#app').classList.add('hidden'); showLogin(); }

// ================= themes =================
const THEMES=[['auto','Auto (system)','🖥'],['light','Light','☀️'],['dark','Dark','🌙'],['midnight','Midnight','🌌'],['ink','Ink (OLED)','⚫'],['forest','Forest','🌲'],['rose','Rose','🌸'],['sunset','Sunset','🌅']];
function applyTheme(){ const t=localStorage.theme||'auto'; document.documentElement.dataset.theme=t==='auto'?(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'):t; }
function setTheme(n){ n=String(n||'').toLowerCase().trim(); const t=THEMES.find(x=>x[0]===n)||THEMES.find(x=>n&&x[1].toLowerCase().startsWith(n)); if(!t) return toast('themes: '+THEMES.map(x=>x[0]).join(', '),true); localStorage.theme=t[0]; applyTheme(); toast('Theme: '+t[1]); }
try{ matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>{ if((localStorage.theme||'auto')==='auto') applyTheme(); }); }catch{}
$('#btnTheme').onclick=e=>showMenu(e.currentTarget,THEMES.map(t=>({l:t[1],i:t[0]===(localStorage.theme||'auto')?'✓':t[2],fn:()=>setTheme(t[0])})));

// ================= commands + palette =================
const slideIdxNonEmpty=()=>{ const p=curPage(); return isDeck(p)?slidesOf(p).slice(0,S.slide).filter(x=>x.blocks.length).length:0; };
function askDrawer(q){ $('#app').classList.add('drw'); tab('ask'); $('#askIn').value=q||''; if(q) $('#askForm').requestSubmit(); else $('#askIn').focus(); }
async function runAi(m){ const r=await req(m); if(r.t==='error') toast(r.msg,true); return r; }
function aiOn(action){ const p=curPage(); if(!p) return; const f=document.activeElement?.closest?.('.blk'); const id=f?.dataset.id||p.blocks.at(-1)?.id; if(!id) return; send({t:'ai.block',page:p.id,bid:id,action}); }
async function addSrc(m){ toast('Indexing…'); const r=await req({t:'source.add',...m}); toast(r.t==='error'?r.msg:'Source added',r.t==='error'); }
async function ghInsert(kind,spec,after){ if(!canEdit()) return toast('Read-only access',true); if(!String(spec||'').trim()) return toast('Give a repo spec — see /help',true); const p=curPage(); if(!p) return; toast('Fetching from GitHub…');
  const r=await req({t:'gh.resolve',kind,spec,token:localStorage.ghTok||undefined}); if(r.t==='error') return toast(r.msg,true); addBlock(after??p.blocks.at(-1)?.id,'gh',r.content); }
const CMDS=[
 {c:'write',a:'<topic>',d:'AI writes a new page from your sources',run:a=>runAi({t:'ai.page',prompt:a})},
 {c:'slides',a:'[topic]',d:'AI builds a slide deck (no topic = from this page)',run:a=>runAi({t:'ai.deck',prompt:a||undefined,page:a?undefined:S.pid})},
 {c:'deck',a:'[title]',d:'New empty collaborative deck',run:a=>send({t:'page.create',kind:'deck',title:a||'Untitled deck'})},
 {c:'slide',a:'<topic>',d:'AI adds a slide after the current one (deck)',run:a=>aiSlide(a)},
 {c:'new',a:'[title]',d:'New blank page',run:a=>send({t:'page.create',title:a||'Untitled',md:''})},
 {c:'ask',a:'<question>',d:'Ask your sources (RAG)',run:a=>askDrawer(a)},
 {c:'summarize',d:'AI summary callout for this page',run:()=>aiOn('summarize')},
 {c:'diagram',d:'AI diagram from focused block / page',run:()=>aiOn('diagram')},
 {c:'visual',d:'AI HTML visual from focused block / page',run:()=>aiOn('visual')},
 {c:'improve',d:'AI rewrite the focused block',run:()=>aiOn('improve')},
 {c:'file',a:'<owner/repo path#L10-L40 | GitHub URL>',d:'Pin GitHub code lines',run:a=>ghInsert('file',a)},
 {c:'commit',a:'<owner/repo@sha | commit URL>',d:'Pin a GitHub commit',run:a=>ghInsert('commit',a)},
 {c:'commits',a:'<owner/repo[@branch] [path]>',d:'Pin recent commits (optionally for one path)',run:a=>ghInsert('log',a)},
 {c:'github',a:'<owner/repo> [folder]',d:'Index a repo (+commit log) as a source',run:a=>{ const [repo,...r]=a.split(/\s+/); addSrc({kind:'github',repo,path:r.join(' '),commits:true,token:localStorage.ghTok||undefined}); }},
 {c:'ghtoken',a:'<token>',d:'Save a GitHub token in this browser (private repos)',run:a=>{ localStorage.ghTok=a; toast('Token saved locally'); }},
 {c:'source',a:'<url>',d:'Index a web link',run:a=>addSrc({kind:'link',url:a})},
 {c:'theme',a:'<name>',d:'auto · light · dark · midnight · ink · forest · rose · sunset',run:a=>setTheme(a)},
 {c:'present',d:'Present this page / deck',run:()=>present(curPage(),slideIdxNonEmpty())},
 {c:'export',a:'[pdf|pptx|html|md]',d:'Export this page',run:a=>a==='md'?exportMd():a==='html'?exportHtml():a==='pptx'||a==='ppt'?exportPptx():exportPdf()},
 {c:'pdf',d:'Export this page as PDF',run:()=>exportPdf()},
 {c:'pptx',d:'Export this page as PowerPoint',run:()=>exportPptx()},
 {c:'upload',d:'Upload a file (PDF, video, doc, image…)',run:()=>pickUpload()},
 {c:'invite',d:'Show the invite code',run:()=>{ $('#app').classList.add('drw'); tab('team'); toast('Code: '+S.book.code); }},
 {c:'manual',d:'Open the user manual',run:()=>open('/manual.html','_blank','noopener')},
 {c:'logout',d:'Sign out',run:()=>logout()},
 {c:'help',d:'List all commands',run:()=>setTimeout(()=>openPalette('/'),0)},
];
let palSel=0, palItems=[];
function openPalette(pre){ if(!S.book) return; hideMenu(); $('#pal').classList.remove('hidden'); const i=$('#palIn'); i.value=pre||''; palDraw(); setTimeout(()=>{ i.focus(); i.setSelectionRange(i.value.length,i.value.length); },0); }
function closePalette(){ $('#pal').classList.add('hidden'); }
function runCmd(line){ const m=/^\/(\w+)\s*(.*)$/.exec(line.trim()); if(!m) return; const c=CMDS.find(x=>x.c===m[1]); if(!c) return toast('Unknown command /'+m[1]+' — try /help',true); const a=m[2].trim(); if(c.a&&c.a.startsWith('<')&&!a) return openPalette('/'+c.c+' '); c.run(a); }
function palDraw(){ const v=$('#palIn').value; palItems=[]; palSel=0;
  if(v.startsWith('/')){ const w=v.slice(1).split(/\s/)[0]; const exact=CMDS.find(c=>c.c===w); const hasArg=/\s/.test(v);
    if(hasArg&&exact) palItems=[{t:'/'+exact.c+' '+v.replace(/^\/\w+\s*/,''),d:exact.d,run:()=>runCmd(v)}];
    else palItems=CMDS.filter(c=>c.c.startsWith(w)).map(c=>({t:'/'+c.c+(c.a?' '+c.a:''),d:c.d,fill:'/'+c.c+(c.a?' ':''),run:()=>c.a&&c.a.startsWith('<')?openPalette('/'+c.c+' '):runCmd('/'+c.c)})); }
  else { const q=v.toLowerCase(); (S.book.pages||[]).filter(p=>!q||(p.title||'').toLowerCase().includes(q)).slice(0,8).forEach(p=>palItems.push({t:(p.icon||'📄')+' '+(p.title||'Untitled'),d:p.kind==='deck'?'deck':'page',run:()=>openPage(p.id)}));
    if(v.trim()){ palItems.push({t:'✦ Ask: '+v,d:'search your sources',run:()=>askDrawer(v)}); palItems.push({t:'✦ Write page: '+v,d:'AI',run:()=>runCmd('/write '+v)}); palItems.push({t:'🎞 Make slides: '+v,d:'AI',run:()=>runCmd('/slides '+v)}); }
    else palItems.push({t:'/  commands',d:'type / to see them all',fill:'/'}); }
  palPaint(); }
function palPaint(){ const l=$('#palList'); l.innerHTML=''; palItems.forEach((it,i)=>{ const d=document.createElement('div'); d.className='pi'+(i===palSel?' on':''); d.innerHTML=`<b>${esc(it.t)}</b><span>${esc(it.d||'')}</span>`; d.onclick=()=>palRun(i); l.append(d); }); $('.pi.on',l)?.scrollIntoView({block:'nearest'}); }
function palRun(i){ const it=palItems[i]; if(!it) return; if(it.fill&&!it.run){ $('#palIn').value=it.fill; return palDraw(); } closePalette(); it.run(); }
$('#palIn').oninput=palDraw;
$('#palIn').onkeydown=e=>{ if(e.key==='Escape') closePalette(); else if(e.key==='ArrowDown'){ e.preventDefault(); palSel=Math.min(palItems.length-1,palSel+1); palPaint(); } else if(e.key==='ArrowUp'){ e.preventDefault(); palSel=Math.max(0,palSel-1); palPaint(); }
  else if(e.key==='Tab'){ e.preventDefault(); const it=palItems[palSel]; if(it?.fill){ $('#palIn').value=it.fill; palDraw(); } } else if(e.key==='Enter'){ e.preventDefault(); const v=$('#palIn').value; if(v.startsWith('/')&&/^\/\w+\s/.test(v)) { closePalette(); runCmd(v); } else palRun(palSel); } };
$('#pal').onmousedown=e=>{ if(e.target.id==='pal') closePalette(); };
$('#q').onfocus=()=>{ $('#q').blur(); openPalette(''); };

// ================= GitHub refs =================
function ago(t){ const s=(Date.now()-t)/1000; return s<90?'just now':s<5400?Math.round(s/60)+' min ago':s<129600?Math.round(s/3600)+' h ago':Math.round(s/86400)+' d ago'; }
function ghHtml(c){ let g; try{ g=JSON.parse(c); }catch{ return '<div class="msg2">(empty GitHub ref)</div>'; } if(!g||!g.title) return '<div class="msg2">(empty GitHub ref)</div>';
  const head=`<div class="ghh"><span>🐙</span><a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.title)}</a><span class="grow"></span><small>${g.fetched?ago(g.fetched):''}</small>@@</div>`; let body='';
  if(g.kind==='file'){ const L=(g.text||'').split('\n'); body='<pre>'+L.map((x,i)=>`<div><span class="ln">${(g.from||1)+i}</span>${esc(x)}</div>`).join('')+'</pre>'; }
  else if(g.kind==='commit'){ const m=g.meta||{}; body=`<div class="msg2"><b>${esc((g.text||'').split('\n')[0])}</b><br><small style="color:var(--mut)">${esc(m.author||'')} · ${esc((m.date||'').slice(0,10))}</small><div style="white-space:pre-wrap;margin-top:6px">${esc((g.text||'').split('\n').slice(1).join('\n').trim())}</div></div>`+
      `<div class="files">${(m.files||[]).map(f=>`<div>${esc(f.name)} <i>${esc(f.status)}</i> <span class="p">+${f.add}</span> <span class="m">−${f.del}</span></div>`).join('')}</div>`+(m.diff?'<pre>'+m.diff.split('\n').map(x=>`<div class="${x[0]==='+'?'add':x[0]==='-'?'del':''}">${esc(x)||' '}</div>`).join('')+'</pre>':''); }
  else if(g.kind==='log'){ body='<ul>'+((g.meta||{}).items||[]).map(i=>`<li><code>${esc(i.sha)}</code><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.msg)}</a><small>${esc(i.author)} · ${esc((i.date||'').slice(0,10))}</small></li>`).join('')+'</ul>'; }
  return head+body; }
function ghBody(b){ const w=document.createElement('div'); w.className='gh'; let g=null; try{ g=JSON.parse(b.content); }catch{}
  if(!g||!g.title){ if(!canEdit()){ w.textContent='(empty GitHub ref)'; return w; }
    w.innerHTML='<div class="drop"><select style="width:auto"><option value="file">Code lines</option><option value="commit">Commit</option><option value="log">Recent commits</option></select><input placeholder="owner/repo path#L10-L40  ·  owner/repo@sha  ·  or a GitHub URL"><button class="btn pri">Pin</button></div>';
    const go=async()=>{ const spec=$('input',w).value.trim(); if(!spec) return; const r=await req({t:'gh.resolve',kind:$('select',w).value,spec,token:localStorage.ghTok||undefined}); if(r.t==='error') return toast(r.msg,true); save(b,{content:r.content}); fill(w.parentNode,b); };
    $('button',w).onclick=go; $('input',w).onkeydown=e=>{ if(e.key==='Enter') go(); }; return w; }
  w.innerHTML=ghHtml(b.content).replace('@@',canEdit()?'<button title="Refresh from GitHub">↻</button>':''); const rf=$('.ghh button',w);
  if(rf) rf.onclick=async()=>{ const ref={kind:g.kind,repo:g.repo,ref:g.ref,path:g.path,from:g.from,to:g.to,sha:g.sha}; const r=await req({t:'gh.resolve',ref,token:localStorage.ghTok||undefined}); if(r.t==='error') return toast(r.msg,true); save(b,{content:r.content}); fill(w.parentNode,b); toast('Refreshed'); };
  return w; }
function citeHtml(c){ const src=S.book.sources.find(x=>'src:'+x.id===c.src); const m=src&&src.kind==='github'&&/^(.+):(\d+)-(\d+)$/.exec(c.ref); const pin=m?`<br><button class="pin" data-spec="${esc(src.ref+' '+m[1]+'#L'+m[2]+'-L'+m[3])}">📌 Pin to page</button>`:'';
  return `<details><summary>[${c.n}] ${esc(c.title)} · ${esc(c.ref)}</summary>${esc(c.snippet)}${pin}</details>`; }

// ================= decks (collaborative slides) =================
const isDeck=p=>!!p&&p.kind==='deck';
function slidesOf(p){ const out=[]; let cur={blocks:[],prev:null,next:null}; p.blocks.forEach(b=>{ if(b.type==='divider'){ cur.next=b; out.push(cur); cur={blocks:[],prev:b,next:null}; } else cur.blocks.push(b); }); out.push(cur); return out; }
function slideAt(){ const p=curPage(), sl=slidesOf(p)[S.slide]; return {p,sl,at:(sl.blocks.at(-1)||sl.prev)?.id??''}; }
function thumbsLater(){ cancelAnimationFrame(S.tf); S.tf=requestAnimationFrame(renderThumbs); }
function plain(b){ const t=b.type; if(t==='diagram') return '◇ diagram'; if(t==='html'||t==='anim') return '◧ visual'; if(t==='image') return '🖼 image'; if(t==='gh') return '🐙 github'; const l=(b.content||'').split('\n').find(x=>x.trim())||''; return l.replace(/^\[[ x]\]\s*/,'').slice(0,60); }
function drawDeck(p){ const wrap=document.createElement('div'); wrap.className='deck'; wrap.innerHTML='<aside class="film" id="film"></aside><section><div class="dbar" id="dbar"></div><div class="slidecard" id="blocks"></div></section>'; $('#doc').append(wrap);
  S.slide=Math.max(0,Math.min(S.slide||0,slidesOf(p).length-1)); renderDbar(); renderSlide(); }
function renderDbar(){ const bar=$('#dbar'); if(!bar) return; const e=canEdit(); bar.innerHTML=(e?'<button class="btn" data-a="add">＋ Slide</button><button class="btn" data-a="ai">✦ AI slide</button><button class="btn" data-a="dup" title="Duplicate slide">⧉</button><button class="btn" data-a="up" title="Move up">↑</button><button class="btn" data-a="dn" title="Move down">↓</button><button class="btn" data-a="del" title="Delete slide">🗑</button>':'')+'<button class="btn" data-a="pres">▶ From here</button><span class="cnt"></span>';
  const A={add:addSlide,ai:()=>aiSlide(''),dup:dupSlide,up:()=>moveSlide(-1),dn:()=>moveSlide(1),del:delSlide,pres:()=>present(curPage(),slideIdxNonEmpty())}; $$('[data-a]',bar).forEach(b=>b.onclick=A[b.dataset.a]); }
function renderSlide(){ const p=curPage(); if(!isDeck(p)) return; const sls=slidesOf(p); S.slide=Math.max(0,Math.min(S.slide,sls.length-1)); const sl=sls[S.slide]; const box=$('#blocks'); if(!box) return; box.innerHTML='';
  sl.blocks.forEach(b=>box.append(blockEl(b))); S.anchor=sl.blocks[0]?.id||sl.prev?.id||null;
  const tail=document.createElement('div'); tail.className='addend'; tail.style.height=sl.blocks.length?'40px':'auto'; if(!sl.blocks.length){ tail.className='hint'; tail.style.cursor='pointer'; tail.style.padding='30px 0'; tail.textContent=canEdit()?'Empty slide — click to add a title':'Empty slide'; }
  tail.onclick=()=>{ if(!canEdit()) return; if(!sl.blocks.length){ const b=addBlock(sl.prev?.id??'','h2',''); renderSlide(); setTimeout(()=>focusBlock(b.id),20); } else addBlock(sl.blocks.at(-1).id,'p'); }; if(canEdit()) box.append(quickAdd(()=>{ const c=slidesOf(curPage())[S.slide]; return c?.blocks.at(-1)?.id??c?.prev?.id??''; })); box.append(tail);
  drawMarks(); renderThumbs(); }
function renderThumbs(){ const p=curPage(); const film=$('#film'); if(!isDeck(p)||!film) return; const sls=slidesOf(p); film.innerHTML='';
  sls.forEach((sl,i)=>{ const t=document.createElement('div'); t.className='th'+(i===S.slide?' on':''); const head=sl.blocks.find(b=>b.type==='h1'||b.type==='h2'); const rest=sl.blocks.find(b=>b!==head&&(b.content||b.type==='diagram'));
    t.innerHTML=`<div class="n">${i+1}</div><div class="tt2">${esc(head?head.content:(rest?plain(rest):'Empty slide'))}</div><div class="ts">${esc(head&&rest?plain(rest):'')}</div><div class="who"></div>`;
    S.users.filter(u=>u.id!==S.me.id&&u.page===p.id&&u.block&&sl.blocks.some(b=>b.id===u.block)).forEach(u=>{ const d=document.createElement('i'); d.style.background=S.hue(u.hue); d.title=u.name; $('.who',t).append(d); });
    t.onclick=()=>{ S.slide=i; renderSlide(); }; film.append(t); });
  const c=$('.cnt'); if(c) c.textContent=`Slide ${S.slide+1} / ${sls.length}`; $('.th.on',film)?.scrollIntoView({block:'nearest'}); }
function deckSync(){ const p=curPage(); if(!isDeck(p)||!$('#blocks')) return; const sls=slidesOf(p);
  if(S.anchor){ const i=sls.findIndex(s=>s.blocks.some(b=>b.id===S.anchor)||(!s.blocks.length&&s.prev?.id===S.anchor)); if(i>=0) S.slide=i; }
  S.slide=Math.min(S.slide,sls.length-1); const sig=sls[S.slide].blocks.map(b=>b.id).join(), cur=$$('#blocks .blk').map(e=>e.dataset.id).join();
  if(sig!==cur&&!$('#blocks').contains(document.activeElement)) renderSlide(); else renderThumbs(); }
function moveAfter(id,after){ const p=curPage(); const i=p.blocks.findIndex(b=>b.id===id); if(i<0) return; const [b]=p.blocks.splice(i,1); const at=after===''?0:p.blocks.findIndex(x=>x.id===after)+1; p.blocks.splice(at,0,b); send({t:'block.mov',page:p.id,bid:id,after}); }
function moveInSlide(id,dir){ const {sl}=slideAt(); const arr=sl.blocks; const i=arr.findIndex(b=>b.id===id), j=i+dir; if(i<0||j<0||j>=arr.length) return; moveAfter(id,dir<0?(j>0?arr[j-1].id:(sl.prev?.id||'')):arr[j].id); renderSlide(); }
function addSlide(){ const {p,at}=slideAt(); const d=addBlock(at,'divider',''); const h=addBlock(d.id,'h2',''); S.slide=slidesOf(p).findIndex(s=>s.blocks.includes(h)); renderSlide(); setTimeout(()=>focusBlock(h.id),30); }
function dupSlide(){ const {sl,at}=slideAt(); let after=addBlock(at,'divider','').id; sl.blocks.forEach(b=>{ after=addBlock(after,b.type,b.content,b.lang).id; }); S.slide++; renderSlide(); }
async function delSlide(){ const {p,sl}=slideAt(); if(slidesOf(p).length<2) return toast('Last slide — add another first',true); if(!await sure('Delete this slide?',{ok:'Delete slide',danger:true})) return; const ids=sl.blocks.map(b=>b.id); const d=sl.prev||sl.next; ids.forEach(id=>delBlock(id)); if(d) delBlock(d.id); S.slide=Math.max(0,S.slide-1); renderSlide(); }
function moveSlide(dir){ const p=curPage(); const sls=slidesOf(p); const lo=dir<0?S.slide-1:S.slide, hi=lo+1; if(lo<0||hi>=sls.length) return; const L=sls[lo],U=sls[hi]; let ref=L.prev?L.prev.id:''; U.blocks.forEach(b=>{ moveAfter(b.id,ref); ref=b.id; }); moveAfter(L.next.id,ref); S.slide+=dir; renderSlide(); }
async function aiSlide(prompt){ const p=curPage(); if(!isDeck(p)) return toast('Open a deck first (/deck or /slides)',true); if(!prompt) prompt=await ask('New slide with AI',{msg:'What should the new slide cover?',ok:'Generate'}); if(!prompt) return; const {at}=slideAt(); const r=await runAi({t:'ai.slide',page:p.id,at,prompt}); if(r.t==='error') return; S.slide=Math.min(S.slide+1,slidesOf(p).length-1); renderSlide(); }

connect();
