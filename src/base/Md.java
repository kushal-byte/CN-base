package base;

import java.util.*;
import java.util.regex.*;
import static base.Json.*;

/** Markdown -> BASE blocks. Fences: ```diagram, ```html, ```anim are rendered blocks; others are code. */
public final class Md {
    private Md() {}
    static final Pattern IMG = Pattern.compile("^!\\[[^\\]]*\\]\\((\\S+?)\\)$");

    static Map<String, Object> blk(String type, String c) { return Store.newBlock(null, type, c); }

    public static List<Map<String, Object>> toBlocks(String md) {
        var out = new ArrayList<Map<String, Object>>();
        String[] L = md.replace("\r", "").split("\n", -1);
        String cur = ""; var buf = new ArrayList<String>();
        for (int i = 0; i < L.length; i++) {
            String tl = L[i].trim();
            if (tl.startsWith("```")) {
                flush(out, cur, buf); cur = "";
                String lang = tl.substring(3).trim().toLowerCase(); var code = new StringBuilder(); i++;
                while (i < L.length && !L[i].trim().startsWith("```")) code.append(L[i++]).append('\n');
                String c = code.toString().replaceAll("\n$", "");
                String type = switch (lang) { case "diagram" -> "diagram"; case "html" -> "html"; case "anim" -> "anim"; default -> "code"; };
                var b = blk(type, c); if (type.equals("code") && !lang.isEmpty()) b.put("lang", lang);
                out.add(b); continue;
            }
            String cat; String val = tl;
            if (tl.isEmpty()) cat = "";
            else if (tl.equals("---")) cat = "hr";
            else if (tl.startsWith("### ") || tl.startsWith("## ")) { cat = "h2"; val = tl.replaceFirst("^#+ ", ""); }
            else if (tl.startsWith("# ")) { cat = "h1"; val = tl.substring(2); }
            else if (IMG.matcher(tl).matches()) { cat = "img"; var m = IMG.matcher(tl); m.matches(); val = m.group(1); }
            else if (tl.matches("^[-*] \\[[ xX]\\] .*")) { cat = "todo"; val = "[" + (tl.charAt(3) == ' ' ? " " : "x") + "] " + tl.substring(6); }
            else if (tl.matches("^([-*]|\\d+\\.) .*")) { cat = "list"; val = tl.replaceFirst("^([-*]|\\d+\\.) ", ""); }
            else if (tl.startsWith(">")) { cat = "quote"; val = tl.replaceFirst("^>\\s?", ""); }
            else cat = "p";
            if (!cat.equals(cur) || cat.equals("h1") || cat.equals("h2") || cat.equals("hr") || cat.equals("img")) { flush(out, cur, buf); cur = cat; }
            if (!cat.isEmpty()) buf.add(val);
        }
        flush(out, cur, buf);
        return out;
    }

    static void flush(List<Map<String, Object>> out, String cat, List<String> buf) {
        if (buf.isEmpty()) return;
        String j = String.join("\n", buf);
        switch (cat) {
            case "h1" -> out.add(blk("h1", j)); case "h2" -> out.add(blk("h2", j));
            case "hr" -> out.add(blk("divider", "")); case "img" -> out.add(blk("image", j));
            case "todo" -> out.add(blk("todo", j)); case "list" -> out.add(blk("list", j));
            case "quote" -> {
                if (j.startsWith("[!")) out.add(blk("callout", j.replaceFirst("^\\[![a-zA-Z]+\\]\\s*", "")));
                else out.add(blk("quote", j));
            }
            case "p" -> out.add(blk("p", String.join(" ", buf)));
            default -> {}
        }
        buf.clear();
    }
}
