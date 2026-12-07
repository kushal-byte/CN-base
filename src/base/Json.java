package base;

import java.util.*;

/** Tiny dependency-free JSON: parse -> Map/List/String/Long/Double/Boolean/null. */
public final class Json {
    private Json() {}

    public static Object parse(String s) { return new P(s).val(); }

    private static final class P {
        final String s; int i;
        P(String s) { this.s = s; }
        void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
        Object val() {
            ws(); char c = s.charAt(i);
            if (c == '{') {
                i++; var m = new LinkedHashMap<String, Object>(); ws();
                if (s.charAt(i) == '}') { i++; return m; }
                while (true) { ws(); String k = str(); ws(); i++; m.put(k, val()); ws(); if (s.charAt(i++) == '}') return m; }
            }
            if (c == '[') {
                i++; var l = new ArrayList<Object>(); ws();
                if (s.charAt(i) == ']') { i++; return l; }
                while (true) { l.add(val()); ws(); if (s.charAt(i++) == ']') return l; }
            }
            if (c == '"') return str();
            if (s.startsWith("true", i)) { i += 4; return true; }
            if (s.startsWith("false", i)) { i += 5; return false; }
            if (s.startsWith("null", i)) { i += 4; return null; }
            int st = i;
            while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
            String n = s.substring(st, i);
            if (n.isEmpty()) throw new IllegalArgumentException("bad json at " + st);
            return (n.contains(".") || n.contains("e") || n.contains("E")) ? (Object) Double.parseDouble(n) : (Object) Long.parseLong(n);
        }
        String str() {
            i++; StringBuilder b = new StringBuilder();
            while (true) {
                char c = s.charAt(i++);
                if (c == '"') break;
                if (c == '\\') {
                    char e = s.charAt(i++);
                    switch (e) {
                        case 'n' -> b.append('\n'); case 't' -> b.append('\t'); case 'r' -> b.append('\r');
                        case 'b' -> b.append('\b'); case 'f' -> b.append('\f');
                        case 'u' -> { b.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; }
                        default -> b.append(e);
                    }
                } else b.append(c);
            }
            return b.toString();
        }
    }

    public static String str(Object o) { var b = new StringBuilder(); w(o, b); return b.toString(); }

    private static void w(Object o, StringBuilder b) {
        if (o == null) b.append("null");
        else if (o instanceof String s) q(s, b);
        else if (o instanceof Number || o instanceof Boolean) b.append(o);
        else if (o instanceof Map<?, ?> m) {
            b.append('{'); boolean f = true;
            for (var e : m.entrySet()) { if (!f) b.append(','); f = false; q(String.valueOf(e.getKey()), b); b.append(':'); w(e.getValue(), b); }
            b.append('}');
        } else if (o instanceof Iterable<?> it) {
            b.append('['); boolean f = true;
            for (var x : it) { if (!f) b.append(','); f = false; w(x, b); }
            b.append(']');
        } else q(String.valueOf(o), b);
    }

    private static void q(String s, StringBuilder b) {
        b.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> b.append("\\\""); case '\\' -> b.append("\\\\");
                case '\n' -> b.append("\\n"); case '\r' -> b.append("\\r"); case '\t' -> b.append("\\t");
                default -> { if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c); }
            }
        }
        b.append('"');
    }

    // ---- helpers ----
    public static Map<String, Object> obj(Object... kv) {
        var m = new LinkedHashMap<String, Object>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }
    @SuppressWarnings("unchecked") public static Map<String, Object> map(Object o) { return o instanceof Map ? (Map<String, Object>) o : new LinkedHashMap<>(); }
    @SuppressWarnings("unchecked") public static List<Object> list(Object o) { return o instanceof List ? (List<Object>) o : new ArrayList<>(); }
    public static String s(Map<String, Object> m, String k) { Object v = m.get(k); return v == null ? null : String.valueOf(v); }
    public static String s(Map<String, Object> m, String k, String d) { String v = s(m, k); return v == null ? d : v; }
    public static long l(Map<String, Object> m, String k, long d) { Object v = m.get(k); return v instanceof Number n ? n.longValue() : d; }
}
