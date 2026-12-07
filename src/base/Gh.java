package base;

import java.util.*;
import java.util.regex.*;
import static base.Json.*;

/** GitHub references: tag a file range, a commit, or a commit log into a page. Resolved server-side, cached in the block. */
public final class Gh {
    private Gh() {}
    static final Pattern URL_BLOB = Pattern.compile("https?://github\\.com/([^/]+)/([^/]+)/blob/([^/]+)/([^#?\\s]+)(?:#L(\\d+)(?:-L?(\\d+))?)?");
    static final Pattern URL_COMMIT = Pattern.compile("https?://github\\.com/([^/]+)/([^/]+)/commit/([0-9a-fA-F]{7,40})");
    static final Pattern SHORT = Pattern.compile("([\\w.-]+)/([\\w.-]+?)(?:@([\\w./-]+))?(?:\\s+([^#\\s]+))?(?:#L(\\d+)(?:-L?(\\d+))?)?");

    /** kind: file | commit | log. spec: URL or "owner/repo[@ref] [path][#L10-L40]". */
    public static Map<String, Object> parse(String kind, String spec) throws Exception {
        spec = spec.trim(); var r = obj("kind", kind);
        Matcher m;
        if ((m = URL_BLOB.matcher(spec)).find()) { r.put("kind", "file"); r.put("repo", m.group(1) + "/" + m.group(2)); r.put("ref", m.group(3)); r.put("path", m.group(4)); if (m.group(5) != null) { r.put("from", Long.parseLong(m.group(5))); r.put("to", Long.parseLong(m.group(6) != null ? m.group(6) : m.group(5))); } return r; }
        if ((m = URL_COMMIT.matcher(spec)).find()) { r.put("kind", "commit"); r.put("repo", m.group(1) + "/" + m.group(2)); r.put("sha", m.group(3)); return r; }
        spec = spec.replaceFirst("^https?://github\\.com/", "");
        if (!(m = SHORT.matcher(spec)).matches()) throw new Exception("use owner/repo[@ref] [path][#L10-L40] or a GitHub URL");
        r.put("repo", m.group(1) + "/" + m.group(2));
        if (kind.equals("commit")) { if (m.group(3) == null) throw new Exception("commit: owner/repo@sha"); r.put("sha", m.group(3)); }
        else { r.put("ref", m.group(3) == null ? "HEAD" : m.group(3)); if (m.group(4) != null) r.put("path", m.group(4)); }
        if (kind.equals("file") && m.group(4) == null) throw new Exception("file: owner/repo path[#L10-L40]");
        if (m.group(5) != null) { r.put("from", Long.parseLong(m.group(5))); r.put("to", Long.parseLong(m.group(6) != null ? m.group(6) : m.group(5))); }
        return r;
    }

    static String sh(String s) { return s == null ? "" : s.substring(0, Math.min(7, s.length())); }
    static String esc(String p) { return p.replace(" ", "%20"); }
    static final String ACC = "application/vnd.github+json";

    /** Returns block content as a JSON string (what the client stores in a "gh" block). */
    public static String resolve(Map<String, Object> ref, String token) throws Exception {
        if (token == null || token.isBlank()) token = System.getenv("GITHUB_TOKEN");
        String repo = s(ref, "repo", ""), kind = s(ref, "kind", "file"); var out = new LinkedHashMap<>(ref);
        out.put("fetched", System.currentTimeMillis());
        switch (kind) {
            case "file" -> {
                String path = s(ref, "path", ""), rf = s(ref, "ref", "HEAD");
                String[] lines = Ingest.get("https://raw.githubusercontent.com/" + repo + "/" + rf + "/" + esc(path), token, null).split("\n", -1);
                int from = (int) Math.max(1, l(ref, "from", 1)), to = (int) Math.min(lines.length, Math.max(from, l(ref, "to", Math.min(lines.length, from + 59))));
                if (to - from > 400) to = from + 400;
                out.put("from", from); out.put("to", to); out.put("text", String.join("\n", Arrays.copyOfRange(lines, from - 1, to)));
                out.put("title", repo + " · " + path + ":" + from + (to > from ? "–" + to : ""));
                out.put("url", "https://github.com/" + repo + "/blob/" + rf + "/" + path + "#L" + from + (to > from ? "-L" + to : ""));
            }
            case "commit" -> {
                var c = map(Json.parse(Ingest.get("https://api.github.com/repos/" + repo + "/commits/" + s(ref, "sha", ""), token, ACC)));
                var cm = map(c.get("commit")); var files = new ArrayList<Object>(); var diff = new StringBuilder(); int k = 0;
                for (Object f : list(c.get("files"))) { var fm = map(f); if (k++ < 30) files.add(obj("name", fm.get("filename"), "status", fm.get("status"), "add", fm.get("additions"), "del", fm.get("deletions")));
                    if (k <= 3 && fm.get("patch") != null) { String[] pl = s(fm, "patch", "").split("\n"); diff.append("// ").append(fm.get("filename")).append('\n').append(String.join("\n", Arrays.copyOf(pl, Math.min(pl.length, 40)))).append("\n\n"); } }
                out.put("sha", c.get("sha")); out.put("title", repo + " @" + sh(s(c, "sha")) + " — " + s(cm, "message", "").split("\n")[0]);
                out.put("text", s(cm, "message", "")); out.put("url", c.get("html_url"));
                out.put("meta", obj("author", s(map(cm.get("author")), "name", ""), "date", s(map(cm.get("author")), "date", ""), "files", files, "diff", diff.toString().trim()));
            }
            case "log" -> {
                String q = "per_page=15" + (ref.get("ref") != null && !"HEAD".equals(ref.get("ref")) ? "&sha=" + ref.get("ref") : "") + (ref.get("path") != null ? "&path=" + esc(s(ref, "path")) : "");
                var items = new ArrayList<Object>(); var txt = new StringBuilder();
                for (Object o : list(Json.parse(Ingest.get("https://api.github.com/repos/" + repo + "/commits?" + q, token, ACC)))) {
                    var c = map(o); var cm = map(c.get("commit")); String msg = s(cm, "message", "").split("\n")[0];
                    items.add(obj("sha", sh(s(c, "sha")), "msg", msg, "author", s(map(cm.get("author")), "name", ""), "date", s(map(cm.get("author")), "date", ""), "url", c.get("html_url")));
                    txt.append(sh(s(c, "sha"))).append(' ').append(msg).append('\n'); }
                out.put("title", repo + " · recent commits" + (ref.get("path") != null ? " touching " + ref.get("path") : "")); out.put("text", txt.toString().trim());
                out.put("url", "https://github.com/" + repo + "/commits"); out.put("meta", obj("items", items));
            }
            default -> throw new Exception("unknown ref kind");
        }
        return Json.str(out);
    }
}
