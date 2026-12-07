package base;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import static base.Json.*;

/** Turns text / links / GitHub repos / local folders / Composio tools into docs [{name,text}]. */
public final class Ingest {
    private Ingest() {}
    static final HttpClient HTTP = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).connectTimeout(Duration.ofSeconds(10)).build();
    static final Set<String> EXT = Set.of("md","txt","java","c","h","cpp","hpp","cc","py","js","ts","tsx","jsx","json","yml","yaml","toml","xml","html","css","sh","go","rs","rb","php","kt","swift","sql","gradle","properties","cfg","ini","rst","csv","tex","cs");
    static final Set<String> NOEXT = Set.of("readme","makefile","dockerfile","cmakelists.txt");
    static final Set<String> SKIP = Set.of(".git","node_modules","target","build","dist","out",".idea",".vscode","__pycache__","venv",".venv","vendor",".next");
    static final int MAX_FILE = 200_000, MAX_FILES = 400, MAX_TOTAL = 6_000_000;

    static boolean okName(String path) {
        String n = path.substring(path.lastIndexOf('/') + 1).toLowerCase();
        int d = n.lastIndexOf('.');
        return d >= 0 ? EXT.contains(n.substring(d + 1)) : NOEXT.contains(n);
    }
    static boolean skipPath(String p) { for (String s : p.split("/")) if (SKIP.contains(s)) return true; return false; }

    /** Returns {title, ref, docs}. m: kind + kind-specific fields. */
    public static Map<String, Object> run(Map<String, Object> m) throws Exception {
        String kind = s(m, "kind", "");
        switch (kind) {
            case "text": { String t = s(m, "title", "Note"); return obj("title", t, "ref", "text", "docs", List.of(obj("name", t, "text", s(m, "text", "")))); }
            case "link": { String u = s(m, "url", "").trim(); var d = link(u); return obj("title", d.get("title"), "ref", u, "docs", List.of(obj("name", d.get("title"), "text", d.get("text")))); }
            case "github": { String r = s(m, "repo", "").trim(); String pf = s(m, "path", ""); boolean cm = Boolean.TRUE.equals(m.get("commits")) || "true".equals(s(m, "commits"));
                return obj("title", repoName(r) + (pf.isBlank() ? "" : "/" + pf), "ref", r, "gpath", pf, "commits", cm, "docs", github(r, s(m, "token"), s(m, "branch"), pf, cm)); }
            case "local": { String p = s(m, "path", "").trim(); return obj("title", Path.of(p).getFileName() == null ? p : Path.of(p).getFileName().toString(), "ref", p, "docs", local(p)); }
            case "composio": {
                String tool = s(m, "tool", "").trim(); String raw = s(m, "args", "{}");
                var args = map(Json.parse(raw.isBlank() ? "{}" : raw));
                Object data = Composio.execute(tool, args);
                return obj("title", s(m, "title", tool), "ref", tool + " " + Json.str(args), "tool", tool, "args", raw, "docs", Composio.flatten(tool, data));
            }
            default: throw new IOException("unknown source kind");
        }
    }

    static String repoName(String r) { return r.trim().replaceAll("^https?://github.com/", "").replaceAll("\\.git$", "").replaceAll("/$", ""); }

    public static String get(String url, String token, String accept) throws Exception {
        var b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).header("User-Agent", "base-teambook");
        if (accept != null) b.header("Accept", accept);
        if (token != null && !token.isBlank()) b.header("Authorization", "Bearer " + token);
        var res = HTTP.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (res.statusCode() >= 400) throw new IOException("HTTP " + res.statusCode() + " for " + url);
        return res.body();
    }

    static Map<String, String> link(String url) throws Exception {
        if (!url.matches("(?i)https?://.+")) throw new IOException("need http(s) url");
        String html = get(url, null, "text/html,text/plain");
        if (html.length() > 600_000) html = html.substring(0, 600_000);
        var tm = java.util.regex.Pattern.compile("(?is)<title[^>]*>(.*?)</title>").matcher(html);
        String title = tm.find() ? tm.group(1).trim().replaceAll("\\s+", " ") : url;
        String t = html.replaceAll("(?is)<(script|style|noscript|svg|nav|footer|header)[^>]*>.*?</\\1>", " ")
                .replaceAll("(?i)</(p|div|li|h[1-6]|tr|br|section|article)>|<br\\s*/?>", "\n").replaceAll("(?s)<[^>]+>", " ")
                .replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'")
                .replaceAll("[ \\t]+", " ").replaceAll("\\n\\s*\\n+", "\n\n").trim();
        return Map.of("title", title.isEmpty() ? url : title, "text", t);
    }

    static List<Map<String, Object>> local(String path) throws IOException {
        Path root = Path.of(path).toAbsolutePath().normalize();
        if (!Files.isDirectory(root)) throw new IOException("not a folder: " + root);
        var docs = new ArrayList<Map<String, Object>>(); long[] tot = {0};
        Files.walkFileTree(root, new SimpleFileVisitor<>() {
            public FileVisitResult preVisitDirectory(Path d, BasicFileAttributes a) { return d != root && SKIP.contains(d.getFileName().toString()) ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE; }
            public FileVisitResult visitFile(Path f, BasicFileAttributes a) throws IOException {
                if (docs.size() >= MAX_FILES || tot[0] >= MAX_TOTAL) return FileVisitResult.TERMINATE;
                String rel = root.relativize(f).toString().replace('\\', '/');
                if (a.size() > MAX_FILE || a.size() == 0 || !okName(rel)) return FileVisitResult.CONTINUE;
                byte[] by = Files.readAllBytes(f);
                for (byte x : by) if (x == 0) return FileVisitResult.CONTINUE;
                docs.add(obj("name", rel, "text", new String(by, StandardCharsets.UTF_8))); tot[0] += by.length;
                return FileVisitResult.CONTINUE;
            }
            public FileVisitResult visitFileFailed(Path f, IOException e) { return FileVisitResult.CONTINUE; }
        });
        if (docs.isEmpty()) throw new IOException("no text/code files found");
        return docs;
    }

    static List<Map<String, Object>> github(String spec, String token, String branch, String prefix, boolean commits) throws Exception {
        if (token == null || token.isBlank()) token = System.getenv("GITHUB_TOKEN");
        String[] p = repoName(spec).split("/");
        if (p.length < 2) throw new IOException("use owner/repo");
        String o = p[0], r = p[1], api = "https://api.github.com/repos/" + o + "/" + r;
        if (branch == null || branch.isBlank()) branch = s(map(Json.parse(get(api, token, "application/vnd.github+json"))), "default_branch", "main");
        var tree = map(Json.parse(get(api + "/git/trees/" + branch + "?recursive=1", token, "application/vnd.github+json")));
        var files = new ArrayList<Map<String, Object>>();
        for (Object e : list(tree.get("tree"))) {
            var f = map(e); String path = s(f, "path", "");
            if ("blob".equals(f.get("type")) && okName(path) && !skipPath(path) && (prefix == null || prefix.isBlank() || path.startsWith(prefix.replaceAll("^/", ""))) && l(f, "size", 0) <= MAX_FILE) files.add(f);
        }
        files.sort(Comparator.comparingInt((Map<String, Object> f) -> s(f, "path", "").toLowerCase().contains("readme") ? 0 : 1).thenComparingInt(f -> s(f, "path", "").length()));
        if (files.size() > 300) files = new ArrayList<>(files.subList(0, 300));
        final String tok = token, br = branch;
        var docs = new ConcurrentLinkedQueue<Map<String, Object>>(); var sem = new Semaphore(12);
        try (var ex = Executors.newVirtualThreadPerTaskExecutor()) {
            for (var f : files) ex.submit(() -> {
                sem.acquireUninterruptibly();
                try {
                    String path = s(f, "path", "");
                    docs.add(obj("name", path, "text", get("https://raw.githubusercontent.com/" + o + "/" + r + "/" + br + "/" + path.replace(" ", "%20"), tok, null)));
                } catch (Exception ignored) {} finally { sem.release(); }
                return null;
            });
        }
        var out = new ArrayList<>(docs);
        if (commits) { try { var sb = new StringBuilder(); for (Object ci : list(Json.parse(get(api + "/commits?per_page=60", token, "application/vnd.github+json")))) { var c = map(ci); var cm = map(c.get("commit")); sb.append(s(c, "sha", "").substring(0, 7)).append(" ").append(s(map(cm.get("author")), "date", "")).append(" ").append(s(map(cm.get("author")), "name", "")).append(": ").append(s(cm, "message", "").replace("\n", " ")).append("\n"); } out.add(obj("name", "commit-log.txt", "text", sb.toString())); } catch (Exception ignored) {} }
        if (out.isEmpty()) throw new IOException("no readable files (private repo? set a token)");
        out.sort(Comparator.comparing(d -> s(d, "name", "")));
        return out;
    }
}
