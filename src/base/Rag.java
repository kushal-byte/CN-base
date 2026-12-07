package base;

import java.util.*;

/** Chunking + BM25 over an inverted index. Built once per source set, so queries are O(postings). */
public final class Rag {
    private Rag() {}
    public record Chunk(String src, String title, String ref, String text, String[] toks) {}
    public record Hit(Chunk c, double score) {}

    static final Set<String> STOP = Set.of("the","an","and","or","of","to","in","is","it","for","on","with","as","at","by","this","that","be","are","was","from","how","what","why","do","does","we","you","can","there","has","have");
    static final Set<String> CODE = Set.of("java","c","h","cpp","hpp","cc","py","js","ts","tsx","jsx","go","rs","rb","php","kt","swift","sql","sh","cs","gradle");

    public static String[] tok(String s) {
        var out = new ArrayList<String>();
        for (String w : s.split("[^A-Za-z0-9]+")) {
            if (w.isEmpty()) continue;
            String low = w.toLowerCase(); add(out, low);
            String[] parts = w.replaceAll("([a-z0-9])([A-Z])", "$1 $2").split(" ");
            if (parts.length > 1) for (String p : parts) add(out, p.toLowerCase());
        }
        return out.toArray(new String[0]);
    }
    static void add(List<String> out, String p) {
        if (p.length() < 2 || STOP.contains(p)) return;
        if (p.length() > 4 && p.endsWith("s") && !p.endsWith("ss")) p = p.substring(0, p.length() - 1);
        out.add(p);
    }

    static boolean isCode(String name) {
        int d = name.lastIndexOf('.');
        return d >= 0 && CODE.contains(name.substring(d + 1).toLowerCase());
    }

    public static List<Chunk> chunk(String src, String title, String name, String text) {
        var out = new ArrayList<Chunk>();
        if (text == null || text.isBlank()) return out;
        if (isCode(name)) {
            String[] L = text.split("\n", -1);
            for (int i = 0; i < L.length; i += 32) {
                int e = Math.min(L.length, i + 40);
                String t = String.join("\n", Arrays.copyOfRange(L, i, e));
                if (!t.isBlank()) out.add(mk(src, title, name + ":" + (i + 1) + "-" + e, name, t));
                if (e == L.length) break;
            }
        } else {
            var cur = new StringBuilder(); int k = 1;
            for (String p : text.split("\n\\s*\n+")) {
                if (p.isBlank()) continue;
                if (cur.length() > 0 && cur.length() + p.length() > 900) { out.add(mk(src, title, k > 1 || out.size() > 0 ? name + " §" + k : name, name, cur.toString())); cur.setLength(0); k++; }
                cur.append(p.trim()).append("\n\n");
                while (cur.length() > 1800) { out.add(mk(src, title, name + " §" + k++, name, cur.substring(0, 1500))); cur.delete(0, 1400); }
            }
            if (cur.length() > 0) out.add(mk(src, title, k > 1 ? name + " §" + k : name, name, cur.toString().trim()));
        }
        return out;
    }
    static Chunk mk(String src, String title, String ref, String name, String text) { return new Chunk(src, title, ref, text, tok(name + " " + text)); }

    /** Inverted index with BM25 scoring. */
    public static final class Index {
        final List<Chunk> cs; final Map<String, int[]> post = new HashMap<>(); // term -> [doc,tf,doc,tf...]
        final double avg;
        public Index(List<Chunk> chunks) {
            cs = chunks; long tot = 0;
            var tmp = new HashMap<String, List<Integer>>();
            for (int d = 0; d < cs.size(); d++) {
                var tf = new HashMap<String, Integer>();
                for (String t : cs.get(d).toks()) tf.merge(t, 1, Integer::sum);
                tot += cs.get(d).toks().length;
                for (var e : tf.entrySet()) { var l = tmp.computeIfAbsent(e.getKey(), k -> new ArrayList<>()); l.add(d); l.add(e.getValue()); }
            }
            for (var e : tmp.entrySet()) post.put(e.getKey(), e.getValue().stream().mapToInt(Integer::intValue).toArray());
            avg = cs.isEmpty() ? 1 : Math.max(1, (double) tot / cs.size());
        }
        public int size() { return cs.size(); }
        public List<Hit> search(String q, int k) {
            if (cs.isEmpty()) return List.of();
            var qs = new LinkedHashSet<>(Arrays.asList(tok(q)));
            var score = new HashMap<Integer, Double>(); int N = cs.size();
            for (String t : qs) {
                int[] p = post.get(t); if (p == null) continue;
                int n = p.length / 2; double idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
                for (int i = 0; i < p.length; i += 2) {
                    double f = p[i + 1], len = cs.get(p[i]).toks().length;
                    score.merge(p[i], idf * (f * 2.5) / (f + 1.5 * (0.25 + 0.75 * len / avg)), Double::sum);
                }
            }
            var hits = new ArrayList<Hit>(score.size());
            for (var e : score.entrySet()) hits.add(new Hit(cs.get(e.getKey()), e.getValue()));
            hits.sort((a, b) -> Double.compare(b.score(), a.score()));
            return hits.size() > k ? new ArrayList<>(hits.subList(0, k)) : hits;
        }
    }
}
