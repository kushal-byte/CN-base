# Presentation script: BASE, a client–server application using socket programming in Java

About 8–9 minutes: roughly 1.5 minutes per slide, then a 2-minute live demo.
**Bold** marks what to point at on the slide. Lines in *italics* are transitions to the next slide.

---

## Slide 1 — BASE: a real-time team book built on raw sockets  (≈1 min)

**Point at:** the title, then the diagram (Browser A, Browser B, terminal client around the BASE server), then the four numbers at the bottom.

> Good morning. Our project is **BASE**, a real-time team book. Think of a shared notebook where several people edit the same page at the same time, and everyone sees every change instantly.
>
> The app itself is not the point. The point is the networking underneath it. We did not use any web framework or networking library. The server is written directly on Java's `ServerSocket`.
>
> It runs **two transports on one server**. Browsers connect over **WebSocket on port 8080**, which we implemented by hand from the RFC. A terminal client connects over **plain TCP on port 9091**.
>
> Both clients speak **one JSON message protocol**, so a browser user and a terminal user can work on the same book together.
>
> It uses **zero external libraries**, only the JDK. In our test, one client sent **1,000 edits** and a second client received all of them in about **22 milliseconds** on localhost.

*"So why is real-time collaboration a computer networks problem? There are four reasons."*

---

## Slide 2 — Real-time collaboration is a networking problem  (≈2 min)

**Point at:** the scenario box first, then the four numbered problems in order.

> Picture **ten teammates on one page**. Every keystroke has to reach the other nine in well under a second. One change means **N minus 1 deliveries**, and the network is not reliable.
>
> **Problem 1: the server cannot speak first.** HTTP is request and response, and only the client can start it. To see a teammate's edit, a browser would have to keep polling, asking "anything new?" again and again. That wastes bandwidth and adds delay.
>
> **Problem 2: TCP has no message boundaries.** TCP gives us a byte stream, not messages. One `read()` call can return half a message, or three messages stuck together. The application has to do its own framing.
>
> **Problem 3: one slow client stalls everyone.** Broadcasting means writing to every socket. If one client is on bad Wi-Fi, its TCP window fills up and `write()` blocks. In a simple loop, everyone else then waits for that one person. This is head-of-line blocking at the application level.
>
> **Problem 4: connections die silently.** When Wi-Fi drops or a NAT entry expires, TCP does not tell you. The socket looks open until you try to write to it. Without a heartbeat, the server keeps "ghost" users who look online but aren't.

*"Here is the architecture we built to solve those four problems."*

---

## Slide 3 — One server, two socket ports, one hub  (≈2 min)

**Point at:** go left to right across the four columns: Clients → Accept → Per connection → Shared state.

> On the left are the **clients**. Browsers connect to port 8080 and our terminal client, BaseCli, connects to 9091.
>
> Next is **accept**. The server opens two `ServerSocket`s. Port 8080 serves static files and uploads over HTTP, and also handles the upgrade to WebSocket. Port 9091 is plain TCP, with one JSON object per line and the newline as the delimiter.
>
> Then **per connection**. Every `accept()` hands the socket to its own **Java 21 virtual thread**. That keeps the code simple, with plain blocking reads, but a virtual thread costs only a few kilobytes, so thousands of connections are cheap. This is the classic concurrent server, one thread per client, made scalable.
>
> Each connection has two halves. The **reader** loops on blocking reads, parses each message and passes it to the hub. The **writer** has a bounded queue of **5,000 messages** and its own thread. This is how we solve problem 3. The hub never writes to a socket directly. It only drops messages into queues, so a slow client can only hurt itself. If its queue overflows, **only that client is disconnected**.
>
> On the right is **shared state**. The **Hub** manages sessions, sign-in, roles and presence, and broadcasts each change to everyone in the same book. It is transport-agnostic: it sees sessions, not sockets, so WebSocket and TCP users get the same broadcasts. The **Store** saves to `store.json` at most once a second, using an atomic rename so a crash never leaves a half-written file.

*"Now let's zoom into the wire and look at the actual bytes."*

---

## Slide 4 — JSON messages over a hand-built WebSocket  (≈2 min)

**Point at:** the message sequence in the middle (top to bottom), then the frame layout on the right.

> This is one real exchange between Client A, the server and Client B.
>
> **The handshake.** Client A opens a TCP connection and sends a normal HTTP request: `GET /ws` with `Upgrade: websocket` and a random key. Our server takes the key, appends a fixed GUID from RFC 6455, computes **SHA-1 and then Base64**, and replies **101 Switching Protocols**. From that moment the same TCP socket carries WebSocket frames instead of HTTP. That solves problem 1: the connection stays open and the server can push.
>
> **Request and response on an async channel.** Every message is JSON with a type field, `t`. When the client needs an answer it adds an **`id`**, here `k3`, and the server echoes it back as **`re: k3`**. That is how we match a reply to its request when many messages are in flight.
>
> **Push.** When A edits a block it sends `block.set`. The server applies it and immediately **pushes `block.upd` to B**, with no polling.
>
> **Heartbeat.** Every **20 seconds** the server pings everyone. A dead connection fails the ping and is closed. That solves problem 4.
>
> **Framing**, on the right. Each frame starts with **FIN and the opcode**, then **the mask bit and a length** that is 7, 16 or 64 bits long. Then comes a **4-byte masking key**, then the payload. The **length field tells the reader exactly where the message ends**, which solves problem 2. On port 9091 the newline character does the same job. Browsers must mask their frames, as the RFC requires, and we unmask them byte by byte.

*"To sum up, here is every problem mapped to its fix and to the place in our code."*

---

## Slide 5 — Every networking problem has a fix in the code  (≈1.5 min)

**Point at:** go card by card, left to right, top row first. Keep each card to one sentence.

> - **Server cannot push** → we upgrade HTTP to WebSocket, in `Server.ws()`.
> - **No message boundaries** → a length header on WebSocket frames and one JSON object per line on TCP, in `readMessage()` and `tcpConn()`.
> - **Many clients at once** → one virtual thread per connection and a listen backlog of 256, in `acceptLoop()`.
> - **One slow client** → a bounded 5,000-message queue plus its own writer thread. Overflow drops only that client. This is `QConn`.
> - **Silent disconnects** → a ping every 20 seconds, TCP keep-alive, and the browser reconnects with backoff from 0.3 seconds up to 4 seconds, in `pingAll()` and `connect()`.
> - **Latency** → `TCP_NODELAY` turns Nagle's algorithm off, we send only the changed block, typing is debounced by 180 ms, and responses are gzipped.
>
> **Point at the dark band at the bottom:** 1,000 edits in about 22 ms, and on top of the transport, passwords are hashed with **PBKDF2**, sessions use random tokens, and the **server checks the user's role on every operation**.
>
> We measured it: 1,000 edits relayed between two clients in about 22 ms on localhost. On a real network you add the round-trip time on top.

*"Let me show it running."* → switch to the browser.

---

## Live demo  (≈2 min)

1. **Two windows.** Open http://localhost:8080 in two browser windows side by side, signed in as two users in the same book. Type in one window and point at the other: *"Every keystroke you see appear is a WebSocket frame pushed by our server."*
2. **Terminal client.** Run `java -cp out base.BaseCli` and join with the invite code. Edit from the terminal: *"This is raw TCP on 9091, one JSON per line, and the browser still updates."*
3. **Kill and recover.** Turn Wi-Fi off for a few seconds, or stop and restart the server. The green dot goes off and comes back: *"The heartbeat noticed, and the browser reconnected with exponential backoff."*
4. **Explainers.** Open the **CN Project · Socket Programming** book in the book menu. Show page 2 (the handshake animation) and page 4 (the slow-client queue animation) if there are questions.

---

## Backup answers if asked

| Question | Short answer |
|---|---|
| Why not use Spring or Socket.IO? | The assignment is socket programming. We wanted to implement the handshake, framing and backpressure ourselves. |
| Why virtual threads and not NIO? | We get the simple blocking code of thread-per-client, but each virtual thread costs kilobytes, not a megabyte, so it scales like NIO without callback code. |
| TCP or UDP? | TCP. Edits must arrive complete and in order, and losing a keystroke is not acceptable. |
| Why mask client frames? | RFC 6455 requires it, so that proxies cannot be tricked into caching attacker-controlled bytes (cache poisoning). |
| What happens if the server crashes? | State is saved at most 1 s late with an atomic rename. Clients reconnect automatically and reload the book. |
| Why 20-second pings? | Many NAT and firewall timeouts are 30–60 s. Pinging every 20 s keeps the mapping alive and detects dead peers quickly. |
| How do you stop a viewer from editing? | The server checks the role on every message. The UI hiding the buttons is only convenience, not security. |

More questions and answers are on page 7 of the CN Project book ("Viva Q&A").
