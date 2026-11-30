import { describe, expect, test } from "vitest";
import {
  SESSION_TTL_SECONDS, clientIp, createRateLimiter, emailsMatch, gateState, parseCookie, passwordMatches, signSession, verifySession,
  VIEWER_TTL_SECONDS, signViewerPass, verifyViewerPass,
} from "../src/lib/auth";

const T0 = 1_800_000_000_000;
const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

describe("gateState matrix", () => {
  test.each([
    [{}, "off"],
    [{ STAFF_PASSWORD: "pw" }, "off"],
    [{ NETLIFY_DB_URL: "" }, "off"],
    [{ NETLIFY_DB_URL: "postgres://x" }, "misconfigured"],
    [{ NETLIFY_DB_URL: "postgres://x", STAFF_PASSWORD: "" }, "misconfigured"],
    [{ NETLIFY_DB_URL: "postgres://x", STAFF_PASSWORD: "pw" }, "on"],
  ])("%j -> %s", (e, expected) => {
    expect(gateState(env(e))).toBe(expected);
  });
});

describe("session tokens", () => {
  const e = env({ STAFF_PASSWORD: "pw", SESSION_SECRET: "secret-1" });

  test("a fresh token verifies and carries a 7-day expiry", () => {
    const token = signSession(T0, e);
    expect(verifySession(token, T0 + 1000, e)).toBe(true);
    expect(SESSION_TTL_SECONDS).toBe(7 * 24 * 60 * 60);
    expect(verifySession(token, T0 + SESSION_TTL_SECONDS * 1000 - 1, e)).toBe(true);
    expect(verifySession(token, T0 + SESSION_TTL_SECONDS * 1000 + 1, e)).toBe(false);
  });

  test("tokens are unique per login (random nonce)", () => {
    expect(signSession(T0, e)).not.toBe(signSession(T0, e));
  });

  test("rejects tampered, truncated, empty and garbage tokens", () => {
    const token = signSession(T0, e);
    const [exp, nonce, mac] = token.split(".");
    expect(verifySession(`${Number(exp) + 1000}.${nonce}.${mac}`, T0, e)).toBe(false);
    expect(verifySession(`${exp}.${nonce}.${mac.slice(0, -2)}AA`, T0, e)).toBe(false);
    expect(verifySession(`${exp}.${nonce}`, T0, e)).toBe(false);
    for (const bad of ["", "a.b.c", undefined, "....", "x".repeat(500)]) expect(verifySession(bad, T0, e)).toBe(false);
  });

  test("a token signed with another secret is rejected; so is one after the password changes", () => {
    const token = signSession(T0, e);
    expect(verifySession(token, T0, env({ STAFF_PASSWORD: "pw", SESSION_SECRET: "other" }))).toBe(false);
    expect(verifySession(token, T0, env({ STAFF_PASSWORD: "rotated", SESSION_SECRET: "secret-1" }))).toBe(false);
  });

  test("SESSION_SECRET falls back to STAFF_PASSWORD (one variable to set)", () => {
    const only = env({ STAFF_PASSWORD: "pw" });
    expect(verifySession(signSession(T0, only), T0, only)).toBe(true);
  });

  test("nothing verifies, and nothing can be signed, without a password configured", () => {
    expect(() => signSession(T0, env({}))).toThrow(/STAFF_PASSWORD/);
    expect(verifySession("1.2.3", T0, env({}))).toBe(false);
  });
});

describe("passwordMatches", () => {
  test("accepts the exact password only", () => {
    const e = env({ STAFF_PASSWORD: "correct horse" });
    expect(passwordMatches("correct horse", e)).toBe(true);
    for (const bad of ["correct hors", "correct horse ", "", "CORRECT HORSE", "x".repeat(10_000)]) expect(passwordMatches(bad, e)).toBe(false);
  });
  test("never matches when no password is configured, even an empty input", () => {
    expect(passwordMatches("", env({}))).toBe(false);
    expect(passwordMatches("", env({ STAFF_PASSWORD: "" }))).toBe(false);
  });
});

describe("emailsMatch", () => {
  test("case/space-insensitive equality; empty never matches", () => {
    expect(emailsMatch(" Ann@Example.com ", "ann@example.com")).toBe(true);
    expect(emailsMatch("ann@example.com", "bob@example.com")).toBe(false);
    expect(emailsMatch("", "")).toBe(false);
    expect(emailsMatch("ann@example.com", "")).toBe(false);
  });
});

describe("rate limiter", () => {
  test("blocks at the limit, reports retry time, and recovers when the window passes", () => {
    const rl = createRateLimiter(3, 1000);
    for (let i = 0; i < 3; i++) {
      expect(rl.check("ip", T0 + i).blocked).toBe(false);
      rl.hit("ip", T0 + i);
    }
    const blocked = rl.check("ip", T0 + 10);
    expect(blocked.blocked).toBe(true);
    expect(blocked.retryAfterSeconds).toBe(1);
    expect(rl.check("other", T0 + 10).blocked).toBe(false);
    expect(rl.check("ip", T0 + 2000).blocked).toBe(false);
  });
  test("reset clears a key", () => {
    const rl = createRateLimiter(1, 1000);
    rl.hit("ip", T0);
    expect(rl.check("ip", T0).blocked).toBe(true);
    rl.reset("ip");
    expect(rl.check("ip", T0).blocked).toBe(false);
  });
});

describe("request helpers", () => {
  test("parseCookie finds a named cookie among several", () => {
    expect(parseCookie("a=1; helpdesk_session=abc.def; b=2", "helpdesk_session")).toBe("abc.def");
    expect(parseCookie("a=1", "helpdesk_session")).toBeUndefined();
    expect(parseCookie(null, "x")).toBeUndefined();
  });
  test("clientIp prefers the Netlify header, then first X-Forwarded-For hop, then a fixed bucket", () => {
    expect(clientIp(new Headers({ "x-nf-client-connection-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientIp(new Headers({ "x-forwarded-for": "2.2.2.2, 3.3.3.3" }))).toBe("2.2.2.2");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("viewer pass tokens (injectable clock)", () => {
  const E = env({ STAFF_PASSWORD: "pw", SESSION_SECRET: "sec" });
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";

  test("TTL is 8 hours; valid until the instant of expiry", () => {
    expect(VIEWER_TTL_SECONDS).toBe(8 * 60 * 60);
    const token = signViewerPass(A, T0, E);
    expect(verifyViewerPass(token, A, T0 + 1000, E)).toBe(true);
    expect(verifyViewerPass(token, A, T0 + VIEWER_TTL_SECONDS * 1000 - 1, E)).toBe(true);
    expect(verifyViewerPass(token, A, T0 + VIEWER_TTL_SECONDS * 1000, E)).toBe(false);
    expect(verifyViewerPass(token, A, T0 + VIEWER_TTL_SECONDS * 1000 + 60_000, E)).toBe(false);
  });

  test("a pass for ticket A never verifies for ticket B", () => {
    expect(verifyViewerPass(signViewerPass(A, T0, E), B, T0, E)).toBe(false);
  });

  test("rewriting the id or expiry in a token breaks the signature", () => {
    const [, exp, mac] = signViewerPass(A, T0, E).split(".");
    expect(verifyViewerPass(`${B}.${exp}.${mac}`, B, T0, E)).toBe(false);
    expect(verifyViewerPass(`${A}.${Number(exp) + 99_999_999}.${mac}`, A, T0, E)).toBe(false);
  });

  test("wrong secret, garbage, and missing secrets are rejected; falls back to STAFF_PASSWORD", () => {
    const token = signViewerPass(A, T0, E);
    expect(verifyViewerPass(token, A, T0, env({ STAFF_PASSWORD: "pw", SESSION_SECRET: "other" }))).toBe(false);
    expect(verifyViewerPass("nope", A, T0, E)).toBe(false);
    expect(verifyViewerPass(undefined, A, T0, E)).toBe(false);
    expect(verifyViewerPass(token, A, T0, env({}))).toBe(false);
    expect(() => signViewerPass(A, T0, env({}))).toThrow();
    const pwOnly = env({ STAFF_PASSWORD: "pw" });
    expect(verifyViewerPass(signViewerPass(A, T0, pwOnly), A, T0, pwOnly)).toBe(true);
  });

  test("a staff session token is not a viewer pass", () => {
    expect(verifyViewerPass(signSession(T0, E), A, T0, E)).toBe(false);
  });
});
