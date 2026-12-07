// Content for the "CN Project · Socket Programming" demo book. Every number here is checked against src/base.
const F = '```';
const J = o => JSON.stringify(o);

// ---------- reusable custom visuals ----------
const frameHtml = `<style>
body{margin:0;font:13px/1.4 system-ui,Segoe UI,sans-serif;background:#141412;color:#ecebe6}
.w{padding:18px}.t{font-weight:600;font-size:15px;margin:0 0 4px}.s{color:#a7a59c;margin:0 0 14px}
.row{display:grid;grid-template-columns:repeat(32,1fr);gap:2px;margin-bottom:6px}
.c{border-radius:6px;padding:8px 6px;text-align:center;font-size:11.5px;line-height:1.25;border:1px solid rgba(255,255,255,.08)}
.c b{display:block;font-size:12.5px}.c i{font-style:normal;color:rgba(255,255,255,.65);font-size:10.5px}
.a{background:#1f6f5c}.b{background:#2c5d8a}.d{background:#7a4b8c}.e{background:#8a6a2c}.f{background:#3a3a36}
.bits{display:grid;grid-template-columns:repeat(32,1fr);gap:2px;color:#77756d;font:10px ui-monospace,Consolas,monospace;text-align:center;margin-bottom:4px}
.n{margin-top:14px;display:grid;grid-template-columns:1fr 1fr;gap:10px}.n div{background:#1d1d1a;border:1px solid #2c2c28;border-radius:10px;padding:10px 12px}
.n b{color:#7fd1b5}code{font-family:ui-monospace,Consolas,monospace;color:#e9c46a}
</style><div class="w">
<p class="t">WebSocket frame (RFC 6455), as Server.readMessage() parses it</p>
<p class="s">Every message on :8080 after the handshake is wrapped like this. The length field is what gives TCP its message boundaries.</p>
<div class="bits">${Array.from({length:32},(_,i)=>`<span>${i}</span>`).join('')}</div>
<div class="row">
<div class="c a" style="grid-column:span 1"><b>FIN</b><i>1 bit</i></div>
<div class="c f" style="grid-column:span 3"><b>RSV</b><i>3 bits</i></div>
<div class="c b" style="grid-column:span 4"><b>opcode</b><i>1 text · 9 ping · A pong · 8 close</i></div>
<div class="c d" style="grid-column:span 1"><b>M</b><i>mask</i></div>
<div class="c e" style="grid-column:span 7"><b>length (7 bits)</b><i>0–125, or 126 / 127</i></div>
<div class="c e" style="grid-column:span 16"><b>extended length</b><i>16 bits if 126 · 64 bits if 127</i></div>
</div>
<div class="row"><div class="c d" style="grid-column:span 32"><b>masking key, 4 bytes</b><i>present when M = 1 (every browser → server frame)</i></div></div>
<div class="row"><div class="c f" style="grid-column:span 32;padding:16px"><b>payload: one JSON message, e.g. {"t":"block.set","page":"…","bid":"…","content":"…","id":"7"}</b><i>browser frames: byte[i] ^= mask[i &amp; 3] to unmask · max 16 MB (MAX_FRAME)</i></div></div>
<div class="n">
<div><b>Server → browser</b><br>first byte <code>0x81</code> = FIN + text. Ping is the 2-byte frame <code>0x89 0x00</code>.</div>
<div><b>Browser → server</b><br>always masked, so caches and proxies can't be tricked into reading it as HTTP.</div>
</div></div>`;

const backpressureHtml = `<style>
body{margin:0;font:13px/1.4 system-ui,Segoe UI,sans-serif;background:#141412;color:#ecebe6}
.w{padding:16px 18px}.t{font-weight:600;font-size:15px;margin:0}.s{color:#a7a59c;margin:2px 0 14px}
.g{display:grid;grid-template-columns:110px 1fr 120px;gap:10px 14px;align-items:center}
.hub{grid-row:span 3;align-self:stretch;display:flex;align-items:center;justify-content:center;border-radius:12px;background:#1f6f5c;font-weight:600;text-align:center}
.q{height:34px;border-radius:9px;background:#1d1d1a;border:1px solid #2c2c28;position:relative;overflow:hidden}
.fill{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#2a8a70,#3fb08f);transition:width .25s}
.q span{position:absolute;inset:0;display:flex;align-items:center;padding:0 10px;font:12px ui-monospace,Consolas,monospace;color:#fff;mix-blend-mode:normal}
.cl{border-radius:10px;padding:7px 10px;background:#23231f;border:1px solid #33332e;text-align:center}
.cl b{display:block}.cl i{font-style:normal;color:#a7a59c;font-size:11.5px}
.dead .fill{background:#b4342d}.dead.cl{border-color:#b4342d;color:#f3b3ad}
.log{margin-top:12px;font:12px ui-monospace,Consolas,monospace;color:#a7a59c;min-height:18px}
.k{display:flex;gap:16px;margin-top:6px;color:#a7a59c;font-size:12px}
</style><div class="w">
<p class="t">One slow client can't stall the others</p>
<p class="s">Hub.broadcast() only calls q.offer(): it never blocks. Each client has its own 5,000-message queue and writer thread.</p>
<div class="g">
<div class="hub">Hub<br>broadcast</div>
<div class="q" id="q0"><div class="fill"></div><span></span></div><div class="cl" id="c0"><b>Client A</b><i>fast · LAN</i></div>
<div class="q" id="q1"><div class="fill"></div><span></span></div><div class="cl" id="c1"><b>Client B</b><i>fast · Wi-Fi</i></div>
<div class="q" id="q2"><div class="fill"></div><span></span></div><div class="cl" id="c2"><b>Client C</b><i>stalled · not reading</i></div>
</div>
<div class="log" id="log"></div>
<div class="k"><span>queue capacity 5,000</span><span>offer() fails → close() only that socket</span></div>
</div>
<script>
const CAP=5000, rate=[1.0,0.9,0.0]; let q=[0,0,0], sent=0, dead=false, t=0;
const $=i=>document.getElementById(i), log=$('log');
function draw(){ for(let i=0;i<3;i++){ const el=$('q'+i); el.querySelector('.fill').style.width=(q[i]/CAP*100)+'%'; el.querySelector('span').textContent=(i===2&&dead)?'closed: queue full':q[i].toLocaleString()+' / 5,000 queued'; } }
function tick(){
  t++; const burst=260; sent+=burst;
  for(let i=0;i<3;i++){ if(i===2&&dead) continue; q[i]+=burst; q[i]=Math.max(0,q[i]-Math.round(burst*rate[i]*1.02)-(rate[i]?6:0));
    if(q[i]>=CAP){ q[i]=CAP; dead=true; $('q2').classList.add('dead'); $('c2').classList.add('dead'); log.textContent='Client C: offer() returned false → close(). Clients A and B never waited.'; } }
  if(!dead) log.textContent='Hub has broadcast '+sent.toLocaleString()+' updates. A and B drain instantly, C\\'s queue keeps growing.';
  draw();
  if(dead && t>34){ t=0; q=[0,0,0]; sent=0; dead=false; $('q2').classList.remove('dead'); $('c2').classList.remove('dead'); }
}
draw(); setInterval(tick,420);
</script>`;

const tcpFramingHtml = `<style>
body{margin:0;font:13px/1.4 system-ui,Segoe UI,sans-serif;background:#141412;color:#ecebe6}
.w{padding:16px 18px}.t{font-weight:600;font-size:15px;margin:0}.s{color:#a7a59c;margin:2px 0 12px}
.lane{display:flex;gap:6px;flex-wrap:wrap;min-height:40px;padding:8px;border-radius:10px;background:#1d1d1a;border:1px solid #2c2c28;margin-bottom:8px}
.ch{font:12px ui-monospace,Consolas,monospace;padding:5px 7px;border-radius:6px;background:#2c5d8a;white-space:pre;animation:in .3s ease both}
.ch.nl{background:#8a6a2c}
.msg{font:12px ui-monospace,Consolas,monospace;padding:6px 9px;border-radius:7px;background:#1f6f5c;animation:in .3s ease both}
.lb{font-size:12px;color:#a7a59c;margin:6px 0 4px}
@keyframes in{from{opacity:0;transform:translateY(-4px)}}
</style><div class="w">
<p class="t">TCP gives a byte stream, not messages</p>
<p class="s">The same 2 messages can arrive split into any chunks. On :9091 we cut at every \\n (BufferedReader.readLine()).</p>
<div class="lb">bytes as they arrive from the socket (read() chunks)</div><div class="lane" id="raw"></div>
<div class="lb">complete messages handed to Hub.onMessage()</div><div class="lane" id="out"></div>
</div>
<script>
const text='{"t":"block.set","bid":"b7","content":"Hi"}\\n{"t":"cursor","bid":"b7"}\\n';
const raw=document.getElementById('raw'), out=document.getElementById('out');
let pos=0, buf='';
function step(){
  if(pos>=text.length){ setTimeout(()=>{ raw.innerHTML=''; out.innerHTML=''; pos=0; buf=''; step(); },2600); return; }
  const n=5+Math.floor(Math.random()*14), chunk=text.slice(pos,pos+n); pos+=n;
  const e=document.createElement('span'); e.className='ch'+(chunk.includes('\\n')?' nl':''); e.textContent=chunk.replace(/\\n/g,'⏎'); raw.append(e);
  buf+=chunk; let i; while((i=buf.indexOf('\\n'))>=0){ const m=document.createElement('span'); m.className='msg'; m.textContent=buf.slice(0,i); out.append(m); buf=buf.slice(i+1); }
  setTimeout(step,520);
}
step();
</script>`;

// ---------- flow scenes (animated by web/flow.js) ----------
const handshakeScene = { scene:1, title:'HTTP Upgrade → WebSocket', theme:'dark', every:1400,
  groups:[{id:'browsers',label:'Browsers'},{id:'srv',label:'Server :8080'},{id:'hub',label:'Hub'}],
  nodes:[{id:'b1',label:'Browser 1',group:'browsers',shape:'user'},{id:'b2',label:'Browser 2',group:'browsers',shape:'user'},{id:'b3',label:'Browser 3',group:'browsers',shape:'user'},
         {id:'ss',label:'ServerSocket',group:'srv',shape:'pill'},{id:'h',label:'Hub.open()',group:'hub'}],
  steps:[{from:'browsers',to:'ss',label:'GET /ws Upgrade',wait:200},{to:'back',label:'101 + Accept'},{to:'ss',label:'auth.login',wait:120},{to:'h',label:'session',wait:250},{to:'back',label:'welcome'},{to:'back',label:'welcome'}] };

const broadcastScene = { scene:1, title:'One edit, fanned out to the whole book', theme:'dark', every:900,
  groups:[{id:'writers',label:'Client typing'},{id:'srv',label:'Socket thread'},{id:'hub',label:'Hub + Store'},{id:'others',label:'Other clients in the book'}],
  nodes:[{id:'w1',label:'Priya',group:'writers',shape:'user'},{id:'w2',label:'Arjun',group:'writers',shape:'user'},
         {id:'t1',label:'reader thread',group:'srv',shape:'pill'},{id:'h1',label:'Hub.apply',group:'hub'},{id:'st',label:'store.json',group:'hub',shape:'db'},
         {id:'o1',label:'Meera',group:'others',shape:'user'},{id:'o2',label:'Rahul',group:'others',shape:'user'},{id:'o3',label:'BaseCli (TCP)',group:'others',shape:'user'}],
  steps:[{from:'writers',to:'t1',label:'block.set',wait:60},{to:'h1',label:'op',wait:120},{to:'others',pick:'all',label:'block.upd'}] };

const heartbeatScene = { scene:1, title:'Heartbeat every 20 s', theme:'dark', every:1600,
  groups:[{id:'tick',label:'Scheduler'},{id:'conns',label:'Open sockets'}],
  nodes:[{id:'p',label:'pingAll()',group:'tick',shape:'pill'},{id:'c1',label:'Browser 1',group:'conns',shape:'user'},{id:'c2',label:'Browser 2',group:'conns',shape:'user'},{id:'c3',label:'BaseCli',group:'conns',shape:'user'},{id:'c4',label:'Laptop asleep',group:'conns',shape:'user'}],
  steps:[{from:'tick',to:'conns',pick:'all',label:'ping 0x89',wait:150,fail:0.12},{to:'back',label:'pong 0x8A'}] };

const mixedScene = { scene:1, title:'Two transports, one protocol', theme:'dark', every:1000,
  groups:[{id:'cli',label:'Terminal · TCP :9091'},{id:'srv',label:'Server'},{id:'web',label:'Browsers · WebSocket :8080'}],
  nodes:[{id:'t1',label:'BaseCli',group:'cli',shape:'user'},{id:'h',label:'Hub',group:'srv',shape:'pill'},{id:'b1',label:'Browser 1',group:'web',shape:'user'},{id:'b2',label:'Browser 2',group:'web',shape:'user'},{id:'b3',label:'Phone',group:'web',shape:'user'}],
  steps:[{from:'cli',to:'h',label:'JSON line',wait:120},{to:'web',pick:'all',label:'WS frame'}] };

const corrScene = { scene:1, title:'Request id → response re', theme:'dark', every:800,
  groups:[{id:'cl',label:'Client'},{id:'srv',label:'Server'},{id:'ai',label:'Slow work'}],
  nodes:[{id:'c',label:'Browser',group:'cl',shape:'user'},{id:'h',label:'Hub',group:'srv',shape:'pill'},{id:'r',label:'RAG + AI',group:'ai'}],
  steps:[{from:'cl',to:'h',label:'ask id:42',wait:80},{to:'r',label:'search',p:0.5,otherwise:4,wait:700},{to:'back',label:'chunks'},{to:'back',label:'answer re:42'}] };

// ---------- visual specs (rendered by web/ui.js) ----------
const statsSpec = { ui:1, title:'BASE in numbers', subtitle:'Measured on this machine or read from the source', theme:'dark', accent:'#3fb08f', cols:4,
  blocks:[{type:'stats',span:4,items:[{label:'Socket ports',value:'2',delta:'8080 WS · 9091 TCP'},{label:'External libraries',value:'0',delta:'JDK 21 only'},{label:'1,000 edits relayed',value:'≈22 ms',delta:'median of 7 runs'},{label:'Queue per client',value:'5,000',delta:'messages'}]}] };

const layersSpec = { ui:1, title:'Where each networking idea lives', theme:'dark', accent:'#3fb08f', cols:1,
  blocks:[{type:'table',columns:['Layer','Class / method','Networking concept'],rows:[
    ['Listen','new ServerSocket(8080, 256) · (9091, 128)','passive open, listen backlog'],
    ['Accept','Server.acceptLoop()','accept(), TCP_NODELAY, SO_KEEPALIVE'],
    ['Per-connection','Thread.ofVirtual() per socket','concurrent server (thread per client)'],
    ['Upgrade','Server.ws()','HTTP/1.1 101, Sec-WebSocket-Accept'],
    ['Framing','readMessage() · readLine()','message boundaries over a byte stream'],
    ['Write path','QConn (queue + writer thread)','flow control / backpressure'],
    ['Liveness','Hub.pingAll() every 20 s','heartbeat, dead-peer detection'],
    ['App protocol','Hub.onMessage() → field "t"','request/response with id → re, server push']]}] };

const compareQueueSpec = { ui:1, title:'Writing to clients: two designs', theme:'dark', accent:'#3fb08f', cols:1,
  blocks:[{type:'compare',items:[
    {title:'Naive: write in the broadcast loop',points:['for each client: out.write(msg)','write() blocks when that client\'s TCP window is full','one stalled client freezes the loop for everyone','server memory is safe, latency is not']},
    {title:'BASE: QConn per client',points:['broadcast only calls q.offer(msg): never blocks','a writer thread per socket drains its own queue','queue full (5,000) → close() that one socket','other clients keep ~ms latency']}]}] };

const reconnectSpec = { ui:1, title:'Browser reconnect backoff', subtitle:'ws.onclose → setTimeout(connect, min(4000, 300·2^retry))', theme:'dark', accent:'#3fb08f', cols:1,
  blocks:[{type:'bar',title:'Delay before attempt (ms)',labels:['1st','2nd','3rd','4th','5th','6th+'],series:[{name:'delay',data:[300,600,1200,2400,4000,4000]}]}] };

const vivaSteps = { ui:1, title:'Life of one keystroke', theme:'dark', accent:'#3fb08f', cols:1,
  blocks:[{type:'steps',items:[
    {title:'Type',text:'Browser waits 180 ms after the last key (debounce), then sends one block.set.'},
    {title:'Frame',text:'JSON is wrapped in a masked WebSocket text frame and written to the TCP socket.'},
    {title:'Read',text:'That socket\'s virtual thread runs readMessage(): header, length, unmask, payload.'},
    {title:'Apply',text:'Hub checks the role (editor/owner), updates the block, Store flushes to disk within 1 s.'},
    {title:'Push',text:'Hub broadcasts block.upd to every other session in the book via q.offer().'},
    {title:'Render',text:'Each writer thread sends the frame; other browsers patch only that block.'}]}] };

// ---------- pages ----------
module.exports = [
{ title:'Start here: demo script', icon:'🎯', md:`> [!note] This book is the live demo for the CN project: a real-time team editor built on raw Java sockets (java.net.ServerSocket), with no frameworks. Open the pages in order while you present.

${F}html
${J(statsSpec)}
${F}

## Talk order (about 7 minutes)

1. **System architecture**: the two socket ports and what sits behind them
2. **WebSocket handshake**: how one HTTP request becomes a two-way socket
3. **Live broadcast**: one edit reaches every client (show two windows side by side)
4. **Slow clients & backpressure**: why one bad connection can't stall the rest
5. **Heartbeat & reconnect**: finding dead connections and recovering
6. **Raw TCP client**: same protocol over a plain socket with BaseCli
7. **Viva Q&A**: likely questions with short answers

## Live demo checklist

- [ ] Server running with JDK 21: ./run.sh
- [ ] Two browser windows side by side on the same page
- [ ] A terminal running: java -cp out base.BaseCli
- [ ] Type in one window, watch it appear in the other and in the terminal
- [ ] Stop the server for a few seconds: the green dot goes grey, restart, it reconnects on its own
- [ ] Ask the AI a question in the Ask panel to show the request id → response flow` },

{ title:'1 · System architecture', icon:'🏗', md:`Two listening sockets feed one transport-agnostic Hub. A browser and a terminal client speak the same JSON protocol, just framed differently.

${F}diagram
direction: TB
Browser(Browsers) -> WS[ServerSocket 8080: HTTP + WebSocket]: ws://host/ws
Cli(BaseCli terminal) -> TCP[ServerSocket 9091: raw TCP]: JSON lines
WS -> Acc[acceptLoop: one virtual thread per socket]
TCP -> Acc
Acc -> Q[QConn: 5,000-message queue + writer thread]
Q -> Hub[Hub: sessions, roles, presence, broadcast]
Hub -> Store(Store: atomic JSON file, flush within 1 s)
Hub -> Rag(RAG search + AI answers)
${F}

## What each layer does

${F}html
${J(layersSpec)}
${F}

> [!tip] Say it in one line: "Every socket gets its own thread to read and its own queue to write, and the Hub in the middle never touches a socket directly."

## The accept loop (Server.java)

${F}java
var http = new ServerSocket(port, 256); var raw = new ServerSocket(tcp, 128);
Thread.ofVirtual().start(() -> acceptLoop(raw, Server::tcpConn));
acceptLoop(http, Server::httpConn);

static void acceptLoop(ServerSocket ss, Handler h) {
    while (true) {
        Socket s = ss.accept(); s.setTcpNoDelay(true); s.setKeepAlive(true);
        Thread.ofVirtual().start(() -> h.handle(s));   // one thread per client
    }
}
${F}` },

{ title:'2 · WebSocket handshake', icon:'🤝', md:`HTTP is request/response: the server can't speak first. The WebSocket handshake upgrades the same TCP connection into a full-duplex channel, so the server can push edits the moment they happen.

${F}anim
${J(handshakeScene)}
${F}

## On the wire

${F}http
GET /ws HTTP/1.1
Host: localhost:8080
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
Sec-WebSocket-Version: 13

HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=
${F}

## How the server proves it understood (Server.ws)

${F}java
static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
byte[] sha1 = MessageDigest.getInstance("SHA-1")
        .digest((key + GUID).getBytes(StandardCharsets.US_ASCII));
String acc = Base64.getEncoder().encodeToString(sha1);
out.write(("HTTP/1.1 101 Switching Protocols\\r\\n"
         + "Upgrade: websocket\\r\\nConnection: Upgrade\\r\\n"
         + "Sec-WebSocket-Accept: " + acc + "\\r\\n\\r\\n").getBytes());
${F}

## After the handshake: the frame format

${F}html
${frameHtml}
${F}` },

{ title:'3 · Live broadcast', icon:'📡', md:`One keystroke becomes one small message, and the server pushes it to everyone else in the book. Only the changed block is sent, never the whole document.

${F}anim
${J(broadcastScene)}
${F}

${F}html
${J(vivaSteps)}
${F}

${F}diagram
direction: TB
A(Client A types) -> D[180 ms debounce] -> F[block.set frame] -> R[reader thread] -> H{role editor or owner?}
H -> U[apply + broadcast block.upd]: yes
H -> E[error back to sender only]: no
U -> B(Clients B, C, terminal)
${F}

> [!note] Measured: 1,000 block.set messages sent by one client reached a second client in about 22 ms (median of 7 runs, localhost, raw TCP).` },

{ title:'4 · Slow clients & backpressure', icon:'🐢', md:`TCP has flow control per connection: if a receiver stops reading, the sender's write() eventually blocks. If the server wrote to every client from one loop, one stuck phone would freeze the whole book.

${F}anim
${backpressureHtml}
${F}

${F}html
${J(compareQueueSpec)}
${F}

## The code (Server.QConn)

${F}java
final LinkedBlockingQueue<String> q = new LinkedBlockingQueue<>(5000);
void start() {                       // one writer thread per socket
    writer = Thread.ofVirtual().start(() -> { while (!closed) write(q.take()); });
}
public void send(String s) {         // called by the Hub: never blocks
    if (!closed && !q.offer(s)) close();
}
${F}` },

{ title:'5 · Heartbeat & reconnect', icon:'💓', md:`A TCP connection can die silently: a laptop sleeps or Wi-Fi drops, and no FIN packet is ever sent. BASE checks every connection on a timer and the browser heals itself.

${F}anim
${J(heartbeatScene)}
${F}

${F}diagram
direction: TB
T(Every 20 s) -> P[pingAll: ping frame 0x89 into each queue]
P -> W{write succeeds?}
W -> K[session stays]: yes
W -> C[close socket, drop presence]: no
C -> O[browser ws.onclose, dot turns grey]
O -> R[retry after 300 ms, doubling up to 4 s]
R -> S(reconnect + resume with session token)
${F}

${F}html
${J(reconnectSpec)}
${F}

> [!tip] Also on every socket: TCP_NODELAY (no Nagle delay for tiny edit messages) and SO_KEEPALIVE (the OS probes idle peers).` },

{ title:'6 · Raw TCP client', icon:'💻', md:`Port 9091 speaks the same JSON protocol as the browser, but over a plain socket. Since TCP is a byte stream, we add our own boundary: one JSON object per line.

${F}anim
${tcpFramingHtml}
${F}

${F}anim
${J(mixedScene)}
${F}

## Try it

${F}text
$ java -cp out base.BaseCli            # defaults to localhost 9091
email? you@team.test
password? ********
create new account? (y/N) n
> join __CODE__                          # invite code from the Team tab
> pages
0) 🎯 Start here: demo script
> add 0 Hello from the terminal         # appears live in every browser
> raw {"t":"search","q":"handshake","id":"1"}
${F}

## Server side (Server.tcpConn)

${F}java
var c = new QConn(s) { void write(String m) throws IOException {
    out.write((m + "\\n").getBytes(StandardCharsets.UTF_8)); out.flush(); } };
c.start(); var sess = hub.open(c);
String line; while ((line = r.readLine()) != null) hub.onMessage(sess, line);
${F}` },

{ title:'7 · Viva Q&A', icon:'❓', md:`## Why not plain HTTP polling?
Polling adds a full request every interval and still lags by up to that interval. WebSocket keeps one TCP connection open, so the server pushes an edit as soon as it happens.

## How does the server know where one message ends?
TCP has no message boundaries. On :8080 the WebSocket header carries the payload length (7, 16 or 64 bits). On :9091 every message ends with a newline.

## What happens with 100 clients?
Each socket gets a virtual thread (cheap, managed by the JVM) plus a writer thread. The listen backlog of 256 absorbs connection bursts.

## What if a client is on a bad network?
Its own queue fills up. At 5,000 queued messages the server closes only that socket. Everyone else is unaffected.

## How do you detect a dead connection?
A heartbeat: the server pings every 20 seconds. A failed write or a read returning EOF closes the session. The browser reconnects with backoff from 300 ms up to 4 s.

## How does a client match a reply to its request?
Every request carries an id. The server copies it into the reply as re.

${F}anim
${J(corrScene)}
${F}

## Why are browser frames masked?
RFC 6455 requires it so a malicious page can't make proxies cache bytes that look like an HTTP response. The server unmasks with byte[i] ^= mask[i & 3].

## Is it secure?
Passwords use PBKDF2-SHA256 with 120,000 iterations. Sessions last 30 days. Logins are throttled after 6 failures within 5 minutes. Every operation checks the user's role in that book. For production, put it behind TLS (wss://) with nginx.

## Which concepts from the syllabus does this cover?
Sockets (ServerSocket/Socket), the TCP byte stream and framing, a concurrent server, an application-layer protocol design, HTTP/1.1 and the protocol upgrade, keep-alive and heartbeats, and flow control.` },
];
