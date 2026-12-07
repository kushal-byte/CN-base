// Builds the CN demo book over BASE's raw TCP protocol (JSON lines). Usage: node build.js <port> <email> <password>
const net = require('net');
const [PORT, EMAIL, PW] = [+process.argv[2] || 9091, process.argv[3], process.argv[4]];
const pages = require(__dirname + '/pages.js');
const s = net.connect(PORT, '127.0.0.1'); let buf = ''; const waiters = [];
s.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  if (m.t === 'error') console.log('server error:', m.msg); for (let k = 0; k < waiters.length; k++) if (waiters[k].p(m)) { waiters.splice(k, 1)[0].r(m); break; } } });
const send = o => s.write(JSON.stringify(o) + '\n');
const wait = (p, ms = 8000) => new Promise((r, j) => { const w = { p, r }; waiters.push(w); setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); j(new Error('timeout')); } }, ms); });
(async () => {
  await new Promise(r => s.on('connect', r));
  send({ t: 'auth.login', email: EMAIL, password: PW });
  let m = await wait(x => x.t === 'welcome' || x.t === 'error');
  if (m.t === 'error') { send({ t: 'auth.register', email: EMAIL, name: 'CN Demo', password: PW }); m = await wait(x => x.t === 'welcome' || x.t === 'error'); if (m.t === 'error') throw new Error(m.msg); }
  send({ t: 'book.create', name: 'CN Project · Socket Programming' });
  const st = await wait(x => x.t === 'book.state');
  const seeded = st.pages.map(p => p.id);
  for (const p of pages) {
    send({ t: 'page.create', title: p.title, icon: p.icon, md: p.md.split('__CODE__').join(st.code) });
    const r = await wait(x => x.t === 'page.new');
    console.log('+', r.page.title, '·', r.page.blocks.length, 'blocks:', [...new Set(r.page.blocks.map(b => b.type))].join(','));
  }
  for (const id of seeded) send({ t: 'page.del', page: id });
  await new Promise(r => setTimeout(r, 1500));
  console.log('invite code:', st.code); s.end(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
