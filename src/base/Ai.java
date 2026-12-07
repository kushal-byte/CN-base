package base;

import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import static base.Json.*;

/**
 * LLM via OpenRouter (free models), OpenAI-compatible chat API.
 * Tries each model in the chain until one answers; a model that is rate-limited or failing is skipped for a while.
 * Key: OPENROUTER_API_KEY (env or a .env file next to run.sh). Override the chain with BASE_MODELS=a,b,c.
 * Without a key, Hub falls back to offline heuristics.
 */
public final class Ai {
    static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    /** Free models, fastest first (tested 2026-12-06 on diagram/HTML/animation generation). */
    static final String DEFAULT_MODELS = String.join(",",
            "baidu/ernie-5.5-flash-preview:free",       // fastest (~10 s), solid HTML/animations
            "nvidia/nemotron-3.5-lightning:free",       // quick (~20 s)
            "google/gemma-4-31b-it:free",               // fast when not rate-limited upstream
            "nvidia/nemotron-3.5-super-vl:free",        // ~35 s
            "nvidia/nemotron-3-ultra-550b-a55b:free",   // best quality but slow (~40-80 s)
            "openrouter/free");                         // OpenRouter's own free router, last resort                         // OpenRouter's own free router, last resort

    final String key = env("OPENROUTER_API_KEY");
    final List<String> models = Arrays.stream(Optional.ofNullable(env("BASE_MODELS")).orElse(DEFAULT_MODELS).split(","))
            .map(String::trim).filter(x -> !x.isEmpty()).toList();
    final String model = models.isEmpty() ? "none" : models.get(0);
    final String url = Optional.ofNullable(env("OPENROUTER_BASE_URL")).orElse("https://openrouter.ai/api/v1") + "/chat/completions";
    final Map<String, Long> coolUntil = new ConcurrentHashMap<>();
    volatile String lastModel;

    public boolean live() { return key != null && !key.isBlank(); }

    public String complete(String system, String user, int max) throws Exception {
        var errors = new ArrayList<String>(); long now = System.currentTimeMillis();
        var order = new ArrayList<String>();
        for (String m : models) if (coolUntil.getOrDefault(m, 0L) <= now) order.add(m);
        for (String m : models) if (!order.contains(m)) order.add(m); // all cooling down? still try them
        // Race the first RACE models in parallel and take the first good answer; then fall back one by one.
        int race = Math.min(order.size(), Math.max(1, Integer.parseInt(Optional.ofNullable(env("BASE_RACE")).orElse("3"))));
        long t0 = System.currentTimeMillis();
        var done = new java.util.concurrent.LinkedBlockingQueue<Object[]>();
        for (int i = 0; i < race; i++) { String m = order.get(i);
            Thread.ofVirtual().start(() -> { try { done.add(new Object[]{m, call(m, system, user, max)}); } catch (Exception e) { done.add(new Object[]{m, e}); } }); }
        for (int got = 0; got < race; got++) {
            Object[] r = done.poll(70, java.util.concurrent.TimeUnit.SECONDS);
            if (r == null) { errors.add("race timeout"); break; }
            if (ok((String) r[0], r[1], errors, t0)) return (String) r[1];
        }
        for (int i = race; i < order.size(); i++) { String m = order.get(i);
            Object r; try { r = call(m, system, user, max); } catch (Exception e) { r = e; }
            if (ok(m, r, errors, t0)) return (String) r;
        }
        throw new Exception("all free models failed (" + String.join("; ", errors) + ")");
    }

    boolean ok(String m, Object r, List<String> errors, long t0) {
        if (r instanceof String) { coolUntil.remove(m); lastModel = m; System.out.println("AI ok " + m + " " + (System.currentTimeMillis() - t0) + "ms"); return true; }
        String msg = String.valueOf(((Exception) r).getMessage());
        errors.add(m.replaceFirst(":free$", "") + ": " + msg); System.out.println("AI fail " + m + " " + msg);
        coolUntil.put(m, System.currentTimeMillis() + (msg.startsWith("429") ? 120_000 : 30_000));
        return false;
    }

    String call(String m, String system, String user, int max) throws Exception {
        // Reasoning models spend tokens "thinking" before answering: keep effort low and leave headroom.
        String body = Json.str(obj("model", m, "max_tokens", Math.max(max * 2, 2000),
                "reasoning", obj("effort", "low", "exclude", true),
                "messages", List.of(obj("role", "system", "content", system), obj("role", "user", "content", user))));
        var req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(60))
                .header("Authorization", "Bearer " + key).header("Content-Type", "application/json")
                .header("HTTP-Referer", "http://localhost").header("X-Title", "BASE")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        var res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
        Map<String, Object> j;
        try { j = map(Json.parse(res.body())); } catch (Exception e) { throw new Exception(res.statusCode() + " bad response"); }
        if (res.statusCode() >= 400 || j.get("error") != null) {
            var er = map(j.get("error")); Object code = er.get("code");
            throw new Exception((code != null ? String.valueOf(code).replaceFirst("\\.0$", "") : String.valueOf(res.statusCode())) + " " + s(er, "message", "error"));
        }
        var ch = list(j.get("choices"));
        if (ch.isEmpty()) throw new Exception("no choices");
        String text = s(map(map(ch.get(0)).get("message")), "content", "").trim();
        text = text.replaceAll("(?s)<think>.*?</think>", "").trim();
        if (text.isEmpty()) throw new Exception("empty answer");
        return text;
    }

    /** Env var, else KEY=value from ./.env (so the key need not be exported every run). */
    static String env(String k) {
        String v = System.getenv(k); if (v != null && !v.isBlank()) return v.trim();
        try {
            for (String line : Files.readAllLines(Path.of(".env"))) {
                line = line.trim(); if (line.startsWith("export ")) line = line.substring(7).trim();
                if (line.startsWith(k + "=")) { v = line.substring(k.length() + 1).trim().replaceAll("^[\"']|[\"']$", ""); return v.isBlank() ? null : v; }
            }
        } catch (Exception ignored) {}
        return null;
    }
}
