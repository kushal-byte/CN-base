package base;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import static base.Json.*;

/**
 * Composio connector: pull data from any connected app (GitHub, Notion, Drive, Slack, Linear, Jira...)
 * by executing a Composio tool and flattening the JSON result into indexable docs.
 * Needs COMPOSIO_API_KEY. Optional: COMPOSIO_USER_ID (default "base"), COMPOSIO_BASE_URL.
 */
public final class Composio {
    static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    static final String KEY = System.getenv("COMPOSIO_API_KEY");
    static final String BASE = System.getenv().getOrDefault("COMPOSIO_BASE_URL", "https://backend.composio.dev/api/v3.1");
    static final String USER = System.getenv().getOrDefault("COMPOSIO_USER_ID", "base");

    public static boolean live() { return KEY != null && !KEY.isBlank(); }

    /** Execute tool; returns the "data" object of the Composio response. */
    public static Object execute(String slug, Map<String, Object> args) throws Exception {
        if (!live()) throw new Exception("set COMPOSIO_API_KEY on the server");
        if (!slug.matches("[A-Za-z0-9_]{3,120}")) throw new Exception("bad tool slug");
        var body = obj("user_id", USER, "arguments", args == null ? obj() : args);
        var req = HttpRequest.newBuilder(URI.create(BASE + "/tools/execute/" + slug)).timeout(Duration.ofSeconds(60))
                .header("x-api-key", KEY).header("content-type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(Json.str(body))).build();
        var res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
        Map<String, Object> j;
        try { j = map(Json.parse(res.body())); } catch (Exception e) { throw new Exception("composio HTTP " + res.statusCode()); }
        if (res.statusCode() >= 400 || Boolean.FALSE.equals(j.get("successful"))) {
            Object err = j.get("error");
            throw new Exception("composio: " + (err instanceof Map<?, ?> em ? s(map(em), "message", String.valueOf(em)) : String.valueOf(err)));
        }
        return j.containsKey("data") ? j.get("data") : j;
    }

    /** Flatten JSON into docs: each array element / large string becomes a doc, so RAG can cite fine-grained items. */
    public static List<Map<String, Object>> flatten(String label, Object data) {
        var docs = new ArrayList<Map<String, Object>>();
        walk(label, data, docs, 0);
        if (docs.isEmpty()) docs.add(obj("name", label, "text", Json.str(data)));
        return docs;
    }

    static void walk(String path, Object o, List<Map<String, Object>> docs, int depth) {
        if (docs.size() >= 400) return;
        if (o instanceof List<?> l) {
            int i = 0;
            for (Object x : l) { if (x instanceof Map<?, ?> m) { docs.add(obj("name", path + "[" + i + "] " + title(map(m)), "text", text(map(m)))); } else walk(path + "[" + i + "]", x, docs, depth + 1); i++; }
        } else if (o instanceof Map<?, ?> mm) {
            var m = map(mm); boolean nested = false;
            for (var e : m.entrySet()) if (e.getValue() instanceof List<?> l && !l.isEmpty() && l.get(0) instanceof Map) { nested = true; walk(path + "." + e.getKey(), e.getValue(), docs, depth + 1); }
            if (!nested || depth == 0) { String t = text(m); if (!t.isBlank() && (!nested)) docs.add(obj("name", path, "text", t)); }
        } else if (o instanceof String s && s.length() > 40) docs.add(obj("name", path, "text", s));
    }

    static String title(Map<String, Object> m) {
        for (String k : List.of("title", "name", "subject", "path", "filename", "summary", "id")) if (m.get(k) instanceof String s && !s.isBlank()) return s.length() > 80 ? s.substring(0, 80) : s;
        return "";
    }
    static String text(Map<String, Object> m) {
        var sb = new StringBuilder();
        for (var e : m.entrySet()) {
            Object v = e.getValue();
            if (v == null || v instanceof Map || v instanceof List) { if (v != null) sb.append(e.getKey()).append(": ").append(Json.str(v), 0, Math.min(Json.str(v).length(), 1500)).append('\n'); continue; }
            sb.append(e.getKey()).append(": ").append(v).append('\n');
        }
        return sb.toString();
    }
}
