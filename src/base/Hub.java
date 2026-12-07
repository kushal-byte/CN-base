package base;

import java.util.*;
import java.util.concurrent.*;
import static base.Json.*;

/** All app logic. Transport-agnostic: WebSocket and raw-TCP connections both talk to this. */
public final class Hub {
    public interface Conn { void send(String s); void close(); default void ping() {} }
    public static final class Session {
        final Conn c; volatile String uid, name, bookId, page, block, token; volatile int off = -1, len = 0;
        Session(Conn c) { this.c = c; }
    }
    static final class Denied extends RuntimeException { Denied(String m) { super(m); } }

    static final Set<String> TYPES = Set.of("h1","h2","p","list","todo","code","quote","callout","image","html","diagram","anim","embed","divider","gh","file");
    static final int MAX_CONTENT = 4_000_000;

    final Store st; final Ai ai = new Ai();
    final Set<Session> sessions = ConcurrentHashMap.newKeySet();
    final Map<String, Rag.Index> srcIdx = new ConcurrentHashMap<>();

    public Hub(Store st) { this.st = st; }
    public Session open(Conn c) { var s = new Session(c); sessions.add(s); send(s, obj("t", "config", "auth", obj("open", Auth.OPEN, "clerk", Auth.CLERK_PK, "clerkDomain", Auth.clerkDomain()))); return s; }
    public void close(Session s) { sessions.remove(s); if (s.bookId != null) presence(s.bookId); }
    public void pingAll() { for (var s : sessions) try { s.c.ping(); } catch (Exception ignored) {} }
    static void spawn(Runnable r) { Thread.ofVirtual().start(r); }

    // ---------- send helpers ----------
    void send(Session s, Map<String, Object> m) { try { s.c.send(Json.str(m)); } catch (Exception ignored) {} }
    void reply(Session s, String id, Map<String, Object> m) { if (id != null) m.put("re", id); send(s, m); }
    void err(Session s, String id, String msg) { reply(s, id, obj("t", "error", "msg", msg)); }
    void toast(Session s, String msg) { send(s, obj("t", "toast", "msg", msg)); }
    void broadcast(String bid, Map<String, Object> m, Session except) {
        String j = Json.str(m);
        for (var x : sessions) if (bid.equals(x.bookId) && x != except) try { x.c.send(j); } catch (Exception ignored) {}
    }
    static int hue(String uid) { return Math.floorMod(uid.hashCode(), 360); }
    void presence(String bid) {
        var u = new LinkedHashMap<String, Object>();
        for (var x : sessions) if (bid.equals(x.bookId) && x.uid != null) u.put(x.uid, obj("id", x.uid, "name", x.name, "hue", hue(x.uid), "page", x.page, "block", x.block, "off", x.off, "len", x.len));
        broadcast(bid, obj("t", "presence", "users", new ArrayList<>(u.values())), null);
    }

    // ---------- entry ----------
    public void onMessage(Session s, String text) {
        String id = null;
        try {
            var m = map(Json.parse(text)); id = s(m, "id");
            dispatch(s, m, id);
        } catch (Denied e) { err(s, id, e.getMessage()); }
        catch (Exception e) { e.printStackTrace(); err(s, id, "server error: " + e.getMessage()); }
    }

    void dispatch(Session s, Map<String, Object> m, String id) throws Exception {
        String t = s(m, "t", "");
        if (t.equals("ping")) { send(s, obj("t", "pong")); return; }
        switch (t) {
            case "hello" -> { hello(s, m, id); return; }
            case "auth.register" -> { register(s, m, id); return; }
            case "auth.login" -> { login(s, m, id); return; }
            case "auth.clerk" -> { clerk(s, m, id); return; }
            case "auth.logout" -> { synchronized (st) { st.endSession(s.token); } var old = s.bookId; s.uid = null; s.token = null; s.bookId = null; if (old != null) presence(old); reply(s, id, obj("t", "ok")); return; }
            default -> {}
        }
        if (s.uid == null) throw new Denied("sign in first");
        switch (t) {
            case "book.list" -> reply(s, id, obj("t", "book.list", "books", st.booksFor(s.uid)));
            case "book.create" -> {
                Map<String, Object> b;
                synchronized (st) {
                    b = st.newBook(s(m, "name", "Untitled book").trim(), s.uid);
                    var p = Store.newPage("Welcome to BASE", "👋"); var wb = Md.toBlocks(WELCOME); wb.remove(0); list(p.get("blocks")).addAll(wb);
                    list(b.get("pages")).add(p);
                }
                openBook(s, (String) b.get("id"), id);
            }
            case "book.join" -> {
                Map<String, Object> b;
                synchronized (st) {
                    b = st.bookByCode(s(m, "code", "").trim().toUpperCase());
                    if (b == null) throw new Denied("invalid invite code");
                    map(b.get("members")).putIfAbsent(s.uid, "editor"); st.dirty();
                }
                openBook(s, (String) b.get("id"), id);
                broadcast((String) b.get("id"), obj("t", "members", "members", members(b)), null);
            }
            case "book.open" -> openBook(s, s(m, "book", ""), id);
            default -> inBook(s, t, m, id);
        }
    }

    void welcome(Session s, Map<String, Object> u, String token, String id) {
        s.uid = (String) u.get("id"); s.name = s(u, "name", "?"); s.token = token;
        reply(s, id, obj("t", "welcome", "user", obj("id", s.uid, "name", s.name, "email", u.get("email"), "token", token), "books", st.booksFor(s.uid),
                "ai", obj("live", ai.live(), "model", ai.model, "provider", "openrouter"), "composio", Composio.live()));
    }
    void hello(Session s, Map<String, Object> m, String id) {
        Map<String, Object> u; String tok = s(m, "token");
        synchronized (st) { u = st.sessionUser(tok); }
        if (u != null) { welcome(s, u, tok, id); return; }
        String name = s(m, "name", "").trim();
        if (Auth.OPEN && !name.isEmpty()) { // dev-only guest mode (BASE_AUTH=open)
            synchronized (st) { u = st.newUser(name.length() > 40 ? name.substring(0, 40) : name, null, null, null, null); tok = st.newSession((String) u.get("id")); }
            welcome(s, u, tok, id); return;
        }
        reply(s, id, obj("t", "auth.required"));
    }
    void register(Session s, Map<String, Object> m, String id) {
        String email = s(m, "email", "").trim().toLowerCase(), name = s(m, "name", "").trim(), pw = s(m, "password", "");
        if (!email.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+") || email.length() > 120) throw new Denied("valid email required");
        if (pw.length() < 8 || pw.length() > 200) throw new Denied("password: 8+ characters");
        if (name.isEmpty()) name = email.split("@")[0]; if (name.length() > 40) name = name.substring(0, 40);
        String salt = Auth.newSalt(), h = Auth.hash(pw, salt); Map<String, Object> u; String tok;
        synchronized (st) {
            if (st.userByEmail(email) != null) throw new Denied("email already registered");
            u = st.newUser(name, email, h, salt, null); tok = st.newSession((String) u.get("id"));
        }
        welcome(s, u, tok, id);
    }
    static final String DUMMY_SALT = "00112233445566778899aabbccddeeff";
    void login(Session s, Map<String, Object> m, String id) {
        String email = s(m, "email", "").trim().toLowerCase(), pw = s(m, "password", "");
        if (Auth.throttled(email)) throw new Denied("too many attempts — wait 5 minutes");
        Map<String, Object> u; synchronized (st) { u = st.userByEmail(email); }
        boolean ok = u != null && u.get("hash") != null && Auth.check(pw, s(u, "salt", DUMMY_SALT), s(u, "hash", ""));
        if (u == null) Auth.hash(pw, DUMMY_SALT);
        if (!ok) { Auth.fail(email); throw new Denied("invalid email or password"); }
        Auth.ok(email); String tok; synchronized (st) { tok = st.newSession((String) u.get("id")); }
        welcome(s, u, tok, id);
    }
    void clerk(Session s, Map<String, Object> m, String id) {
        if (Auth.CLERK_PK == null) throw new Denied("Clerk is not configured on this server");
        String jwt = s(m, "jwt", "");
        spawn(() -> {
            try {
                var claims = Auth.verifyClerk(jwt); String sub = s(claims, "sub", ""); Map<String, Object> u; String tok;
                synchronized (st) { u = st.userByClerk(sub); }
                if (u == null) { var prof = Auth.clerkProfile(claims); synchronized (st) { u = st.userByClerk(sub); if (u == null) u = st.newUser(prof.get("name"), prof.get("email"), null, null, sub); } }
                synchronized (st) { tok = st.newSession((String) u.get("id")); }
                welcome(s, u, tok, id);
            } catch (Exception e) { err(s, id, "clerk sign-in failed: " + e.getMessage()); }
        });
    }

    Map<String, Object> book(String bid) { var b = st.books().get(bid); if (b == null) throw new Denied("no such book"); return map(b); }
    String roleOf(Map<String, Object> b, String uid) { return s(map(b.get("members")), uid); }
    List<Object> members(Map<String, Object> b) {
        var out = new ArrayList<Object>();
        for (var e : map(b.get("members")).entrySet()) {
            String name = "?"; var uu = st.userById(e.getKey()); if (uu != null) name = s(uu, "name", "?");
            out.add(obj("id", e.getKey(), "name", name, "role", e.getValue(), "hue", hue(e.getKey())));
        }
        return out;
    }
    static Map<String, Object> srcMeta(Map<String, Object> src) {
        long bytes = 0; var docs = list(src.get("docs"));
        for (Object d : docs) bytes += s(map(d), "text", "").length();
        return obj("id", src.get("id"), "kind", src.get("kind"), "title", src.get("title"), "ref", src.get("ref"), "ts", src.get("ts"), "by", src.get("by"), "files", docs.size(), "bytes", bytes);
    }

    void openBook(Session s, String bid, String id) {
        String json;
        synchronized (st) {
            var b = book(bid); String role = roleOf(b, s.uid);
            if (role == null) throw new Denied("not a member");
            var srcs = new ArrayList<Object>(); for (Object x : list(b.get("sources"))) srcs.add(srcMeta(map(x)));
            var state = obj("t", "book.state", "id", bid, "name", b.get("name"), "code", b.get("code"), "role", role,
                    "members", members(b), "pages", b.get("pages"), "sources", srcs);
            if (id != null) state.put("re", id);
            json = Json.str(state);
        }
        String prev = s.bookId; s.bookId = bid; s.page = null; s.block = null;
        s.c.send(json);
        if (prev != null && !prev.equals(bid)) presence(prev);
        presence(bid);
        send(s, obj("t", "book.list", "books", st.booksFor(s.uid)));
    }

    // ---------- in-book ops ----------
    void inBook(Session s, String t, Map<String, Object> m, String id) throws Exception {
        String bid = s.bookId; if (bid == null) throw new Denied("open a book first");
        switch (t) {
            case "cursor" -> { s.page = s(m, "page"); s.block = s(m, "block"); s.off = num(m.get("off"), -1); s.len = num(m.get("len"), 0); presence(bid); return; }
            case "ai.sum" -> { aiSum(s, m, id); return; }
            case "ask" -> { ask(s, m, id); return; }
            case "search" -> { search(s, m, id); return; }
            default -> {}
        }
        String role; synchronized (st) { role = roleOf(book(bid), s.uid); }
        if (role == null) throw new Denied("not a member");
        boolean edit = role.equals("owner") || role.equals("editor");
        if (!edit) throw new Denied("read-only access");
        switch (t) {
            case "page.create" -> pageCreate(s, m);
            case "page.set" -> pageSet(s, m);
            case "page.del" -> pageDel(s, m);
            case "block.add" -> blockAdd(s, m);
            case "block.set" -> blockSet(s, m);
            case "block.del" -> blockDel(s, m);
            case "block.mov" -> blockMov(s, m);
            case "role.set" -> roleSet(s, m, role);
            case "source.add" -> sourceAdd(s, m, id, role);
            case "source.sync" -> sourceSync(s, m, id, role);
            case "source.del" -> sourceDel(s, m);
            case "ai.page" -> aiPage(s, m, id);
            case "ai.block" -> aiBlock(s, m, id);
            case "ai.viz" -> aiViz(s, m, id);
            case "ai.deck" -> aiDeck(s, m, id);
            case "ai.slide" -> aiSlide(s, m, id);
            case "gh.resolve" -> ghResolve(s, m, id);
            default -> throw new Denied("unknown op " + t);
        }
    }

    Map<String, Object> page(Map<String, Object> b, String pid) {
        for (Object p : list(b.get("pages"))) if (pid != null && pid.equals(map(p).get("id"))) return map(p);
        throw new Denied("no such page");
    }
    static int idx(List<Object> blocks, String bid) {
        for (int i = 0; i < blocks.size(); i++) if (bid != null && bid.equals(map(blocks.get(i)).get("id"))) return i;
        return -1;
    }
    void touch(Map<String, Object> b, Map<String, Object> p) { long n = System.currentTimeMillis(); b.put("ts", n); if (p != null) p.put("ts", n); st.dirty(); }

    void pageCreate(Session s, Map<String, Object> m) {
        synchronized (st) {
            var b = book(s.bookId); boolean deck = "deck".equals(s(m, "kind"));
            var p = Store.newPage(s(m, "title", "Untitled").trim(), s(m, "icon", deck ? "🎞" : "📄")); if (deck) p.put("kind", "deck");
            String md = s(m, "md", "");
            if (!md.isBlank()) {
                var bl = Md.toBlocks(md);
                if (!bl.isEmpty() && "h1".equals(bl.get(0).get("type")) && s(m, "title") == null) { p.put("title", bl.get(0).get("content")); if (!deck) bl.remove(0); }
                list(p.get("blocks")).addAll(bl);
            } else if (deck) list(p.get("blocks")).addAll(Md.toBlocks("# " + p.get("title") + "\n\nSubtitle\n\n---\n\n## First slide\n\n- Point one\n- Point two"));
            if (list(p.get("blocks")).isEmpty()) list(p.get("blocks")).add(Store.newBlock(null, "p", ""));
            list(b.get("pages")).add(p); touch(b, p);
            broadcast(s.bookId, obj("t", "page.new", "page", p, "open", s.uid), null);
        }
    }
    void pageSet(Session s, Map<String, Object> m) {
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, s(m, "page"));
            if (m.get("title") != null) p.put("title", s(m, "title", "").length() > 200 ? s(m, "title").substring(0, 200) : s(m, "title"));
            if (m.get("icon") != null) p.put("icon", s(m, "icon"));
            if (Set.of("doc", "deck").contains(s(m, "kind", ""))) p.put("kind", s(m, "kind"));
            touch(b, p);
            broadcast(s.bookId, obj("t", "page.upd", "page", p.get("id"), "title", p.get("title"), "icon", p.get("icon"), "kind", p.get("kind")), s);
        }
    }
    void pageDel(Session s, Map<String, Object> m) {
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, s(m, "page"));
            list(b.get("pages")).remove(p); touch(b, null);
            broadcast(s.bookId, obj("t", "page.del", "page", p.get("id")), null);
        }
    }
    void blockAdd(Session s, Map<String, Object> m) {
        String type = s(m, "type", "p"); if (!TYPES.contains(type)) throw new Denied("bad block type");
        String content = s(m, "content", ""); if (content.length() > MAX_CONTENT) throw new Denied("block too large");
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, s(m, "page")); var bl = list(p.get("blocks"));
            String bid = s(m, "bid"); if (bid == null || !bid.matches("[a-z0-9]{4,16}") || idx(bl, bid) >= 0) bid = Store.id();
            var nb = Store.newBlock(bid, type, content); if (m.get("lang") != null) nb.put("lang", s(m, "lang"));
            nb.put("by", s.name);
            String after = s(m, "after"); int at = after == null ? bl.size() : after.isEmpty() ? 0 : idx(bl, after) + 1;
            bl.add(Math.max(0, Math.min(at, bl.size())), nb); touch(b, p);
            broadcast(s.bookId, obj("t", "block.new", "page", p.get("id"), "after", after, "block", nb), s);
        }
    }
    void blockSet(Session s, Map<String, Object> m) {
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, s(m, "page")); var bl = list(p.get("blocks"));
            int i = idx(bl, s(m, "bid")); if (i < 0) throw new Denied("no such block");
            var blk = map(bl.get(i)); var ev = obj("t", "block.upd", "page", p.get("id"), "bid", blk.get("id"));
            if (m.get("content") != null) { String c = s(m, "content"); if (c.length() > MAX_CONTENT) throw new Denied("block too large"); blk.put("content", c); ev.put("content", c); }
            if (m.get("type") != null && TYPES.contains(s(m, "type"))) { blk.put("type", s(m, "type")); ev.put("type", s(m, "type")); }
            if (m.get("lang") != null) { blk.put("lang", s(m, "lang")); ev.put("lang", s(m, "lang")); }
            blk.put("ver", l(blk, "ver", 1) + 1); blk.put("by", s.name); ev.put("ver", blk.get("ver")); ev.put("by", s.name);
            touch(b, p); broadcast(s.bookId, ev, s);
        }
    }
    void blockDel(Session s, Map<String, Object> m) {
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, s(m, "page")); var bl = list(p.get("blocks"));
            int i = idx(bl, s(m, "bid")); if (i < 0) return;
            bl.remove(i); touch(b, p);
            broadcast(s.bookId, obj("t", "block.del", "page", p.get("id"), "bid", s(m, "bid")), s);
        }
    }
    void blockMov(Session s, Map<String, Object> m) {
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, s(m, "page")); var bl = list(p.get("blocks"));
            int i = idx(bl, s(m, "bid")); if (i < 0) throw new Denied("no such block");
            var blk = bl.remove(i); String after = s(m, "after", "");
            int at = after.isEmpty() ? 0 : idx(bl, after) + 1; bl.add(Math.max(0, at), blk); touch(b, p);
            broadcast(s.bookId, obj("t", "block.mov", "page", p.get("id"), "bid", s(m, "bid"), "after", after), s);
        }
    }
    void roleSet(Session s, Map<String, Object> m, String role) {
        if (!role.equals("owner")) throw new Denied("owner only");
        String r = s(m, "role", ""); if (!Set.of("editor", "viewer").contains(r)) throw new Denied("bad role");
        synchronized (st) {
            var b = book(s.bookId); var mem = map(b.get("members")); String u = s(m, "user", "");
            if (!mem.containsKey(u) || "owner".equals(mem.get(u))) throw new Denied("cannot change that member");
            mem.put(u, r); st.dirty();
            broadcast(s.bookId, obj("t", "members", "members", members(b)), null);
        }
    }

    // ---------- sources ----------
    void sourceAdd(Session s, Map<String, Object> m, String id, String role) {
        String kind = s(m, "kind", "");
        if (kind.equals("local") && (!role.equals("owner") || "0".equals(System.getenv("BASE_ALLOW_LOCAL")))) throw new Denied("local folders: owner only (or disabled)");
        toast(s, "Indexing…");
        String bid = s.bookId;
        spawn(() -> {
            try {
                var r = Ingest.run(m);
                var src = obj("id", Store.id(), "kind", kind, "title", r.get("title"), "ref", r.get("ref"), "ts", System.currentTimeMillis(), "by", s.name, "docs", r.get("docs"));
                if (r.get("tool") != null) { src.put("tool", r.get("tool")); src.put("args", r.get("args")); }
                if (r.get("gpath") != null) { src.put("gpath", r.get("gpath")); src.put("commits", r.get("commits")); }
                synchronized (st) {
                    var b = book(bid); list(b.get("sources")).add(src); touch(b, null); srcIdx.remove(bid);
                    broadcast(bid, obj("t", "source.new", "source", srcMeta(src)), null);
                }
                reply(s, id, obj("t", "ok"));
            } catch (Exception e) { err(s, id, "source failed: " + e.getMessage()); }
        });
    }
    void sourceSync(Session s, Map<String, Object> m, String id, String role) {
        String bid = s.bookId, sid = s(m, "source", ""); Map<String, Object> req;
        synchronized (st) {
            var src = list(book(bid).get("sources")).stream().map(Json::map).filter(x -> sid.equals(x.get("id"))).findFirst().orElseThrow(() -> new Denied("no such source"));
            String kind = s(src, "kind", "");
            if (kind.equals("text")) throw new Denied("text sources cannot sync");
            if (kind.equals("local") && !role.equals("owner")) throw new Denied("owner only");
            req = obj("kind", kind, "url", src.get("ref"), "repo", src.get("ref"), "path", kind.equals("github") ? src.get("gpath") : src.get("ref"), "commits", src.get("commits"), "tool", src.get("tool"), "args", src.get("args"), "title", src.get("title"), "token", s(m, "token"));
        }
        toast(s, "Syncing…");
        spawn(() -> {
            try {
                var r = Ingest.run(req);
                synchronized (st) {
                    var b = book(bid);
                    for (Object o : list(b.get("sources"))) if (sid.equals(map(o).get("id"))) { var src = map(o); src.put("docs", r.get("docs")); src.put("ts", System.currentTimeMillis()); broadcast(bid, obj("t", "source.new", "source", srcMeta(src)), null); }
                    touch(b, null); srcIdx.remove(bid);
                }
                reply(s, id, obj("t", "ok"));
            } catch (Exception e) { err(s, id, "sync failed: " + e.getMessage()); }
        });
    }
    void sourceDel(Session s, Map<String, Object> m) {
        synchronized (st) {
            var b = book(s.bookId); String sid = s(m, "source", "");
            list(b.get("sources")).removeIf(o -> sid.equals(map(o).get("id"))); touch(b, null); srcIdx.remove(s.bookId);
            broadcast(s.bookId, obj("t", "source.del", "source", sid), null);
        }
    }

    // ---------- RAG ----------
    static String pageText(Map<String, Object> p) {
        var sb = new StringBuilder();
        for (Object o : list(p.get("blocks"))) {
            var b = map(o); String t = s(b, "type", "p"), c = s(b, "content", "");
            switch (t) {
                case "image", "divider", "html", "anim" -> {}
                case "gh" -> { try { var g = map(Json.parse(c)); sb.append(s(g, "title", "")).append("\n").append(s(g, "text", "")).append("\n\n"); } catch (Exception ignored) {} }
                case "h1" -> sb.append("# ").append(c).append("\n\n");
                case "h2" -> sb.append("## ").append(c).append("\n\n");
                default -> sb.append(c).append("\n\n");
            }
        }
        return sb.toString();
    }

    List<Rag.Hit> retrieve(String bid, String q, int k) {
        Rag.Index si = srcIdx.get(bid); var pageChunks = new ArrayList<Rag.Chunk>();
        synchronized (st) {
            var b = book(bid);
            if (si == null) {
                var sc = new ArrayList<Rag.Chunk>();
                for (Object so : list(b.get("sources"))) {
                    var src = map(so);
                    for (Object d : list(src.get("docs"))) sc.addAll(Rag.chunk("src:" + src.get("id"), s(src, "title", ""), s(map(d), "name", ""), s(map(d), "text", "")));
                }
                si = new Rag.Index(sc); srcIdx.put(bid, si);
            }
            for (Object po : list(b.get("pages"))) { var p = map(po); pageChunks.addAll(Rag.chunk("page:" + p.get("id"), "Page: " + p.get("title"), s(p, "title", ""), pageText(p))); }
        }
        var all = new ArrayList<>(si.search(q, k));
        all.addAll(new Rag.Index(pageChunks).search(q, k));
        all.sort((a, c) -> Double.compare(c.score(), a.score()));
        return all.size() > k ? all.subList(0, k) : all;
    }

    static String snip(String t, int n) { t = t.replaceAll("\\s+", " ").trim(); return t.length() > n ? t.substring(0, n) + "…" : t; }

    void search(Session s, Map<String, Object> m, String id) {
        var hits = retrieve(s.bookId, s(m, "q", ""), 12); var out = new ArrayList<Object>(); int n = 1;
        for (var h : hits) out.add(obj("n", n++, "src", h.c().src(), "title", h.c().title(), "ref", h.c().ref(), "snippet", snip(h.c().text(), 160)));
        reply(s, id, obj("t", "search", "hits", out));
    }

    static final String SYS_ASK = "You are BASE, a team knowledge assistant. Answer ONLY from the numbered context. Cite sources inline like [1] [2]. If context is insufficient, say so briefly. Be concise; use short markdown.";

    static int num(Object o, int d) { return o instanceof Number n ? Math.max(-1, Math.min(1_000_000, n.intValue())) : d; }
    /** Summarizes text the user selected on a page. Read-only: nothing is written to the book, any member may use it. */
    void aiSum(Session s, Map<String, Object> m, String id) {
        String text = s(m, "text", "").trim(); if (text.isEmpty()) throw new Denied("nothing selected");
        if (text.length() > 20000) text = text.substring(0, 20000);
        final String src = text;
        spawn(() -> {
            try {
                String out = ai.live() ? ai.complete("Summarize the selected text for a busy teammate: 2-4 short sentences or up to 5 bullets ('- '), whichever is clearer. Keep key numbers and names. Output only the summary.", src, 500)
                        : snip(src, 280);
                reply(s, id, obj("t", "sum", "text", out, "ai", ai.live()));
            } catch (Exception e) { err(s, id, "summary failed: " + e.getMessage()); }
        });
    }

    void ask(Session s, Map<String, Object> m, String id) {
        String q = s(m, "q", "").trim(); if (q.isEmpty()) throw new Denied("empty question");
        String bid = s.bookId;
        spawn(() -> {
            try {
                var hits = retrieve(bid, q, 6);
                var cites = new ArrayList<Object>(); var ctx = new StringBuilder(); int n = 1;
                for (var h : hits) {
                    cites.add(obj("n", n, "src", h.c().src(), "title", h.c().title(), "ref", h.c().ref(), "snippet", snip(h.c().text(), 260)));
                    ctx.append('[').append(n++).append("] ").append(h.c().title()).append(" · ").append(h.c().ref()).append('\n').append(h.c().text()).append("\n\n");
                }
                String text;
                if (hits.isEmpty()) text = "Nothing in this book matches. Add sources (files, links, GitHub, local folder, Composio apps) or write a page first.";
                else if (ai.live()) text = ai.complete(SYS_ASK, "Context:\n" + ctx + "\nQuestion: " + q, 1200);
                else text = extractive(q, hits);
                reply(s, id, obj("t", "answer", "text", text, "cites", cites, "live", ai.live()));
            } catch (Exception e) { err(s, id, "ask failed: " + e.getMessage()); }
        });
    }

    static String extractive(String q, List<Rag.Hit> hits) {
        var qs = new HashSet<>(Arrays.asList(Rag.tok(q)));
        record Sc(double v, String t, int n) {}
        var all = new ArrayList<Sc>(); int n = 1;
        for (var h : hits) {
            for (String sent : h.c().text().split("(?<=[.!?])\\s+|\\n+")) {
                sent = sent.trim(); if (sent.length() < 25) continue;
                double ov = 0; for (String t : Rag.tok(sent)) if (qs.contains(t)) ov++;
                if (ov > 0) all.add(new Sc(ov / Math.sqrt(sent.length()), sent, n));
            }
            n++;
        }
        all.sort((a, b) -> Double.compare(b.v, a.v));
        var sb = new StringBuilder("_Offline mode (no LLM key) — best matching passages:_\n\n"); var seen = new HashSet<String>(); int k = 0;
        for (var x : all) if (seen.add(x.t) && k++ < 4) sb.append("- ").append(snip(x.t, 220)).append(" [").append(x.n).append("]\n");
        if (k == 0) sb.append("- ").append(snip(hits.get(0).c().text(), 220)).append(" [1]\n");
        return sb.toString();
    }

    // ---------- AI authoring ----------
    static final String SYS_PAGE = """
        You write team documentation as markdown for the BASE team book. Conventions:
        '# Title' first line; '## Section' headings; short paragraphs; '- ' lists; '- [ ] ' tasks; '> [!note] text' for callouts;
        ```diagram blocks hold flow lines like 'Client -> Server: request' (chains allowed: 'A -> B -> C'; shapes A[rect] A(pill) A{decision});
        ```html blocks hold small self-contained visuals (inline CSS/JS, no external assets); ```anim blocks hold animated self-contained html/css/js;
        other fenced blocks are code with a language tag. Prefer diagrams and visuals over walls of text. Use the provided context, never invent facts. Output markdown only.""";

    static String unfence(String s) { return s.replaceFirst("(?s)^```[a-zA-Z]*\\n", "").replaceFirst("(?s)\\n?```\\s*$", "").trim(); }

    void aiPage(Session s, Map<String, Object> m, String id) {
        String prompt = s(m, "prompt", "").trim(); if (prompt.isEmpty()) throw new Denied("empty prompt");
        String bid = s.bookId;
        toast(s, ai.live() ? "Writing page…" : "AI offline mode: set OPENROUTER_API_KEY for full generation");
        spawn(() -> {
            try {
                var hits = retrieve(bid, prompt, 6); var ctx = new StringBuilder();
                for (var h : hits) ctx.append("- ").append(h.c().title()).append(" (").append(h.c().ref()).append("): ").append(snip(h.c().text(), 500)).append('\n');
                String md = ai.live() ? ai.complete(SYS_PAGE, "Write a page: " + prompt + "\n\nContext from the team's sources:\n" + ctx, 4000)
                        : "# " + prompt + "\n\n> [!note] Draft skeleton generated offline. Set OPENROUTER_API_KEY for full AI writing.\n\n## Overview\n\nDescribe the goal and audience.\n\n## Flow\n\n```diagram\nClient -> Server: request\nServer -> Client: response\n```\n\n## From your sources\n\n" + (ctx.length() == 0 ? "- (no matching sources)\n" : ctx) + "\n## Next steps\n\n- [ ] Review with the team\n";
                md = md.replaceFirst("(?s)^```(markdown|md)\\n", "").replaceFirst("(?s)\\n```\\s*$", "");
                var m2 = obj("md", md);
                pageCreate(s, m2);
                reply(s, id, obj("t", "ok"));
            } catch (Exception e) { err(s, id, "ai failed: " + e.getMessage()); }
        });
    }

    void aiBlock(Session s, Map<String, Object> m, String id) {
        String action = s(m, "action", ""), bid = s.bookId, pid = s(m, "page"), blk = s(m, "bid");
        String content, ptext; String type;
        synchronized (st) {
            var p = page(book(bid), pid); var bl = list(p.get("blocks")); int i = idx(bl, blk);
            if (i < 0) throw new Denied("no such block");
            content = s(map(bl.get(i)), "content", ""); type = s(map(bl.get(i)), "type", "p"); ptext = pageText(p);
        }
        toast(s, ai.live() ? "✦ Working…" : "AI offline mode: simple heuristics (set OPENROUTER_API_KEY)");
        spawn(() -> {
            try {
                switch (action) {
                    case "improve" -> {
                        String out = ai.live() ? ai.complete("Rewrite the text to be clearer and tighter. Keep meaning and language. Inline markdown allowed. Output only the rewritten text.", content, 1500) : content.replaceAll("[ \\t]+", " ").trim();
                        setForced(s, pid, blk, out);
                    }
                    case "summarize" -> {
                        String out = ai.live() ? ai.complete("Summarize this document in 3-5 crisp sentences for a busy teammate. Output only the summary.", ptext, 600)
                                : snip(ptext.replaceAll("[#>*\\-]", ""), 400);
                        addForced(s, pid, "", "callout", "**Summary.** " + out, null);
                    }
                    case "diagram" -> {
                        String src = content.isBlank() ? ptext : content;
                        String out = ai.live() ? unfence(ai.complete("Convert the text into a flow diagram DSL. Lines like 'Client -> Server: request'; chains 'A -> B -> C'; shapes A[rect] A(pill) A{decision}. 5-12 nodes. Output ONLY the DSL lines.", src, 700))
                                : offlineDiagram(src);
                        addForced(s, pid, blk, "diagram", out, null);
                    }
                    case "visual" -> {
                        String src = content.isBlank() ? ptext : content;
                        String out = ai.live() ? htmlViz("Make a visual that illustrates this text:\n" + snip(src, 3000), "", false, false) : offlineUi(snip(src, 200));
                        addForced(s, pid, blk, "html", out, null);
                    }
                    case "explain" -> {
                        String out = ai.live() ? ai.complete("Explain this " + type + " to a new teammate in a short paragraph. Output only the explanation.", content, 700) : "Explanation needs an LLM key (OPENROUTER_API_KEY).";
                        addForced(s, pid, blk, "quote", out, null);
                    }
                    default -> throw new Denied("unknown AI action");
                }
                reply(s, id, obj("t", "ok"));
            } catch (Exception e) { err(s, id, "ai failed: " + e.getMessage()); }
        });
    }
    // ---------- prompt → diagram / HTML visual / animation (generate or modify in place) ----------
    static final String VIZ_DIAGRAM = "You write a flow diagram DSL. One edge per line: 'A -> B: label'; chains 'A -> B -> C'; node shapes Id[Label] (box), Id(Label) (pill), Id{Label} (decision); optional first line 'direction: LR' or 'direction: TB'. Output ONLY the DSL lines, no fences, no prose.";
    static final String VIZ_RULES = " Rules: output an HTML FRAGMENT only (no <!DOCTYPE>, <html>, <head> or <body> tags); keep it compact (under ~120 lines); fixed height 220-340px, never 100vh/min-height:100vh; plain vanilla JS only, declare anything you reassign with let (never reassign a const), define every variable/function before use, no external fonts/images/CDNs; it must run with zero console errors in a sandboxed iframe. Output ONLY the code, no fences, no prose.";
    static final String VIZ_PLAN_FIRST = " Before the code, write an HTML comment <!-- PLAN: ... --> that restates the request as concrete requirements: every element and how many, what moves where, in what order, and the rules/logic it must follow. Then implement exactly that plan, making the logic visibly correct (e.g. replies return to the sender that asked, counts match the request).";
    static final String VIZ_SCENE = """
        You turn an animation request into a FLOW SCENE: JSON describing a system or process, which a built-in engine animates.
        First understand the request: list every actor/component and HOW MANY of each ("5 clients" = 5 nodes in group "clients"), what travels between them (requests, data, messages, jobs, payments...), the exact order of hops, and the rules (round-robin / least-loaded / random / broadcast routing, replies returning to the sender, processing time, failure rate).
        Then output ONLY this JSON (no prose, no fences):
        {"scene":1,"title":"short title","theme":"dark" or "light","every":ms between new journeys (300-2000),
         "groups":[{"id":"...","label":"..."}],          // columns, left to right, in flow order
         "nodes":[{"id":"...","label":"...","group":"<group id>","shape":"box|pill|db|user"}],
         "steps":[{"from":"<group or node id, first step only>","to":"<node id | group id | back | origin>","label":"what is sent (1-3 words)","pick":"round-robin|least|random|all","wait":ms processing on arrival,"fail":0-1 error chance,"p":0-1 chance this step happens,"otherwise":step number to jump to when it does not,"ms":travel ms}]}
        How the engine works: it keeps starting journeys at the first step's "from" (rotating through that group's members). Each step moves the item from where it is now to "to". If "to" is a group, "pick" chooses the member ("all" = broadcast copies that each continue). "back" returns to the node the item came from on the matching earlier hop, so responses reach the right client; "origin" jumps to the journey's first node. Use "wait" for processing (servers 300-800, databases 200-500). Every id used in steps must exist. Count exactly what the user asked for; when they say "multiple" pick 3-4. Use 2-6 groups, at most 40 nodes. Only use "fail" if errors/retries are mentioned. Use "p" + "otherwise" for conditional paths: a cache that hits 70% of the time = the database step gets "p":0.3 and "otherwise" = the step number after the database round-trip (step numbers start at 1).
        Optional "show":{"title":true,"controls":true,"groups":true,"links":true,"counters":true,"caption":true,"legend":true,"stats":true}: set a key to false only when the user asks to hide that part (e.g. "no stats", "hide the legend", "only the animation" = all false).
        If the request is NOT about things moving between parts of a system or process (e.g. spinner, text effect, bouncing ball, chart, art), output {"custom":true,"plan":"<detailed plan of what to draw, how it moves and why>"} instead.
        Example. Request: "5 clients hitting 2 servers through a load balancer, servers read from a database"
        {"scene":1,"title":"Load balancer, round-robin","theme":"dark","every":700,
         "groups":[{"id":"clients","label":"Clients"},{"id":"lb","label":"Load balancer"},{"id":"servers","label":"Servers"},{"id":"data","label":"Database"}],
         "nodes":[{"id":"c1","label":"Client 1","group":"clients","shape":"user"},{"id":"c2","label":"Client 2","group":"clients","shape":"user"},{"id":"c3","label":"Client 3","group":"clients","shape":"user"},{"id":"c4","label":"Client 4","group":"clients","shape":"user"},{"id":"c5","label":"Client 5","group":"clients","shape":"user"},{"id":"lb1","label":"LB","group":"lb","shape":"pill"},{"id":"s1","label":"Server 1","group":"servers"},{"id":"s2","label":"Server 2","group":"servers"},{"id":"db","label":"Postgres","group":"data","shape":"db"}],
         "steps":[{"from":"clients","to":"lb","label":"request"},{"to":"servers","pick":"round-robin","label":"forward"},{"to":"db","label":"query","wait":250},{"to":"back","label":"rows","wait":300},{"to":"back","label":"response"},{"to":"back","label":"response"}]}
        With a cache that hits 70% of the time the steps would be: request, forward, {"to":"cache","label":"lookup","wait":100}, {"to":"db","label":"cache miss","p":0.3,"otherwise":6,"wait":250}, {"to":"back","label":"rows"}, {"to":"back","label":"value"}, {"to":"back","label":"response"}, {"to":"back","label":"response"}.
        """;
    static final String VIZ_UI = """
        You turn a request for a visual (dashboard, stats, chart, pricing, comparison, timeline, process, table, checklist, summary card...) into a VISUAL SPEC: JSON that a built-in renderer draws.
        First understand the request: what the reader must see, which sections, how many items of each, and the actual numbers/text. Invent realistic, internally consistent data when none is given (totals add up, percentages sum to 100, trends match the words like "growing").
        Then output ONLY this JSON (no prose, no fences):
        {"ui":1,"title":"...","subtitle":"optional one line","theme":"light" or "dark","accent":"#hex","cols":1-4,
         "show":{"title":true,"subtitle":true,"values":true,"legend":true,"grid":true},
         "blocks":[ ...in reading order; each may have "title", "span" (how many of the cols it covers), "hidden":true... ]}
        Block types:
         {"type":"stats","items":[{"label":"Revenue","value":"$48.2k","delta":"+12%"}]}            KPI numbers (delta starting with - shows red)
         {"type":"cards","items":[{"title":"Pro","value":"$19","sub":"/mo","points":["..."],"cta":"Choose","highlight":true,"badge":"Popular"}]}   pricing tiers, plans, features, profiles
         {"type":"bar"|"line"|"pie","title":"...","labels":["Jan","Feb"],"series":[{"name":"2025","data":[12,18]}]}   charts; pie uses the first series
         {"type":"table","columns":["..."],"rows":[["..."]]}
         {"type":"progress","items":[{"label":"...","value":0-100}]}
         {"type":"steps","items":[{"title":"...","text":"..."}]}       processes, timelines, roadmaps
         {"type":"list","style":"check|bullet|number","items":["..."]}
         {"type":"compare","items":[{"title":"Option A","points":["..."]},{"title":"Option B","points":["..."]}]}
         {"type":"callout","tone":"info|good|warn|bad","text":"..."}
         {"type":"heading"|"text","text":"..."}
        Use exactly the counts the user asks for ("3 tiers" = 3 cards). Pick the block types that best show the request; a dashboard usually = stats + 1-2 charts (+ table). Layout: cols 2-3 for dashboards with charts side by side (span 1 each, stats/table span all cols), cols 1 for a single card or list.
        "show": set a key to false only when the user asks to hide it (e.g. "no numbers on the chart" = values false). To hide one section set "hidden":true on that block instead of deleting it.
        If the request truly cannot be drawn with these blocks (custom drawing, game, interactive widget, art, calculator), output {"custom":true,"plan":"<detailed plan of what to build and how it behaves>"} instead.
        Example. Request: "pricing card with 3 tiers"
        {"ui":1,"title":"Simple pricing","subtitle":"Pick the plan that fits your team","theme":"light","accent":"#4f46e5","cols":1,
         "blocks":[{"type":"cards","items":[{"title":"Starter","value":"$0","sub":"/mo","points":["1 project","Community support"],"cta":"Start free"},{"title":"Pro","value":"$19","sub":"/mo","points":["Unlimited projects","Priority support","Analytics"],"cta":"Go Pro","highlight":true,"badge":"Popular"},{"title":"Team","value":"$49","sub":"/mo","points":["Everything in Pro","SSO","Admin controls"],"cta":"Contact sales"}]}]}
        """;
    static final String VIZ_HTML = "You write ONE small self-contained HTML visual (inline <style>, optional small <script>), clean modern look, responsive width." + VIZ_RULES;
    static final String VIZ_ANIM = "You write ONE small self-contained ANIMATED HTML snippet (prefer CSS @keyframes; small vanilla JS only if needed), looping smoothly, clean modern look, responsive width. Show live flow/motion that matches the request (e.g. packets moving between labeled nodes)." + VIZ_RULES;

    void aiViz(Session s, Map<String, Object> m, String id) {
        String bid = s.bookId, pid = s(m, "page"), blk = s(m, "bid"), prompt = s(m, "prompt", "").trim();
        String mode = s(m, "mode", "new"); boolean modify = mode.equals("modify"), fix = mode.equals("fix");
        if (prompt.isEmpty() && !fix) throw new Denied("type a prompt first");
        if (prompt.length() > 4000) throw new Denied("prompt too long");
        String content, type;
        synchronized (st) {
            var p = page(book(bid), pid); if (p == null) throw new Denied("no such page");
            var bl = list(p.get("blocks")); int i = idx(bl, blk); if (i < 0) throw new Denied("no such block");
            content = s(map(bl.get(i)), "content", ""); type = s(map(bl.get(i)), "type", "html");
        }
        if (!Set.of("diagram", "html", "anim").contains(type)) throw new Denied("prompting works on diagram, visual and animation blocks");
        final String cur = content, ty = type;
        spawn(() -> {
            try {
                String out;
                if (ai.live()) out = ty.equals("anim") ? animViz(prompt, cur, modify, fix) : ty.equals("html") ? htmlViz(prompt, cur, modify, fix) : codeViz(ty, prompt, cur, modify, fix);
                else if (fix) throw new Exception("auto-fix needs OPENROUTER_API_KEY");
                else if (ty.equals("anim") && (!modify || cur.isBlank() || isScene(cur))) out = offlineScene(prompt, modify ? cur : "");
                else if (ty.equals("html") && (!modify || cur.isBlank() || isUi(cur))) out = offlineUi(prompt);
                else out = offlineViz(ty, prompt, modify ? cur : "");
                if (out.isBlank()) throw new Exception("empty result");
                if (out.length() > MAX_CONTENT) throw new Exception("result too large");
                synchronized (st) {
                    var b = book(bid); var p = page(b, pid); var bl = list(p.get("blocks")); int i = idx(bl, blk);
                    if (i < 0) throw new Exception("block was deleted");
                    var x = map(bl.get(i)); x.put("content", out); if (!fix) x.put("prompt", prompt); x.put("ver", l(x, "ver", 1) + 1); x.put("by", s.name + " ✦"); touch(b, p);
                    broadcast(bid, obj("t", "block.upd", "page", pid, "bid", blk, "content", out, "prompt", s(x, "prompt", ""), "ver", x.get("ver"), "by", x.get("by"), "force", true), null);
                }
                reply(s, id, obj("t", "ok", "offline", !ai.live()));
            } catch (Exception e) { err(s, id, "AI failed: " + e.getMessage()); }
        });
    }

    /** Diagram DSL or free-form HTML. HTML must open with a PLAN comment so the model works out the logic before coding. */
    String codeViz(String ty, String prompt, String cur, boolean modify, boolean fix) throws Exception {
        String sys = ty.equals("diagram") ? VIZ_DIAGRAM : (ty.equals("anim") ? VIZ_ANIM : VIZ_HTML) + VIZ_PLAN_FIRST;
        String user = fix ? "This code fails in the browser with: " + prompt + "\n\nCode:\n" + cur + "\n\nFind the cause, fix it, and return the full corrected version that runs with zero errors."
                : modify && !cur.isBlank()
                ? "Current " + (ty.equals("diagram") ? "diagram DSL" : "HTML") + ":\n\n" + cur + "\n\nChange request: " + prompt + "\n\nApply exactly this change, keep everything else, and return the full updated version."
                : "Request: " + prompt;
        return unfence(ai.complete(sys, user, ty.equals("diagram") ? 900 : 3000));
    }

    /** Animations: the model describes a flow scene (JSON) that web/flow.js animates; non-flow requests fall back to plan-first custom code. */
    String animViz(String prompt, String cur, boolean modify, boolean fix) throws Exception {
        boolean scene = isScene(cur);
        if ((modify || fix) && !cur.isBlank() && !scene) return codeViz("anim", prompt, cur, modify, fix);
        String user = fix ? "This scene fails with: " + prompt + "\n\nScene:\n" + cur + "\n\nReturn the corrected scene JSON."
                : modify && scene ? "Current scene:\n" + cur + "\n\nChange request: " + prompt + "\n\nApply exactly this change (add/remove/rename nodes, steps, rules, timing, theme as needed), keep everything else, and return the full updated scene JSON."
                : "Request: " + prompt;
        String raw = ai.complete(VIZ_SCENE, user, 2500);
        for (int attempt = 0; ; attempt++) {
            Map<String, Object> j;
            try { j = map(Json.parse(extractJson(raw))); } catch (Exception e) { j = null; }
            if (j != null && Boolean.TRUE.equals(j.get("custom"))) {
                String plan = s(j, "plan", prompt);
                return unfence(ai.complete(VIZ_ANIM + VIZ_PLAN_FIRST, "Request: " + prompt + "\n\nPlan to implement exactly:\n" + plan, 3000));
            }
            var problems = j == null ? List.of("output was not valid JSON") : sceneProblems(j);
            if (problems.isEmpty()) { j.putIfAbsent("scene", 1L); return prettyScene(j); }
            if (attempt >= 1) throw new Exception("the model returned an invalid scene (" + String.join("; ", problems) + "). Try rephrasing.");
            raw = ai.complete(VIZ_SCENE, user + "\n\nYour previous answer had these problems: " + String.join("; ", problems) + "\nPrevious answer:\n" + raw + "\n\nReturn corrected JSON only.", 2500);
        }
    }

    /** HTML visuals: the model describes a visual spec (JSON) that web/ui.js draws; requests it cannot express fall back to plan-first custom code. */
    String htmlViz(String prompt, String cur, boolean modify, boolean fix) throws Exception {
        boolean spec = isUi(cur);
        if ((modify || fix) && !cur.isBlank() && !spec) return codeViz("html", prompt, cur, modify, fix);
        String user = fix ? "This visual spec fails with: " + prompt + "\n\nSpec:\n" + cur + "\n\nReturn the corrected spec JSON."
                : modify && spec ? "Current visual spec:\n" + cur + "\n\nChange request: " + prompt + "\n\nApply exactly this change (add/remove/edit blocks, data, layout, theme, show flags as needed), keep everything else, and return the full updated spec JSON."
                : "Request: " + prompt;
        String raw = ai.complete(VIZ_UI, user, 2500);
        for (int attempt = 0; ; attempt++) {
            Map<String, Object> j;
            try { j = map(Json.parse(extractJson(raw))); } catch (Exception e) { j = null; }
            if (j != null && Boolean.TRUE.equals(j.get("custom"))) return unfence(ai.complete(VIZ_HTML + VIZ_PLAN_FIRST, "Request: " + prompt + "\n\nPlan to implement exactly:\n" + s(j, "plan", prompt), 3000));
            var problems = j == null ? List.of("output was not valid JSON") : uiProblems(j);
            if (problems.isEmpty()) { j.remove("ui"); var o = new LinkedHashMap<String, Object>(); o.put("ui", 1L); o.putAll(j); return prettyScene(o); }
            if (attempt >= 1) throw new Exception("the model returned an invalid visual (" + String.join("; ", problems) + "). Try rephrasing.");
            raw = ai.complete(VIZ_UI, user + "\n\nYour previous answer had these problems: " + String.join("; ", problems) + "\nPrevious answer:\n" + raw + "\n\nReturn corrected JSON only.", 2500);
        }
    }
    static boolean isUi(String c) { String t = c == null ? "" : c.trim(); return t.startsWith("{") && t.contains("\"ui\"") && t.contains("\"blocks\""); }
    static final Set<String> UI_TYPES = Set.of("stats", "cards", "bar", "line", "pie", "table", "progress", "steps", "list", "compare", "callout", "heading", "text", "chart", "donut", "timeline", "kpi");
    static List<String> uiProblems(Map<String, Object> j) {
        var out = new ArrayList<String>(); var blocks = list(j.get("blocks"));
        if (blocks.isEmpty()) out.add("\"blocks\" is missing or empty");
        if (blocks.size() > 30) out.add("too many blocks (max 30)");
        for (int i = 0; i < blocks.size(); i++) { var b = map(blocks.get(i)); String t = s(b, "type", ""); String w = "block " + (i + 1) + " (" + t + ")";
            if (!UI_TYPES.contains(t)) { out.add(w + ": unknown type, use one of stats, cards, bar, line, pie, table, progress, steps, list, compare, callout, heading, text"); continue; }
            if (Set.of("stats", "cards", "progress", "steps", "list", "compare").contains(t) && list(b.get("items")).isEmpty()) out.add(w + " needs a non-empty \"items\" array");
            if (Set.of("bar", "line", "pie", "chart", "donut").contains(t)) {
                var ser = list(b.get("series")); if (ser.isEmpty() && list(b.get("data")).isEmpty() && list(b.get("items")).isEmpty()) out.add(w + " needs \"series\":[{\"name\",\"data\":[numbers]}]");
                for (Object so : ser) for (Object v : list(map(so).get("data"))) if (!(v instanceof Number)) { out.add(w + ": series data must be plain numbers"); break; }
                int nl = list(b.get("labels")).size(); if (nl > 0) for (Object so : ser) if (list(map(so).get("data")).size() != nl) { out.add(w + ": each series needs exactly " + nl + " values to match labels"); break; } }
            if (t.equals("table") && (list(b.get("columns")).isEmpty() || list(b.get("rows")).isEmpty())) out.add(w + " needs \"columns\" and \"rows\"");
            if (Set.of("callout", "heading", "text").contains(t) && s(b, "text", s(b, "title", "")).isBlank()) out.add(w + " needs \"text\""); }
        return out;
    }
    /** Offline: a titled steps/list card from the prompt's parts. */
    static String offlineUi(String prompt) {
        String html = offlineViz("diagram", prompt, "");
        var items = new ArrayList<Object>();
        for (var mt : java.util.regex.Pattern.compile("\\[([^\\]]+)\\]").matcher(html).results().toList()) { String l = mt.group(1); if (items.stream().noneMatch(x -> l.equals(map(x).get("title")))) items.add(obj("title", l)); }
        if (items.isEmpty()) items.add(obj("title", snip(prompt, 80)));
        var blocks = new ArrayList<Object>(); blocks.add(obj("type", "steps", "items", items));
        return prettyScene(obj("ui", 1L, "title", snip(prompt, 60), "theme", prompt.matches("(?i).*\\b(dark|night)\\b.*") ? "dark" : "light", "cols", 1L, "blocks", blocks));
    }

    static boolean isScene(String c) { String t = c == null ? "" : c.trim(); return t.startsWith("{") && t.contains("\"steps\"") && t.contains("\"nodes\""); }
    static String extractJson(String raw) { String t = unfence(raw.trim()); int a = t.indexOf('{'), b = t.lastIndexOf('}'); return a >= 0 && b > a ? t.substring(a, b + 1) : t; }

    static List<String> sceneProblems(Map<String, Object> j) {
        var out = new ArrayList<String>(); var ids = new HashSet<String>(); var groups = new HashSet<String>();
        var nodes = list(j.get("nodes")); var steps = list(j.get("steps"));
        if (nodes.isEmpty()) out.add("\"nodes\" is missing or empty");
        if (steps.isEmpty()) out.add("\"steps\" is missing or empty");
        if (nodes.size() > 40) out.add("too many nodes (max 40)");
        for (Object o : nodes) { var n = map(o); String id = s(n, "id"); if (id == null || id.isBlank()) { out.add("a node has no id"); continue; }
            if (!ids.add(id)) out.add("duplicate node id " + id); groups.add(s(n, "group", id)); }
        for (int i = 0; i < steps.size(); i++) { var st = map(steps.get(i));
            for (String k : List.of("from", "to")) { String r = s(st, k); if (r == null) { if (k.equals("to")) out.add("step " + (i + 1) + " has no \"to\""); continue; }
                if (!(ids.contains(r) || groups.contains(r) || r.equals("back") || r.equals("origin"))) out.add("step " + (i + 1) + " " + k + " \"" + r + "\" is not a node id or group id"); }
            if (i == 0 && List.of("back", "origin").contains(s(st, "to", ""))) out.add("the first step cannot go \"back\"");
            if (st.get("otherwise") instanceof Number o && (o.intValue() <= i + 1 || o.intValue() > steps.size() + 1)) out.add("step " + (i + 1) + " \"otherwise\" must be a later step number (" + (i + 2) + "-" + (steps.size() + 1) + ")"); }
        return out;
    }

    /** Readable, hand-editable JSON: one node / step per line. */
    static String prettyScene(Map<String, Object> j) {
        var sb = new StringBuilder("{\n"); var keys = new ArrayList<>(j.keySet());
        for (int i = 0; i < keys.size(); i++) { String k = keys.get(i); Object v = j.get(k);
            sb.append("  ").append(Json.str(k)).append(": ");
            if (v instanceof List<?> lst && !lst.isEmpty() && lst.get(0) instanceof Map) {
                sb.append("[\n"); for (int q = 0; q < lst.size(); q++) sb.append("    ").append(Json.str(lst.get(q))).append(q < lst.size() - 1 ? ",\n" : "\n"); sb.append("  ]");
            } else sb.append(Json.str(v));
            sb.append(i < keys.size() - 1 ? ",\n" : "\n"); }
        return sb.append("}").toString();
    }

    /** Offline: chain the names found in the prompt into a scene (with replies when asked). */
    static String offlineScene(String prompt, String cur) {
        String html = offlineViz("diagram", prompt, ""); // reuse the name extraction: "A[Label] -> B[Label]" lines
        var labels = new ArrayList<String>();
        for (var mt : java.util.regex.Pattern.compile("\\[([^\\]]+)\\]").matcher(html).results().toList()) if (!labels.contains(mt.group(1))) labels.add(mt.group(1));
        if (labels.size() < 2) labels = new ArrayList<>(List.of("Client", "Server"));
        var nodes = new ArrayList<Object>(); var steps = new ArrayList<Object>();
        for (int i = 0; i < labels.size(); i++) nodes.add(obj("id", "n" + i, "label", labels.get(i)));
        for (int i = 1; i < labels.size(); i++) steps.add(i == 1 ? obj("from", "n0", "to", "n1", "label", "request") : obj("to", "n" + i, "label", "forward"));
        if (prompt.matches("(?is).*\\b(back|reply|replies|response|respond|both|return)\\b.*")) for (int i = 1; i < labels.size(); i++) steps.add(obj("to", "back", "label", "response"));
        return prettyScene(obj("scene", 1L, "title", snip(prompt, 60), "theme", prompt.matches("(?i).*\\blight\\b.*") ? "light" : "dark", "nodes", nodes, "steps", steps));
    }

    /** No-LLM fallback: pulls node names out of the prompt ("client to server to db", "A -> B", "login, verify, done"). */
    static String offlineViz(String type, String prompt, String cur) {
        String pr = prompt.replaceAll("[\"'`]", "").trim();
        var nodes = new ArrayList<String>();
        String body = pr.replaceFirst("(?i)^(make|create|draw|show|build|add|generate|animate|an?|the|me|\\s)+", "")
                .replaceFirst("(?i)^(animation|visual|diagram|flow|chart|of|showing|between|for|\\s)+", "");
        for (String part : body.split("(?i)\\s*(->|→|=>|,|;|\\bthen\\b|\\bto\\b|\\band\\b|\\bvia\\b|\\bthrough\\b)\\s*")) {
            String n = part.replaceAll("[\\[\\](){}:<>]", "")
                    .replaceFirst("(?i)^.*\\b(from|between)\\s+", "")
                    .replaceAll("(?i)\\b(dark|light|night|colou?rful|animated|simple|small|big|smooth|slow(ly)?|fast|packets?|data|messages?|requests?|flowing|flows?|moving|going|sending|travell?ing|arrows?|dots?|with|showing|tiers?|steps?)\\b", " ")
                    .replaceAll("\\s+", " ").trim();
            if (n.matches("(?i)(back|again|reply|replies|response|both ways?|two.?way)")) continue;
            if (!n.isEmpty() && n.length() <= 40 && nodes.size() < 8) nodes.add(Character.toUpperCase(n.charAt(0)) + n.substring(1));
        }
        if (type.equals("diagram")) {
            if (!cur.isBlank() && nodes.size() == 1) { // modify: attach the new node after the last node in the diagram
                String[] ls = cur.trim().split("\n"); String last = ls[ls.length - 1].replaceFirst(":.*$", ""); String[] ps = last.split("->");
                String tail = ps[ps.length - 1].trim().replaceAll("[\\[({].*$", "");
                return cur.trim() + "\n" + tail + " -> " + nodes.get(0).replaceAll("\\s+", "_") + "[" + nodes.get(0) + "]";
            }
            if (nodes.size() < 2) return cur.isBlank() ? "Start -> " + (nodes.isEmpty() ? "Step" : nodes.get(0).replaceAll("\\s+", "_") + "[" + nodes.get(0) + "]") + " -> Done" : cur;
            var sb = new StringBuilder(cur.isBlank() ? "" : cur.trim() + "\n");
            for (int i = 0; i + 1 < nodes.size(); i++) { String a = nodes.get(i), b = nodes.get(i + 1);
                sb.append(a.replaceAll("\\s+", "_")).append("[").append(a).append("] -> ").append(b.replaceAll("\\s+", "_")).append("[").append(b).append("]\n"); }
            return sb.toString().trim();
        }
        if (nodes.size() < 2) nodes = new ArrayList<>(List.of("Client", "Server"));
        boolean dark = pr.matches("(?i).*\\b(dark|night|black)\\b.*");
        String bg = dark ? "#0f172a" : "#f6f7fb", line = dark ? "#334155" : "#c7cbe0", fg = dark ? "#e2e8f0" : "#1b1f2a";
        String[] cols = {"#4f46e5", "#0ea5e9", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444"};
        var row = new StringBuilder();
        for (int i = 0; i < nodes.size(); i++) {
            if (i > 0) row.append(type.equals("anim") ? "<div class=w><i class=p></i><i class=p></i>" + (pr.matches("(?i).*\\b(back|reply|response|both|two.?way)\\b.*") ? "<i class=\"p r\"></i>" : "") + "</div>" : "<div class=w></div>");
            row.append("<div class=n style=\"background:").append(cols[i % cols.length]).append("\">").append(esc(nodes.get(i))).append("</div>");
        }
        return "<style>body{margin:0;display:grid;place-items:center;min-height:160px;font:600 14px system-ui;background:" + bg + ";color:" + fg + "}"
                + ".row{display:flex;align-items:center;width:min(720px,94vw);flex-wrap:nowrap}.n{padding:12px 14px;border-radius:12px;color:#fff;white-space:nowrap;box-shadow:0 4px 14px #0002}"
                + ".w{position:relative;flex:1;min-width:30px;height:2px;background:" + line + ";margin:0 8px}"
                + ".p{position:absolute;top:-6px;width:14px;height:14px;border-radius:4px;background:#f59e0b;animation:g 2.2s linear infinite}.p:nth-child(2){animation-delay:1.1s}"
                + ".r{background:#10b981;top:8px;animation-name:b;animation-delay:.5s}@keyframes g{from{left:0}to{left:calc(100% - 14px)}}@keyframes b{from{left:calc(100% - 14px)}to{left:0}}"
                + "</style><div class=row>" + row + "</div>";
    }

    static String esc(String s) { return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"); }
    static String offlineDiagram(String src) {
        var sb = new StringBuilder(); var heads = new ArrayList<String>();
        for (String l : src.split("\n")) { l = l.trim(); if (l.startsWith("#")) heads.add(l.replaceFirst("^#+\\s*", "").replaceAll("[\\[\\](){}:>]", "")); }
        if (heads.size() < 2) return "Start -> Step 1 -> Step 2 -> Done";
        for (int i = 0; i + 1 < heads.size() && i < 8; i++) sb.append(heads.get(i).replaceAll("\\s+", "_")).append("[").append(heads.get(i)).append("] -> ").append(heads.get(i + 1).replaceAll("\\s+", "_")).append("[").append(heads.get(i + 1)).append("]\n");
        return sb.toString().trim();
    }
    void setForced(Session s, String pid, String blk, String content) {
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, pid); var bl = list(p.get("blocks")); int i = idx(bl, blk); if (i < 0) return;
            var x = map(bl.get(i)); x.put("content", content); x.put("ver", l(x, "ver", 1) + 1); x.put("by", "AI"); touch(b, p);
            broadcast(s.bookId, obj("t", "block.upd", "page", pid, "bid", blk, "content", content, "ver", x.get("ver"), "by", "AI", "force", true), null);
        }
    }
    void addForced(Session s, String pid, String after, String type, String content, String lang) {
        synchronized (st) {
            var b = book(s.bookId); var p = page(b, pid); var bl = list(p.get("blocks"));
            var nb = Store.newBlock(null, type, content); nb.put("by", "AI");
            int at = after.isEmpty() ? 0 : idx(bl, after) + 1; bl.add(Math.max(0, Math.min(at, bl.size())), nb); touch(b, p);
            broadcast(s.bookId, obj("t", "block.new", "page", pid, "after", after, "block", nb), null);
        }
    }

    // ---------- GitHub refs ----------
    void ghResolve(Session s, Map<String, Object> m, String id) {
        spawn(() -> {
            try {
                var ref = m.get("ref") instanceof Map ? map(m.get("ref")) : Gh.parse(s(m, "kind", "file"), s(m, "spec", ""));
                reply(s, id, obj("t", "gh", "content", Gh.resolve(ref, s(m, "token"))));
            } catch (Exception e) { err(s, id, "github: " + e.getMessage()); }
        });
    }

    // ---------- decks (collaborative slides) ----------
    static final String SYS_DECK = """
        You design slide decks as markdown for the BASE team book. Rules: first slide '# Deck title' + one subtitle line.
        Slides are separated by a line containing only '---'. Each later slide: '## Slide title' then at most 5 short bullets ('- '),
        OR one ```diagram block (flow lines like 'A -> B: label'), OR one small ```html / ```anim visual (self-contained, inline CSS/JS). Max one visual per slide.
        6-10 slides, one idea each, concrete words, no filler. Use the context; never invent facts. Output markdown only.""";
    static final String SYS_SLIDE = "Write ONE slide as markdown: '## Title' then at most 5 short bullets, or one ```diagram / ```html block. No '---'. Use the context; never invent facts. Output markdown only.";

    void aiDeck(Session s, Map<String, Object> m, String id) {
        String prompt = s(m, "prompt", "").trim(), from = s(m, "page"), bid = s.bookId;
        if (prompt.isEmpty() && from == null) throw new Denied("give a topic");
        toast(s, ai.live() ? "✦ Designing deck…" : "AI offline mode: skeleton deck (set OPENROUTER_API_KEY)");
        spawn(() -> {
            try {
                String doc = "", title = prompt;
                if (from != null) synchronized (st) { var p = page(book(bid), from); doc = pageText(p); if (title.isEmpty()) title = s(p, "title", "Deck"); }
                var hits = retrieve(bid, title, 5); var ctx = new StringBuilder();
                for (var h : hits) ctx.append("- ").append(h.c().title()).append(": ").append(snip(h.c().text(), 400)).append('\n');
                String md = ai.live() ? ai.complete(SYS_DECK, "Deck topic: " + title + "\n\nSource document:\n" + doc + "\n\nContext:\n" + ctx, 4500)
                        : "# " + title + "\n\nDraft deck — set OPENROUTER_API_KEY for AI design\n\n---\n\n## Why it matters\n\n- The problem\n- Who it affects\n\n---\n\n## How it works\n\n```diagram\nClient -> Server: request\nServer -> Client: response\n```\n\n---\n\n## Next steps\n\n- [ ] Owner and date\n- [ ] Review with the team";
                md = md.replaceFirst("(?s)^```(markdown|md)\\n", "").replaceFirst("(?s)\\n```\\s*$", "");
                pageCreate(s, obj("md", md, "kind", "deck")); reply(s, id, obj("t", "ok"));
            } catch (Exception e) { err(s, id, "deck failed: " + e.getMessage()); }
        });
    }

    void aiSlide(Session s, Map<String, Object> m, String id) {
        String pid = s(m, "page"), at = s(m, "at", ""), prompt = s(m, "prompt", "").trim(), bid = s.bookId;
        if (prompt.isEmpty()) throw new Denied("describe the slide");
        toast(s, ai.live() ? "✦ Writing slide…" : "AI offline mode: placeholder slide");
        spawn(() -> {
            try {
                String titles; synchronized (st) { var sb = new StringBuilder(); for (Object o : list(page(book(bid), pid).get("blocks"))) { var b = map(o); if (b.get("type").equals("h1") || b.get("type").equals("h2")) sb.append("- ").append(b.get("content")).append('\n'); } titles = sb.toString(); }
                var hits = retrieve(bid, prompt, 4); var ctx = new StringBuilder();
                for (var h : hits) ctx.append("- ").append(h.c().title()).append(": ").append(snip(h.c().text(), 400)).append('\n');
                String md = ai.live() ? ai.complete(SYS_SLIDE, "Slide topic: " + prompt + "\n\nExisting slide titles:\n" + titles + "\nContext:\n" + ctx, 1500) : "## " + prompt + "\n\n- Key point\n- Key point";
                md = md.replaceFirst("(?s)^```(markdown|md)\\n", "").replaceFirst("(?s)\\n```\\s*$", "");
                var blocks = Md.toBlocks(md);
                synchronized (st) {
                    var b = book(bid); var p = page(b, pid); var bl = list(p.get("blocks"));
                    var all = new ArrayList<Map<String, Object>>(); all.add(Store.newBlock(null, "divider", "")); all.addAll(blocks);
                    int i = at.isEmpty() ? 0 : idx(bl, at) + 1; String after = at;
                    for (var nb : all) { nb.put("by", "AI"); bl.add(Math.min(i++, bl.size()), nb); broadcast(bid, obj("t", "block.new", "page", pid, "after", after, "block", nb), null); after = (String) nb.get("id"); }
                    touch(b, p);
                }
                reply(s, id, obj("t", "ok"));
            } catch (Exception e) { err(s, id, "slide failed: " + e.getMessage()); }
        });
    }

    static final String WELCOME = """
        # Welcome to BASE

        > [!note] BASE is a team book: docs, diagrams, visuals and animation that live together. Everything here is editable live by your whole team.

        ## Blocks, not slides
        Press **+** on the left of any block to add text, code, diagrams, HTML visuals, animations, images, tasks and links. Type `/` in an empty block to switch its type.

        ## A diagram from plain text
        ```diagram
        Client[Browser] -> Gateway(WebSocket) -> Hub: JSON ops
        Hub -> Store[JSON file]: persist
        Hub -> RAG{Sources?}: ask
        RAG -> Hub: cited answer
        ```

        ## Animation in one block
        ```anim
        <style>body{margin:0;display:grid;place-items:center;height:150px;font:600 14px system-ui;background:#f6f7fb}
        .row{display:flex;align-items:center;width:min(520px,92vw)}.n{padding:12px 16px;border-radius:12px;background:#4f46e5;color:#fff}.s{background:#0ea5e9}
        .w{position:relative;flex:1;height:2px;background:#c7cbe0;margin:0 8px}
        .p{position:absolute;top:-6px;width:14px;height:14px;border-radius:4px;background:#f59e0b;animation:g 2.2s linear infinite}
        .p:nth-child(2){animation-delay:.7s}.p:nth-child(3){animation-delay:1.4s}
        @keyframes g{from{left:0}to{left:calc(100% - 14px)}}</style>
        <div class=row><div class=n>Client</div><div class=w><i class=p></i><i class=p></i><i class=p></i></div><div class="n s">Server</div></div>
        ```

        ## Ask your sources
        Open the **✦ AI** panel → add GitHub repos, local folders, links, files or Composio apps as **Sources**, then ask questions. Answers cite where they came from.

        ## Commands
        Press **Ctrl/Cmd+K** and type `/` — `/slides`, `/write`, `/file`, `/commit`, `/commits`, `/theme`, `/present`, `/help`.

        - [ ] Invite a teammate with the book code
        - [ ] Add a source
        - [x] Open BASE
        """;
}
