<div align="center">

<img src="docs/assets/hero.svg" alt="BASE: a real-time team book built on raw Java sockets" width="100%"/>

<br/>

![Java](https://img.shields.io/badge/Java-21%2B-1F6F5C?style=for-the-badge&logo=openjdk&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-12352C?style=for-the-badge)
![Protocol](https://img.shields.io/badge/WebSocket-RFC%206455%20by%20hand-B8741F?style=for-the-badge)
![TCP](https://img.shields.io/badge/raw%20TCP-JSON%20lines-1B4A3E?style=for-the-badge)
![License](https://img.shields.io/badge/license-MIT-5B5F63?style=for-the-badge)

**A Computer Networks project: client–server application using socket programming in Java.**
<br/>
Many people edit the same pages at once. Every change travels over sockets we wrote ourselves.

[**Quick start**](#-quick-start) · [**Claude Code setup**](#-set-up-with-claude-code) · [**The problem**](#-the-problem-we-solve) · [**Architecture**](#-architecture) · [**Protocol**](#-the-protocol) · [**Features**](#-features) · [**Slides**](#-presentation) · [**Docs**](#-project-documents)

</div>

---

## ✨ What is BASE?

BASE is a **collaborative team book**: a shared notebook where a whole team edits documents, diagrams, slides, HTML visuals and animations **live**, the way Google Docs feels.

The interesting part is underneath. **There is no web framework and no networking library.** The server is written directly on `java.net.ServerSocket`:

- 🌐 It speaks **HTTP/1.1** and serves the web app.
- 🔌 It **upgrades connections to WebSocket** by implementing RFC 6455 by hand: handshake, frame parsing, masking, fragmentation, ping/pong.
- 🖥️ It accepts a **second protocol over plain TCP** (newline-delimited JSON) for a terminal client.
- 🔁 Both kinds of client speak **the same JSON message protocol**, so a browser user and a terminal user can work on the same book at the same time.

> [!NOTE]
> The whole thing is **JDK only**: about 2,000 lines of Java and 1,400 lines of vanilla JS, with no build step and no `npm install`.

---

## 🧩 The problem we solve

Ten teammates are editing one page. Every keystroke has to reach the other nine **in well under a second**, over flaky networks, **without the server falling over**. That turns into four classic networking problems:

<table>
<tr>
<td width="50%" valign="top">

### 1 · The server can't speak first
HTTP is request → response. To see a teammate's edit, a client would have to **poll**, which wastes bandwidth and adds delay.

**✅ Fix:** upgrade the connection to a **WebSocket**. The server *pushes* each change the moment it happens.

</td>
<td width="50%" valign="top">

### 2 · TCP has no message boundaries
TCP is a **byte stream**. One `read()` can return half a message, or three messages glued together.

**✅ Fix:** explicit **framing**: the WebSocket length header, or one JSON object per line on raw TCP.

</td>
</tr>
<tr>
<td valign="top">

### 3 · One slow client stalls everyone
Broadcasting means writing to every socket. A **blocking write** to one congested client holds up all the others (application-level head-of-line blocking).

**✅ Fix:** each connection gets its **own bounded queue + writer thread**. If the queue overflows, only that client is dropped.

</td>
<td valign="top">

### 4 · Connections die silently
Dropped Wi-Fi or an expired NAT entry leaves a **half-open socket**. Neither side notices until it writes.

**✅ Fix:** a server **ping every 20 s**, TCP keep-alive, and a browser that **auto-reconnects** with backoff.

</td>
</tr>
</table>

---

## 🏗️ Architecture

<img src="docs/assets/architecture.svg" alt="Architecture: clients, two ServerSockets, a virtual thread per connection, the hub and the store" width="100%"/>

| Layer | File | What it does |
|---|---|---|
| **HTTP + WebSocket** | [`Server.java`](src/base/Server.java) | Hand-written on `ServerSocket(8080, 256)`: static files with a gzip cache, uploads, the RFC 6455 handshake (SHA-1 accept), masked frames, fragmentation, ping/pong, frames up to 16 MB |
| **Raw TCP** | [`Server.java`](src/base/Server.java), [`BaseCli.java`](src/base/BaseCli.java) | `ServerSocket(9091, 128)`, one JSON object per line, the same protocol as WebSocket |
| **Concurrency** | `Server.QConn` | One **Java 21 virtual thread** per socket + a bounded `LinkedBlockingQueue(5000)` writer, so a slow client can't stall the rest |
| **App logic** | [`Hub.java`](src/base/Hub.java) | Transport-agnostic ops, roles (owner / editor / viewer), presence, live cursors, broadcast |
| **Storage** | [`Store.java`](src/base/Store.java), [`Json.java`](src/base/Json.java) | One JSON file, flushed at most once a second, write-temp → atomic rename. Hand-written JSON parser |
| **Auth** | [`Auth.java`](src/base/Auth.java) | PBKDF2-SHA256 (120k iterations), random session tokens, login throttling, optional Clerk JWT (RS256 verified with JDK crypto) |
| **AI + RAG** | [`Ai.java`](src/base/Ai.java), [`Rag.java`](src/base/Rag.java), [`Ingest.java`](src/base/Ingest.java) | OpenRouter free-model fallback chain; BM25 inverted index over your sources |
| **Integrations** | [`Gh.java`](src/base/Gh.java), [`Composio.java`](src/base/Composio.java) | GitHub file / commit pins, Composio app connectors |

### How one edit travels

```mermaid
flowchart LR
    A["🧑 Browser A<br/>types a word"] -->|"WS frame<br/>block.set"| R["Reader<br/>(virtual thread)"]
    R --> H{{"Hub<br/>check role · apply"}}
    H --> S[("store.json<br/>≤ 1 s flush")]
    H -->|enqueue| QB["Queue B"] -->|"writer thread"| B["🧑 Browser B"]
    H -->|enqueue| QT["Queue T"] -->|"writer thread"| T["🖥️ Terminal"]
    QB -. "full? drop only B" .-> X(["✂️"])
    style H fill:#12352C,color:#fff,stroke:#12352C
    style X fill:#FBEEDC,stroke:#B8741F
```

The hub **never writes to a socket directly**. It only drops messages into per-connection queues, so a slow reader can only hurt itself.

---

## 📡 The protocol

<img src="docs/assets/handshake.svg" alt="Animated sequence: WebSocket upgrade, login, edit and broadcast, heartbeat" width="100%"/>

<img src="docs/assets/frame.svg" alt="Animated WebSocket frame layout" width="100%"/>

**Every message is one JSON object with a type field `t`.** When a client wants an answer it adds an `id`; the server echoes it back as `re`. That gives us request/response on an otherwise asynchronous channel.

<details>
<summary><b>📖 Full message reference</b></summary>

<br/>

**Client → server**

`hello` `auth.register` `auth.login` `auth.clerk` `auth.logout` · `book.create` `book.join` `book.open` · `page.create` `page.set` `page.del` · `block.add` `block.set` `block.del` `block.mov` · `cursor` · `ask` `search` `ai.page` `ai.block` `ai.viz` `ai.deck` `ai.slide` `ai.sum` · `source.add` `source.sync` `source.del` · `gh.resolve` · `role.set`

**Server → client**

`welcome` `book.state` `block.*` `page.*` `presence` `members` `source.*` `answer` `search` `sum` `toast` `error`

**Example over raw TCP**

```text
→ {"t":"auth.login","id":"k3","email":"you@example.com","password":"••••••"}
← {"t":"welcome","re":"k3","user":{…}}
→ {"t":"block.set","id":"k4","page":"p1","bid":"b2","text":"Hello sockets"}
← {"t":"block.upd","page":"p1","bid":"b2","text":"Hello sockets","by":"Kushal"}   (pushed to everyone else)
```

</details>

<details>
<summary><b>🔧 WebSocket implementation details (RFC 6455)</b></summary>

<br/>

| Step | What the server does |
|---|---|
| Handshake | Reads the HTTP request, checks `Upgrade: websocket`, computes `Base64(SHA-1(Sec-WebSocket-Key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))`, replies `101 Switching Protocols` |
| Reading | Parses FIN, opcode and the mask bit, then a 7 / 16 / 64-bit length, then XOR-unmasks the payload with the 4-byte key |
| Fragmentation | Continuation frames are joined until FIN = 1 |
| Control frames | Answers ping with pong, handles close, and pings every client every 20 s |
| Limits | 16 MB maximum frame; a 15 s socket timeout during the handshake |
| Writing | Unmasked server frames, written only by the connection's writer thread |

</details>

<details>
<summary><b>⚡ Latency and reliability techniques</b></summary>

<br/>

| Technique | Where |
|---|---|
| `TCP_NODELAY` (Nagle off) and `SO_KEEPALIVE` on every socket | `Server.acceptLoop()` |
| Listen backlogs of 256 (HTTP/WS) and 128 (TCP) | `Server.java` |
| Op-level broadcast: send only the changed block, never the whole doc | `Hub.java` |
| Optimistic UI with client-generated block ids | `web/app.js` |
| 180 ms debounced typing saves | `web/app.js` |
| Reconnect backoff `min(4000, 300·2^retry)` ms | `web/app.js` |
| Gzip static cache; ~45 KB of JS ≈ 15 KB gzipped, no bundle | `Server.java` |

**Measured:** 1,000 live edits relayed client → server → client in **~22 ms** on localhost (median of 7 runs, raw TCP).

</details>

---

## 🚀 Quick start

> [!IMPORTANT]
> Needs **JDK 21+** (virtual threads). Nothing else.

```bash
git clone https://github.com/kushal-byte/CN-base.git
cd CN-base
./run.sh                      # compiles src/ → out/ and starts the server
```

Open **http://localhost:8080**, create an account, and open the same book in a second browser window to watch edits appear live.

**Windows (no bash):**

```powershell
javac -d out src/base/*.java
java -cp out base.Server
```

**Terminal client over raw TCP (port 9091):**

```bash
java -cp out base.BaseCli            # or: java -cp out base.BaseCli localhost 9091
```

### 🤖 Set up with Claude Code

Don't want to do it by hand? Install [Claude Code](https://claude.com/claude-code), open a terminal in an empty folder, run `claude`, and paste this prompt:

````text
Set up and run the BASE project from https://github.com/kushal-byte/CN-base on this machine.
It is a Java 21 client–server app (HTTP + WebSocket on port 8080, raw TCP on port 9091) with no dependencies.

1. Check `java -version` and `javac -version`. If the JDK is missing or older than 21, tell me
   and suggest the install command for my OS (winget / brew / apt), but ask before installing anything.
2. Clone the repo and cd into it.
3. Compile: `javac -d out src/base/*.java` (or `./run.sh` on macOS/Linux, which compiles and starts).
4. Start the server in the background: `java -cp out base.Server`.
   If port 8080 or 9091 is taken, use the PORT / TCP_PORT environment variables to pick free ones.
5. Verify it works: confirm http://localhost:8080 returns HTTP 200 and that port 9091 accepts a TCP connection.
6. Optional AI: ask me whether I have an OpenRouter API key. If I do, have me put it in a `.env` file
   as OPENROUTER_API_KEY=... myself. Never print the key, and never commit `.env`
   (it is already in .gitignore). Without a key the app still works; AI falls back to simple extracts.
7. When it's running, tell me:
   - the URL to open, and to create an account on the sign-in screen
   - how to see real-time sync: open the same book in two browser windows and type in one
   - how to try the terminal client: `java -cp out base.BaseCli localhost 9091`
   - where the slides (docs/BASE_Socket_Programming.pptx), speaking script (docs/PPT_SCRIPT.md)
     and report (CLIent_server_Activity_Report.pdf) are
8. Optional demo content: if Node.js is installed, offer to run
   `node docs/cn-book/build.js 9091 <email> <password>` with an account I choose. It builds the
   "CN Project · Socket Programming" demo book and prints an invite code.

If any step fails, show me the error, explain the cause in one or two sentences, and fix it before moving on.
````

> [!TIP]
> After setup you can keep using Claude Code inside the repo. For example, *"explain how Server.java does the WebSocket handshake"*, *"add a new message type to Hub.java"* or *"walk me through the slide script before my viva"*.

### ⚙️ Configuration

All optional. Put them in your environment or in a `.env` file (which is git-ignored).

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | HTTP + WebSocket port |
| `TCP_PORT` | `9091` | Raw TCP port |
| `DATA_DIR` | `data` | Where `store.json` and uploads live |
| `OPENROUTER_API_KEY` | none | Real AI answers (free models). Without it, AI falls back to extractive answers |
| `BASE_MODELS` | built-in chain | Comma list that overrides the model fallback chain |
| `COMPOSIO_API_KEY` | none | Pull data from GitHub / Notion / Drive / Slack / Gmail |
| `GITHUB_TOKEN` | none | Private repo sources and pins |
| `BASE_AUTH=open` | off | Name-only guest login (development only) |
| `BASE_ALLOW_LOCAL=0` | allowed | Disable local-folder sources |
| `CLERK_PUBLISHABLE_KEY` / `CLERK_ISSUER` / `CLERK_SECRET_KEY` | none | Optional Clerk sign-in |

---

## 🎯 Features

<table>
<tr>
<td width="33%" valign="top">

#### ✍️ Live editing
- Block editor: text, headings, code, callouts, tasks, images
- **Google-Docs-style remote cursors**: name tags and selections
- Edit flash shows who just changed what
- Presence: who is on which page

</td>
<td width="33%" valign="top">

#### 🎨 Visuals
- `diagram` flow DSL → SVG
- Sandboxed **HTML visuals**
- **Flow-scene animations**: packets, routing rules, counters
- ✦ Prompt bar: Generate / Modify / New with AI

</td>
<td width="33%" valign="top">

#### 🤖 AI + search
- Ask questions over your sources, with citations
- **Select text → ✦ Summarize** (Alt+S)
- BM25 RAG over files, links, GitHub repos
- OpenRouter free models with fallback

</td>
</tr>
<tr>
<td valign="top">

#### 🖼️ Decks
- Collaborative slides: many people edit one deck
- Present mode with auto-fit
- `/slides topic` → AI-generated deck

</td>
<td valign="top">

#### 📤 Export
- **PDF** (print-ready, one slide per page)
- **PowerPoint .pptx**, built in the browser
- HTML and Markdown
- Visuals snapshotted to images

</td>
<td valign="top">

#### 🔐 Access
- Roles: owner / editor / viewer, checked on **every** op
- Invite codes
- PBKDF2 passwords, 30-day sessions, login throttling

</td>
</tr>
</table>

<details>
<summary><b>⌨️ Commands (Ctrl/Cmd + K, or <code>/</code> in an empty block)</b></summary>

<br/>

`/write` `/slides` `/deck` `/slide` `/new` `/ask` `/summarize` `/diagram` `/visual` `/improve` · `/file` `/commit` `/commits` `/github` `/ghtoken` `/source` · `/theme` `/present` `/export` `/invite` `/logout` `/help`

**GitHub pins:** `/file owner/repo path#L10-L40` · `/commit owner/repo@sha` · `/commits owner/repo path`

**Themes:** auto · light · dark · midnight · ink · forest · rose · sunset

**Markdown fences:** ` ```diagram ` flow DSL · ` ```html ` sandboxed visual · ` ```anim ` animation · any other fence = code

</details>

---

## 🗂️ Project structure

```text
CN-base/
├── src/base/
│   ├── Server.java      ← ServerSockets, HTTP, WebSocket (RFC 6455), raw TCP, QConn writer queues
│   ├── Hub.java         ← protocol ops, sessions, roles, presence, broadcast
│   ├── BaseCli.java     ← terminal client over raw TCP
│   ├── Store.java       ← atomic JSON persistence
│   ├── Json.java        ← hand-written JSON parser/serializer
│   ├── Auth.java        ← PBKDF2, sessions, Clerk JWT
│   ├── Ai.java · Rag.java · Ingest.java · Gh.java · Composio.java · Md.java
├── web/
│   ├── index.html · app.js · ui.js · app.css      ← the client (vanilla JS, no framework)
│   ├── live.js          ← remote cursors, edit flash, select-to-summarize
│   ├── flow.js · diagram.js                        ← animations and diagrams
│   ├── export.js        ← PDF / PPTX / HTML / Markdown export
│   └── manual.html      ← user manual (served at /manual)
├── docs/
│   ├── BASE_Socket_Programming.pptx / .pdf         ← presentation
│   ├── PPT_SCRIPT.md    ← per-slide speaking script
│   ├── DEMO.md · cn-book/                          ← demo book builder
│   └── assets/          ← README animations and slide images
├── CLIent_server_Activity_Report.docx / .pdf       ← project report
└── run.sh
```

---

## 🎤 Presentation

<table>
<tr>
<td width="50%"><img src="docs/assets/slides/slide-1.jpg" alt="Slide 1: title"/></td>
<td width="50%"><img src="docs/assets/slides/slide-2.jpg" alt="Slide 2: the problem"/></td>
</tr>
<tr>
<td><img src="docs/assets/slides/slide-3.jpg" alt="Slide 3: architecture"/></td>
<td><img src="docs/assets/slides/slide-4.jpg" alt="Slide 4: protocol"/></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="docs/assets/slides/slide-5.jpg" alt="Slide 5: results" width="50%"/></td>
</tr>
</table>

---

## 📚 Project documents

| Document | Description |
|---|---|
| 📊 [`docs/BASE_Socket_Programming.pptx`](docs/BASE_Socket_Programming.pptx) | 5-slide deck with speaker notes ([PDF](docs/BASE_Socket_Programming.pdf)) |
| 🗣️ [`docs/PPT_SCRIPT.md`](docs/PPT_SCRIPT.md) | What to say on every slide, the live demo plan, viva Q&A |
| 📝 [`CLIent_server_Activity_Report.pdf`](CLIent_server_Activity_Report.pdf) | Full project report: introduction, design, implementation, results ([DOCX](CLIent_server_Activity_Report.docx)) |
| 🧪 [`docs/DEMO.md`](docs/DEMO.md) | How to load the ready-made CN demo book |
| 📘 [`web/manual.html`](web/manual.html) | End-user manual, also served at `/manual` |

---

## 🛡️ Security notes

- Passwords: **PBKDF2-HMAC-SHA256**, 120,000 iterations, per-user salt.
- Sessions: random tokens, 30-day expiry, 6 failed logins per 5 minutes before throttling.
- Every operation except `ping`, `hello` and `auth.*` requires sign-in, and **the server checks the user's role on each one**.
- Uploads are served with `nosniff` and a sandbox CSP; only media types preview inline.
- No TLS in the app itself: put it behind a reverse proxy (nginx, Caddy) for production.

## 🚧 Out of scope (v1)

OT/CRDT merging (it is last-write-wins per block), page history, built-in TLS, PDF/Office ingestion for search.

---

<div align="center">

**Built with nothing but `java.net` and a lot of RFC reading.**

MIT © 2026 kushal mr

</div>
