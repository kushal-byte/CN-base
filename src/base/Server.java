package base;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.GZIPOutputStream;

/**
 * Raw-socket server, JDK only.
 *  :8080  HTTP (static UI) + RFC 6455 WebSocket upgrade, hand-implemented on java.net.ServerSocket
 *  :9091  line-delimited JSON over plain TCP (used by BaseCli)
 * One virtual thread per connection; one queued writer per connection so a slow client never blocks the hub.
 */
public final class Server {
    static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    static final int MAX_FRAME = 16 * 1024 * 1024;
    static Hub hub; static Path web, uploads;
    static final long MAX_UPLOAD = 25L * 1024 * 1024;
    static final Map<String, byte[][]> CACHE = new ConcurrentHashMap<>(); // path -> [raw, gzip]

    static int env(String k, int d) { String v = System.getenv(k); return v == null ? d : Integer.parseInt(v); }

    public static void main(String[] a) throws Exception {
        int port = env("PORT", 8080), tcp = env("TCP_PORT", 9091);
        web = Path.of(System.getenv().getOrDefault("WEB_DIR", "web")).toAbsolutePath().normalize();
        Path data = Path.of(System.getenv().getOrDefault("DATA_DIR", "data"));
        hub = new Hub(new Store(data));
        uploads = data.resolve("uploads").toAbsolutePath().normalize(); Files.createDirectories(uploads);
        var tick = Executors.newSingleThreadScheduledExecutor(r -> { var t = new Thread(r); t.setDaemon(true); return t; });
        tick.scheduleAtFixedRate(hub::pingAll, 20, 20, TimeUnit.SECONDS);
        var http = new ServerSocket(port, 256); var raw = new ServerSocket(tcp, 128);
        Thread.ofVirtual().start(() -> acceptLoop(raw, Server::tcpConn));
        System.out.println("BASE up → http://localhost:" + port + "  (raw TCP :" + tcp + ")  LLM=" + (hub.ai.live() ? hub.ai.model : "offline") + "  composio=" + Composio.live());
        acceptLoop(http, Server::httpConn);
    }

    interface Handler { void handle(Socket s) throws Exception; }
    static void acceptLoop(ServerSocket ss, Handler h) {
        while (true) {
            try {
                Socket s = ss.accept(); s.setTcpNoDelay(true); s.setKeepAlive(true);
                Thread.ofVirtual().start(() -> { try { h.handle(s); } catch (Exception ignored) {} finally { try { s.close(); } catch (IOException ignored) {} } });
            } catch (IOException e) { if (ss.isClosed()) return; }
        }
    }

    // ---------- queued writer ----------
    abstract static class QConn implements Hub.Conn {
        final Socket sock; final LinkedBlockingQueue<String> q = new LinkedBlockingQueue<>(5000); volatile boolean closed; Thread writer;
        QConn(Socket s) { sock = s; }
        void start() { writer = Thread.ofVirtual().start(() -> { try { while (!closed) write(q.take()); } catch (Exception e) { close(); } }); }
        public void send(String s) { if (!closed && !q.offer(s)) close(); }
        abstract void write(String s) throws IOException;
        public void close() { closed = true; try { sock.close(); } catch (IOException ignored) {} if (writer != null) writer.interrupt(); }
    }

    // ---------- raw TCP ----------
    static void tcpConn(Socket s) throws Exception {
        var out = new BufferedOutputStream(s.getOutputStream());
        var c = new QConn(s) { void write(String m) throws IOException { out.write((m + "\n").getBytes(StandardCharsets.UTF_8)); out.flush(); } };
        c.start(); var sess = hub.open(c);
        try (var r = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8), 65536)) {
            String line; while ((line = r.readLine()) != null) { if (!line.isBlank()) hub.onMessage(sess, line); }
        } finally { hub.close(sess); c.close(); }
    }

    // ---------- HTTP + WebSocket ----------
    static String readLine(InputStream in) throws IOException {
        var b = new ByteArrayOutputStream(128); int c;
        while ((c = in.read()) >= 0) { if (c == '\n') break; if (c != '\r') b.write(c); if (b.size() > 16384) throw new IOException("line too long"); }
        return c < 0 && b.size() == 0 ? null : b.toString(StandardCharsets.UTF_8);
    }

    static void httpConn(Socket s) throws Exception {
        s.setSoTimeout(15000);
        var in = new BufferedInputStream(s.getInputStream(), 65536); var out = s.getOutputStream();
        String req = readLine(in); if (req == null) return;
        var h = new HashMap<String, String>(); String l; int n = 0;
        while ((l = readLine(in)) != null && !l.isEmpty() && n++ < 100) { int i = l.indexOf(':'); if (i > 0) h.put(l.substring(0, i).trim().toLowerCase(), l.substring(i + 1).trim()); }
        String[] p = req.split(" "); if (p.length < 2) return;
        String path = p[1].split("\\?")[0];
        if ("websocket".equalsIgnoreCase(h.get("upgrade")) && h.get("sec-websocket-key") != null) { s.setSoTimeout(0); ws(s, in, out, h.get("sec-websocket-key")); return; }
        if (path.equals("/favicon.ico")) { respond(out, 204, "image/x-icon", new byte[0], false); return; }
        if (p[0].equals("POST") && path.equals("/upload")) { upload(in, out, h); return; }
        if (path.startsWith("/files/")) { serveFile(out, path.substring(7)); return; }
        if (path.equals("/health")) { respond(out, 200, "application/json", "{\"ok\":true}".getBytes(), false); return; }
        serve(out, path, h.getOrDefault("accept-encoding", "").contains("gzip"));
    }

    static void serve(OutputStream out, String path, boolean gz) throws IOException {
        if (path.equals("/")) path = "/index.html";
        Path f = web.resolve(path.substring(1)).normalize();
        if (!f.startsWith(web) || !Files.isRegularFile(f)) { respond(out, 404, "text/plain", "not found".getBytes(), false); return; }
        long mod = Files.getLastModifiedTime(f).toMillis();
        String key = f + "@" + mod;
        byte[][] e = CACHE.get(key);
        if (e == null) {
            byte[] raw = Files.readAllBytes(f); var bo = new ByteArrayOutputStream();
            try (var g = new GZIPOutputStream(bo)) { g.write(raw); }
            CACHE.keySet().removeIf(k -> k.startsWith(f + "@")); CACHE.put(key, e = new byte[][]{raw, bo.toByteArray()});
        }
        String n = f.getFileName().toString(), ct = n.endsWith(".html") ? "text/html; charset=utf-8" : n.endsWith(".js") ? "text/javascript; charset=utf-8" : n.endsWith(".css") ? "text/css; charset=utf-8" : n.endsWith(".svg") ? "image/svg+xml" : n.endsWith(".json") ? "application/json" : n.endsWith(".woff2") ? "font/woff2" : n.endsWith(".png") ? "image/png" : "application/octet-stream";
        respond(out, 200, ct, gz ? e[1] : e[0], gz);
    }

    static void respond(OutputStream out, int code, String ct, byte[] body, boolean gz) throws IOException { respond(out, code, ct, body, gz, ""); }
    static void respond(OutputStream out, int code, String ct, byte[] body, boolean gz, String extra) throws IOException {
        String reason = switch (code) { case 200 -> " OK"; case 204 -> " No Content"; case 400 -> " Bad Request"; case 401 -> " Unauthorized"; case 413 -> " Payload Too Large"; default -> " Not Found"; };
        String head = "HTTP/1.1 " + code + reason + "\r\nContent-Type: " + ct + "\r\nContent-Length: " + body.length + (gz ? "\r\nContent-Encoding: gzip" : "") + extra
                + "\r\nVary: Accept-Encoding\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8)); out.write(body); out.flush();
    }

    // ---------- file uploads: POST /upload (x-token, x-name headers, raw body) → /files/<id>.<ext> ----------
    static void upload(InputStream in, OutputStream out, Map<String, String> h) throws IOException {
        Map<String, Object> u; synchronized (hub.st) { u = hub.st.sessionUser(h.get("x-token")); }
        if (u == null) { respond(out, 401, "application/json", "{\"error\":\"sign in first\"}".getBytes(), false); return; }
        long len; try { len = Long.parseLong(h.getOrDefault("content-length", "-1")); } catch (NumberFormatException e) { len = -1; }
        if (len < 0) { respond(out, 400, "application/json", "{\"error\":\"no content-length\"}".getBytes(), false); return; }
        if (len > MAX_UPLOAD) { respond(out, 413, "application/json", "{\"error\":\"file too large (max 25 MB)\"}".getBytes(), false); return; }
        String name = URLDecoder.decode(h.getOrDefault("x-name", "file"), StandardCharsets.UTF_8);
        String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1).toLowerCase().replaceAll("[^a-z0-9]", "") : "";
        if (ext.length() > 8) ext = ext.substring(0, 8);
        byte[] rnd = new byte[12]; new java.security.SecureRandom().nextBytes(rnd);
        String id = HexFormat.of().formatHex(rnd) + (ext.isEmpty() ? "" : "." + ext);
        Path f = uploads.resolve(id), tmp = uploads.resolve(id + ".part");
        try (var o = Files.newOutputStream(tmp)) {
            byte[] buf = new byte[65536]; long left = len;
            while (left > 0) { int n = in.read(buf, 0, (int) Math.min(buf.length, left)); if (n < 0) throw new IOException("upload cut off"); o.write(buf, 0, n); left -= n; }
        } catch (IOException e) { Files.deleteIfExists(tmp); throw e; }
        Files.move(tmp, f, StandardCopyOption.ATOMIC_MOVE);
        respond(out, 200, "application/json", Json.str(Json.obj("url", "/files/" + id, "name", name, "size", len)).getBytes(StandardCharsets.UTF_8), false);
    }

    static final Map<String, String> INLINE = Map.ofEntries(Map.entry("pdf", "application/pdf"), Map.entry("png", "image/png"), Map.entry("jpg", "image/jpeg"), Map.entry("jpeg", "image/jpeg"),
            Map.entry("gif", "image/gif"), Map.entry("webp", "image/webp"), Map.entry("mp4", "video/mp4"), Map.entry("webm", "video/webm"), Map.entry("mov", "video/quicktime"),
            Map.entry("mp3", "audio/mpeg"), Map.entry("wav", "audio/wav"), Map.entry("ogg", "audio/ogg"), Map.entry("m4a", "audio/mp4"), Map.entry("txt", "text/plain; charset=utf-8"));

    static void serveFile(OutputStream out, String id) throws IOException {
        if (!id.matches("[0-9a-f]{24}(\\.[a-z0-9]{1,8})?")) { respond(out, 404, "text/plain", "not found".getBytes(), false); return; }
        Path f = uploads.resolve(id).normalize();
        if (!f.startsWith(uploads) || !Files.isRegularFile(f)) { respond(out, 404, "text/plain", "not found".getBytes(), false); return; }
        String ext = id.contains(".") ? id.substring(id.indexOf('.') + 1) : "", ct = INLINE.get(ext);
        // Unknown types download; nosniff + attachment so an uploaded file can never run as a page on this origin.
        String extra = "\r\nX-Content-Type-Options: nosniff" + (ct == null ? "\r\nContent-Disposition: attachment" : "") + (ct != null && ct.equals("application/pdf") ? "" : "\r\nContent-Security-Policy: sandbox");
        respond(out, 200, ct == null ? "application/octet-stream" : ct, Files.readAllBytes(f), false, extra);
    }

    static final String PING = "\u0000PING";

    static void ws(Socket s, InputStream in, OutputStream out, String key) throws Exception {
        String acc = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1").digest((key + GUID).getBytes(StandardCharsets.US_ASCII)));
        out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acc + "\r\n\r\n").getBytes());
        out.flush();
        var bo = new BufferedOutputStream(out, 16384);
        var c = new QConn(s) {
            void write(String m) throws IOException {
                if (m.equals(PING)) { bo.write(new byte[]{(byte) 0x89, 0}); bo.flush(); return; }
                byte[] d = m.getBytes(StandardCharsets.UTF_8); int len = d.length;
                bo.write(0x81);
                if (len < 126) bo.write(len);
                else if (len < 65536) { bo.write(126); bo.write(len >> 8); bo.write(len); }
                else { bo.write(127); for (int i = 7; i >= 0; i--) bo.write((int) (((long) len >> (8 * i)) & 0xff)); }
                bo.write(d); bo.flush();
            }
            @Override public void ping() { send(PING); }
        };
        c.start(); var sess = hub.open(c);
        try {
            String msg;
            while ((msg = readMessage(in)) != null) hub.onMessage(sess, msg);
        } finally { hub.close(sess); c.close(); }
    }

    /** Reads one complete (possibly fragmented) text/binary message; handles ping/close. null = closed. */
    static String readMessage(InputStream in) throws IOException {
        var msg = new ByteArrayOutputStream();
        while (true) {
            int b0 = in.read(); if (b0 < 0) return null;
            int b1 = in.read(); if (b1 < 0) return null;
            boolean fin = (b0 & 0x80) != 0; int op = b0 & 0x0f; boolean masked = (b1 & 0x80) != 0; long len = b1 & 0x7f;
            if (len == 126) len = ((long) in.read() << 8) | in.read();
            else if (len == 127) { len = 0; for (int i = 0; i < 8; i++) len = (len << 8) | in.read(); }
            if (len < 0 || len > MAX_FRAME) return null;
            byte[] mask = new byte[4];
            if (masked && in.readNBytes(mask, 0, 4) < 4) return null;
            byte[] pl = in.readNBytes((int) len); if (pl.length < len) return null;
            if (masked) for (int i = 0; i < pl.length; i++) pl[i] ^= mask[i & 3];
            switch (op) {
                case 8 -> { return null; }
                case 9, 10 -> { continue; }
                default -> { msg.write(pl); if (fin) return msg.toString(StandardCharsets.UTF_8); }
            }
            if (msg.size() > MAX_FRAME) return null;
        }
    }
}
