package base;

import java.math.BigInteger;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.RSAPublicKeySpec;
import java.time.Duration;
import java.util.*;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import static base.Json.*;

/**
 * Built-in auth: PBKDF2 password hashing + server-side sessions.
 * Optional Clerk: verifies Clerk session JWTs (RS256) against Clerk's JWKS (JDK crypto only).
 *   CLERK_PUBLISHABLE_KEY  (pk_test_… / pk_live_…)  enables the "Continue with Clerk" button
 *   CLERK_ISSUER           optional, defaults to https://<frontend-api-domain>
 *   CLERK_SECRET_KEY       optional, used to look up name/email via Clerk Backend API
 * BASE_AUTH=open           dev only: name-only guest login (also used by nothing else)
 */
public final class Auth {
    private Auth() {}
    static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    public static final boolean OPEN = "open".equals(System.getenv("BASE_AUTH"));
    public static final String CLERK_PK = blank(System.getenv("CLERK_PUBLISHABLE_KEY"));
    static String blank(String s) { return s == null || s.isBlank() ? null : s.trim(); }

    public static String clerkDomain() {
        if (CLERK_PK == null) return null;
        try { String b = CLERK_PK.substring(CLERK_PK.indexOf('_', 3) + 1); b = b.substring(b.indexOf('_') + 1);
            String d = new String(Base64.getDecoder().decode(b), StandardCharsets.UTF_8); return d.endsWith("$") ? d.substring(0, d.length() - 1) : d; }
        catch (Exception e) { return null; }
    }
    public static String clerkIssuer() { String i = blank(System.getenv("CLERK_ISSUER")); return i != null ? i : clerkDomain() == null ? null : "https://" + clerkDomain(); }

    // ---- passwords ----
    public static String newSalt() { byte[] b = new byte[16]; new SecureRandom().nextBytes(b); return HexFormat.of().formatHex(b); }
    public static String hash(String pw, String saltHex) {
        try {
            var spec = new PBEKeySpec(pw.toCharArray(), HexFormat.of().parseHex(saltHex), 120_000, 256);
            return HexFormat.of().formatHex(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded());
        } catch (Exception e) { throw new RuntimeException(e); }
    }
    public static boolean check(String pw, String saltHex, String hashHex) {
        return MessageDigest.isEqual(hash(pw, saltHex).getBytes(StandardCharsets.UTF_8), hashHex.getBytes(StandardCharsets.UTF_8));
    }

    // ---- login throttle (per email) ----
    static final Map<String, long[]> FAILS = new java.util.concurrent.ConcurrentHashMap<>();
    public static boolean throttled(String key) { var f = FAILS.get(key); return f != null && f[0] >= 6 && System.currentTimeMillis() - f[1] < 300_000; }
    public static void fail(String key) { FAILS.compute(key, (k, f) -> (f == null || System.currentTimeMillis() - f[1] > 300_000) ? new long[]{1, System.currentTimeMillis()} : new long[]{f[0] + 1, f[1]}); }
    public static void ok(String key) { FAILS.remove(key); }

    // ---- Clerk JWT ----
    static volatile Map<String, Object> jwksCache; static volatile long jwksAt;
    static Map<String, Object> jwks(boolean force) throws Exception {
        if (!force && jwksCache != null && System.currentTimeMillis() - jwksAt < 3600_000) return jwksCache;
        String iss = clerkIssuer(); if (iss == null) throw new Exception("clerk not configured");
        var req = HttpRequest.newBuilder(URI.create(iss + "/.well-known/jwks.json")).timeout(Duration.ofSeconds(15)).build();
        var res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() != 200) throw new Exception("jwks HTTP " + res.statusCode());
        jwksCache = map(Json.parse(res.body())); jwksAt = System.currentTimeMillis(); return jwksCache;
    }

    /** Pure verifier (unit-testable): checks RS256 signature, exp, nbf, iss. Returns claims. */
    public static Map<String, Object> verifyJwt(String jwt, Map<String, Object> jwks, String issuer, long nowSec) throws Exception {
        String[] p = jwt.split("\\.");
        if (p.length != 3) throw new Exception("bad token");
        var dec = Base64.getUrlDecoder();
        var head = map(Json.parse(new String(dec.decode(p[0]), StandardCharsets.UTF_8)));
        if (!"RS256".equals(head.get("alg"))) throw new Exception("unsupported alg");
        Map<String, Object> key = null;
        for (Object k : list(jwks.get("keys"))) if (Objects.equals(map(k).get("kid"), head.get("kid"))) key = map(k);
        if (key == null) throw new Exception("unknown key id");
        var pub = KeyFactory.getInstance("RSA").generatePublic(new RSAPublicKeySpec(new BigInteger(1, dec.decode(s(key, "n", ""))), new BigInteger(1, dec.decode(s(key, "e", "")))));
        var sig = Signature.getInstance("SHA256withRSA"); sig.initVerify(pub); sig.update((p[0] + "." + p[1]).getBytes(StandardCharsets.US_ASCII));
        if (!sig.verify(dec.decode(p[2]))) throw new Exception("bad signature");
        var c = map(Json.parse(new String(dec.decode(p[1]), StandardCharsets.UTF_8)));
        if (l(c, "exp", 0) < nowSec) throw new Exception("token expired");
        if (c.get("nbf") != null && l(c, "nbf", 0) > nowSec + 30) throw new Exception("token not yet valid");
        if (issuer == null || !issuer.equals(c.get("iss"))) throw new Exception("wrong issuer");
        if (s(c, "sub") == null) throw new Exception("no subject");
        return c;
    }

    public static Map<String, Object> verifyClerk(String jwt) throws Exception {
        try { return verifyJwt(jwt, jwks(false), clerkIssuer(), System.currentTimeMillis() / 1000); }
        catch (Exception e) { if ("unknown key id".equals(e.getMessage())) return verifyJwt(jwt, jwks(true), clerkIssuer(), System.currentTimeMillis() / 1000); throw e; }
    }

    /** Best-effort profile lookup via Clerk Backend API; falls back to claims. */
    public static Map<String, String> clerkProfile(Map<String, Object> claims) {
        String name = s(claims, "name"), email = s(claims, "email"), sk = blank(System.getenv("CLERK_SECRET_KEY"));
        if ((name == null || email == null) && sk != null) {
            try {
                var req = HttpRequest.newBuilder(URI.create("https://api.clerk.com/v1/users/" + s(claims, "sub", ""))).timeout(Duration.ofSeconds(10)).header("Authorization", "Bearer " + sk).build();
                var res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() == 200) { var u = map(Json.parse(res.body()));
                    String fn = s(u, "first_name", ""), ln = s(u, "last_name", ""); if (name == null && !(fn + ln).isBlank()) name = (fn + " " + ln).trim();
                    for (Object e : list(u.get("email_addresses"))) { if (email == null) email = s(map(e), "email_address"); } }
            } catch (Exception ignored) {}
        }
        var out = new HashMap<String, String>(); out.put("name", name != null ? name : email != null ? email.split("@")[0] : "Clerk user"); out.put("email", email); return out;
    }
}
