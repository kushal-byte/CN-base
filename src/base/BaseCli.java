package base;

import java.io.*;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import static base.Json.*;

/** Terminal client over the raw TCP protocol (JSON lines; plaintext — use only on trusted networks). Usage: java -cp out base.BaseCli [host] [port] */
public final class BaseCli {
    static Map<String, Object> state = new HashMap<>(); static String bookId; static List<Object> pages = new ArrayList<>();

    public static void main(String[] a) throws Exception {
        String host = a.length > 0 ? a[0] : "localhost"; int port = a.length > 1 ? Integer.parseInt(a[1]) : 9091;
        var sock = new Socket(host, port); sock.setTcpNoDelay(true);
        var out = new PrintWriter(new OutputStreamWriter(sock.getOutputStream(), StandardCharsets.UTF_8), true);
        Thread.ofVirtual().start(() -> {
            try (var r = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.UTF_8))) {
                String l; while ((l = r.readLine()) != null) show(map(Json.parse(l)));
            } catch (Exception e) { System.out.println("disconnected"); System.exit(0); }
        });
        var in = new BufferedReader(new InputStreamReader(System.in));
        System.out.print("email? "); String email = in.readLine();
        System.out.print("password? "); String pw = in.readLine();
        System.out.print("create new account? (y/N) "); boolean reg = "y".equalsIgnoreCase(in.readLine().trim());
        String name = email.split("@")[0];
        out.println(Json.str(reg ? obj("t", "auth.register", "email", email, "name", name, "password", pw) : obj("t", "auth.login", "email", email, "password", pw)));
        help();
        String line;
        while ((line = in.readLine()) != null) {
            String[] p = line.trim().split("\\s+", 3); String c = p[0];
            switch (c) {
                case "help" -> help();
                case "books" -> out.println(Json.str(obj("t", "book.list")));
                case "new" -> out.println(Json.str(obj("t", "book.create", "name", line.substring(3).trim())));
                case "join" -> out.println(Json.str(obj("t", "book.join", "code", p[1])));
                case "open" -> out.println(Json.str(obj("t", "book.open", "book", p[1])));
                case "pages" -> { int i = 0; for (Object o : pages) System.out.println(i++ + ") " + map(o).get("icon") + " " + map(o).get("title")); }
                case "read" -> { var pg = map(pages.get(Integer.parseInt(p[1]))); for (Object o : list(pg.get("blocks"))) System.out.println("[" + map(o).get("type") + "] " + map(o).get("content")); }
                case "addpage" -> out.println(Json.str(obj("t", "page.create", "title", line.substring(8).trim())));
                case "add" -> out.println(Json.str(obj("t", "block.add", "page", map(pages.get(Integer.parseInt(p[1]))).get("id"), "type", "p", "content", p.length > 2 ? p[2] : "")));
                case "ask" -> out.println(Json.str(obj("t", "ask", "q", line.substring(4).trim())));
                case "github" -> out.println(Json.str(obj("t", "source.add", "kind", "github", "repo", p[1])));
                case "local" -> out.println(Json.str(obj("t", "source.add", "kind", "local", "path", line.substring(6).trim())));
                case "link" -> out.println(Json.str(obj("t", "source.add", "kind", "link", "url", p[1])));
                case "raw" -> out.println(line.substring(4));
                case "quit" -> { return; }
                default -> System.out.println("? help");
            }
        }
    }

    static void help() { System.out.println("cmds: books | new <name> | join <code> | open <id> | pages | read <n> | addpage <t> | add <n> <text> | ask <q> | github <o/r> | local <path> | link <url> | raw <json> | quit"); }

    static void show(Map<String, Object> m) throws IOException {
        String t = s(m, "t", "");
        switch (t) {
            case "welcome" -> { System.out.println("hi " + s(map(m.get("user")), "name")); listBooks(m); }
            case "book.list" -> listBooks(m);
            case "book.state" -> { bookId = s(m, "id"); pages = list(m.get("pages")); System.out.println("opened '" + m.get("name") + "' code=" + m.get("code") + " role=" + m.get("role") + " pages=" + pages.size()); }
            case "page.new" -> { pages.add(m.get("page")); System.out.println("+ page " + map(m.get("page")).get("title")); }
            case "block.upd", "block.new", "block.del", "block.mov", "page.upd", "page.del", "members", "source.new", "source.del", "presence" -> System.out.println("· " + t);
            case "answer" -> { System.out.println(m.get("text")); for (Object c : list(m.get("cites"))) System.out.println("  [" + map(c).get("n") + "] " + map(c).get("title") + " · " + map(c).get("ref")); }
            case "toast" -> System.out.println("… " + m.get("msg"));
            case "error" -> System.out.println("! " + m.get("msg"));
            default -> {}
        }
    }
    static void listBooks(Map<String, Object> m) { for (Object b : list(m.get("books"))) System.out.println("  book " + map(b).get("id") + "  " + map(b).get("name") + " (" + map(b).get("role") + ")"); }
}
