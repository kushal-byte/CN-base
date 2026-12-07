package base;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.SecureRandom;
import java.util.*;
import static base.Json.*;

/** JSON-file persistence. All mutation is guarded by synchronized(store) in Hub. */
public final class Store {
    static final SecureRandom R = new SecureRandom();
    final Path file;
    final Map<String, Object> root;
    volatile boolean dirty;

    public Store(Path dir) throws IOException {
        Files.createDirectories(dir);
        file = dir.resolve("store.json");
        root = Files.exists(file) ? map(Json.parse(Files.readString(file))) : obj("users", obj(), "books", obj());
        root.putIfAbsent("users", obj()); root.putIfAbsent("books", obj()); migrate();
        Thread.ofPlatform().daemon().start(() -> { while (true) { try { Thread.sleep(1000); } catch (InterruptedException e) { return; } flush(); } });
        Runtime.getRuntime().addShutdownHook(new Thread(this::flush));
    }

    public synchronized void flush() {
        if (!dirty) return;
        dirty = false;
        try {
            Path tmp = file.resolveSibling("store.json.tmp");
            Files.write(tmp, Json.str(root).getBytes(StandardCharsets.UTF_8));
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) { System.err.println("flush failed: " + e); dirty = true; }
    }
    public void dirty() { dirty = true; }

    public static String id() { return Long.toString(R.nextLong(Long.MAX_VALUE), 36).substring(0, 8); }
    static String hex(int n) { var b = new StringBuilder(); for (int i = 0; i < n; i++) b.append(Integer.toHexString(R.nextInt(16))); return b.toString(); }

    /** users: id -> {id,name,email?,hash?,salt?,clerk?}; sessions: token -> {uid,exp} */
    public Map<String, Object> users() { return map(root.get("users")); }
    public Map<String, Object> sessions() { return map(root.computeIfAbsent("sessions", k -> obj())); }
    public Map<String, Object> books() { return map(root.get("books")); }

    void migrate() { // v1 stored users keyed by token with an embedded token
        var u = users(); var old = new ArrayList<>(u.entrySet());
        for (var e : old) { var v = map(e.getValue()); if (v.get("token") != null) {
            u.remove(e.getKey()); u.put((String) v.get("id"), v);
            sessions().put((String) v.remove("token"), obj("uid", v.get("id"), "exp", System.currentTimeMillis() + 30L * 86400_000)); dirty(); } }
    }
    public Map<String, Object> userById(String id) { return id == null ? null : users().get(id) == null ? null : map(users().get(id)); }
    public Map<String, Object> userByEmail(String email) { for (var o : users().values()) if (email.equalsIgnoreCase(s(map(o), "email", ""))) return map(o); return null; }
    public Map<String, Object> userByClerk(String sub) { for (var o : users().values()) if (sub.equals(map(o).get("clerk"))) return map(o); return null; }
    public Map<String, Object> newUser(String name, String email, String hash, String salt, String clerk) {
        var u = obj("id", id(), "name", name); if (email != null) u.put("email", email.toLowerCase());
        if (hash != null) { u.put("hash", hash); u.put("salt", salt); } if (clerk != null) u.put("clerk", clerk);
        users().put((String) u.get("id"), u); dirty(); return u;
    }
    public String newSession(String uid) {
        long now = System.currentTimeMillis(); sessions().values().removeIf(o -> l(map(o), "exp", 0) < now);
        String t = hex(40); sessions().put(t, obj("uid", uid, "exp", now + 30L * 86400_000)); dirty(); return t;
    }
    public Map<String, Object> sessionUser(String token) {
        if (token == null) return null; var se = sessions().get(token); if (se == null) return null;
        if (l(map(se), "exp", 0) < System.currentTimeMillis()) { sessions().remove(token); dirty(); return null; }
        return userById(s(map(se), "uid"));
    }
    public void endSession(String token) { if (token != null && sessions().remove(token) != null) dirty(); }
    public Map<String, Object> bookByCode(String code) {
        for (var b : books().values()) if (code.equals(map(b).get("code"))) return map(b);
        return null;
    }
    public Map<String, Object> newBook(String name, String uid) {
        String alpha = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; var c = new StringBuilder();
        do { c.setLength(0); for (int i = 0; i < 6; i++) c.append(alpha.charAt(R.nextInt(alpha.length()))); } while (bookByCode(c.toString()) != null);
        var b = obj("id", id(), "name", name, "code", c.toString(), "owner", uid, "members", obj(uid, "owner"),
                "pages", new ArrayList<>(), "sources", new ArrayList<>(), "ts", System.currentTimeMillis());
        books().put((String) b.get("id"), b); dirty(); return b;
    }
    public List<Object> booksFor(String uid) {
        var out = new ArrayList<Object>();
        synchronized (this) {
            for (var o : books().values()) {
                var b = map(o); String role = s(map(b.get("members")), uid);
                if (role != null) out.add(obj("id", b.get("id"), "name", b.get("name"), "role", role, "pages", list(b.get("pages")).size()));
            }
        }
        return out;
    }
    public static Map<String, Object> newPage(String title, String icon) {
        return obj("id", id(), "title", title, "icon", icon == null ? "📄" : icon, "blocks", new ArrayList<>(), "ts", System.currentTimeMillis());
    }
    public static Map<String, Object> newBlock(String id, String type, String content) {
        return obj("id", id == null ? id() : id, "type", type, "content", content == null ? "" : content, "ver", 1L);
    }
}
