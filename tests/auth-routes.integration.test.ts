// Integration: route handlers called directly with env simulated. Needs the dev DB (docker compose up -d; db:migrate; db:seed).
// Creates TEST-* tickets and removes them. Covers the R11c gate matrix: off / on+unset (fail-closed) / on+configured.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { loadEnv } from "../scripts/db";
import { loginLimiter, submitLimiter } from "../src/lib/auth";
import { getPool } from "../src/lib/db";
import * as health from "../src/app/api/health/route";
import * as login from "../src/app/api/auth/login/route";
import * as logout from "../src/app/api/auth/logout/route";
import * as tickets from "../src/app/api/tickets/route";
import * as ticketById from "../src/app/api/tickets/[id]/route";
import * as replies from "../src/app/api/tickets/[id]/replies/route";
import * as exporter from "../src/app/api/tickets/export/route";
import * as stats from "../src/app/api/stats/route";
import * as routing from "../src/app/api/routing-rules/route";
import * as routingById from "../src/app/api/routing-rules/[id]/route";
import * as faq from "../src/app/api/faq-entries/route";
import * as faqById from "../src/app/api/faq-entries/[id]/route";
import * as flags from "../src/app/api/flag-rules/route";
import * as flagsById from "../src/app/api/flag-rules/[id]/route";

const DB_URL = loadEnv();
const PASSWORD = "test-passphrase-r11c";
const SECRET = "test-session-secret-r11c";
const SAVED = { ...process.env };
const created: string[] = [];
let ipCounter = 0;
const freshIp = () => `10.99.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

const setEnv = (e: Record<string, string | undefined>) => {
  for (const k of ["NETLIFY_DB_URL", "STAFF_PASSWORD", "SESSION_SECRET"]) delete process.env[k];
  for (const [k, v] of Object.entries(e)) if (v !== undefined) process.env[k] = v;
};
const gateOff = () => setEnv({});
const gateUnset = () => setEnv({ NETLIFY_DB_URL: DB_URL });
const gateOn = () => setEnv({ NETLIFY_DB_URL: DB_URL, STAFF_PASSWORD: PASSWORD, SESSION_SECRET: SECRET });

beforeEach(() => {
  loginLimiter.clear();
  submitLimiter.clear();
});
afterEach(() => {
  process.env = { ...SAVED };
});
afterAll(async () => {
  if (created.length) await getPool().query("DELETE FROM tickets WHERE id = ANY($1::uuid[])", [created]);
  await getPool().end();
});

const URL_BASE = "http://localhost:3121";
const req = (path: string, init: { method?: string; body?: unknown; cookie?: string; ip?: string; headers?: Record<string, string> } = {}) =>
  new Request(`${URL_BASE}${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", "x-forwarded-for": init.ip ?? freshIp(), ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const ZERO = "00000000-0000-4000-8000-000000000000";

async function signIn(ip = freshIp()): Promise<string> {
  const res = await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD }, ip }));
  expect(res.status).toBe(200);
  const set = res.headers.get("set-cookie") ?? "";
  return set.split(";")[0];
}

async function makeTicket(email = "requester@example.com"): Promise<string> {
  const res = await tickets.POST(req("/api/tickets", { method: "POST", body: { title: "TEST auth ticket", body: "x", requesterEmail: email } }));
  expect(res.status).toBe(201);
  const id = (await res.json()).ticket.id as string;
  created.push(id);
  return id;
}

/** Every privileged endpoint, as a thunk taking the cookie (if any). Bodies are valid so only auth decides the outcome. */
const privileged: Array<[string, (cookie?: string) => Promise<Response>]> = [
  ["GET /api/tickets", (c) => tickets.GET(req("/api/tickets", { cookie: c }))],
  ["PATCH /api/tickets/:id", (c) => ticketById.PATCH(req(`/api/tickets/${ZERO}`, { method: "PATCH", body: { status: "closed" }, cookie: c }), ctx(ZERO))],
  ["POST replies (staff)", (c) => replies.POST(req(`/api/tickets/${ZERO}/replies`, { method: "POST", body: { author: "staff", body: "hi" }, cookie: c }), ctx(ZERO))],
  ["POST replies (default author=staff)", (c) => replies.POST(req(`/api/tickets/${ZERO}/replies`, { method: "POST", body: { body: "hi" }, cookie: c }), ctx(ZERO))],
  ["GET /api/tickets/export", (c) => exporter.GET(req("/api/tickets/export", { cookie: c }))],
  ["GET /api/stats", (c) => stats.GET(req("/api/stats", { cookie: c }))],
  ["GET /api/routing-rules", (c) => routing.GET(req("/api/routing-rules", { cookie: c }))],
  ["POST /api/routing-rules", (c) => routing.POST(req("/api/routing-rules", { method: "POST", body: {}, cookie: c }))],
  ["PATCH /api/routing-rules/:id", (c) => routingById.PATCH(req(`/api/routing-rules/${ZERO}`, { method: "PATCH", body: {}, cookie: c }), ctx(ZERO))],
  ["GET /api/faq-entries", (c) => faq.GET(req("/api/faq-entries", { cookie: c }))],
  ["POST /api/faq-entries", (c) => faq.POST(req("/api/faq-entries", { method: "POST", body: {}, cookie: c }))],
  ["PATCH /api/faq-entries/:id", (c) => faqById.PATCH(req(`/api/faq-entries/${ZERO}`, { method: "PATCH", body: {}, cookie: c }), ctx(ZERO))],
  ["GET /api/flag-rules", (c) => flags.GET(req("/api/flag-rules", { cookie: c }))],
  ["POST /api/flag-rules", (c) => flags.POST(req("/api/flag-rules", { method: "POST", body: {}, cookie: c }))],
  ["PATCH /api/flag-rules/:id", (c) => flagsById.PATCH(req(`/api/flag-rules/${ZERO}`, { method: "PATCH", body: {}, cookie: c }), ctx(ZERO))],
];

describe("gate OFF (no NETLIFY_DB_URL): factory/evaluator behaviour unchanged", () => {
  test("privileged endpoints are open without a session", async () => {
    gateOff();
    expect((await tickets.GET(req("/api/tickets"))).status).toBe(200);
    expect((await stats.GET(req("/api/stats"))).status).toBe(200);
    expect((await exporter.GET(req("/api/tickets/export"))).status).toBe(200);
    expect((await routing.GET(req("/api/routing-rules"))).status).toBe(200);
    expect((await faq.GET(req("/api/faq-entries"))).status).toBe(200);
    expect((await flags.GET(req("/api/flag-rules"))).status).toBe(200);
  });

  test("STAFF_PASSWORD alone does not turn the gate on locally", async () => {
    setEnv({ STAFF_PASSWORD: PASSWORD });
    expect((await stats.GET(req("/api/stats"))).status).toBe(200);
  });

  test("requester follow-up needs no email and staff reply needs no session", async () => {
    gateOff();
    const id = await makeTicket();
    const followUp = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "still broken" } }), ctx(id));
    expect(followUp.status).toBe(201);
    const staffReply = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "staff", body: "fixed" } }), ctx(id));
    expect(staffReply.status).toBe(201);
  });

  test("submissions are not rate limited locally (the evaluator creates many tickets)", async () => {
    gateOff();
    const ip = freshIp();
    for (let i = 0; i < 35; i++) {
      const res = await tickets.POST(req("/api/tickets", { method: "POST", body: { title: "TEST burst" }, ip }));
      expect(res.status).toBe(201);
      created.push((await res.json()).ticket.id);
    }
  });
});

describe("gate ON but STAFF_PASSWORD unset (fail closed)", () => {
  test.each(privileged)("%s -> 503 STAFF_PASSWORD is not configured", async (_name, call) => {
    gateUnset();
    const res = await call();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "STAFF_PASSWORD is not configured" });
  });

  test("a forged-looking cookie does not open anything", async () => {
    gateUnset();
    const res = await stats.GET(req("/api/stats", { cookie: "helpdesk_session=9999999999999.abc.def" }));
    expect(res.status).toBe(503);
  });

  test("login is 503 too", async () => {
    gateUnset();
    const res = await login.POST(req("/api/auth/login", { method: "POST", body: { password: "" } }));
    expect(res.status).toBe(503);
  });

  test("public endpoints still work: submit, requester follow-up with matching email, health, logout; ticket detail is 401 (never open)", async () => {
    gateUnset();
    const id = await makeTicket("Owner@Example.com");
    const detail = await ticketById.GET(req(`/api/tickets/${id}`), ctx(id));
    expect(detail.status).toBe(401);
    const ok = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "thanks", requesterEmail: " owner@example.com " } }), ctx(id));
    expect(ok.status).toBe(201);
    expect((await health.GET()).status).toBe(200);
    expect((await logout.POST(req("/api/auth/logout", { method: "POST" }))).status).toBe(200);
  });
});

describe("gate ON with STAFF_PASSWORD + SESSION_SECRET", () => {
  test.each(privileged)("%s -> 401 JSON without a session; nothing changes", async (_name, call) => {
    gateOn();
    const res = await call();
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect((await res.json()).error).toMatch(/sign-in required/i);
  });

  test("a garbage cookie is 401", async () => {
    gateOn();
    expect((await stats.GET(req("/api/stats", { cookie: "helpdesk_session=nope" }))).status).toBe(401);
  });

  test("correct password sets an HttpOnly, SameSite=Lax, 7-day cookie; privileged calls then succeed", async () => {
    gateOn();
    const res = await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD } }));
    expect(res.status).toBe(200);
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^helpdesk_session=\d+\.[\w-]+\.[\w-]+;/);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=lax/i);
    expect(set).toMatch(/Max-Age=604800/i);
    expect(set).toMatch(/Path=\//i);
    expect(set).not.toMatch(/Secure/i);
    const cookie = set.split(";")[0];
    for (const [name, call] of privileged.slice(0, 1).concat(privileged.slice(4, 7))) {
      expect([name, (await call(cookie)).status]).toEqual([name, 200]);
    }
  });

  test("cookie is Secure over https (URL or x-forwarded-proto)", async () => {
    gateOn();
    const viaHeader = await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD }, headers: { "x-forwarded-proto": "https" } }));
    expect(viaHeader.headers.get("set-cookie")).toMatch(/Secure/i);
    const viaUrl = await login.POST(new Request("https://helpdesk.example/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }) }));
    expect(viaUrl.headers.get("set-cookie")).toMatch(/Secure/i);
  });

  test("a staff session can use staff replies and PATCH on a real ticket", async () => {
    gateOn();
    const id = await makeTicket();
    const cookie = await signIn();
    const reply = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "staff", body: "on it" }, cookie }), ctx(id));
    expect(reply.status).toBe(201);
    const patch = await ticketById.PATCH(req(`/api/tickets/${id}`, { method: "PATCH", body: { status: "closed" }, cookie }), ctx(id));
    expect(patch.status).toBe(200);
    expect((await patch.json()).ticket.status).toBe("closed");
  });

  test("wrong password -> 401 and counts toward the limit; the 11th attempt is 429 even with the right password", async () => {
    gateOn();
    const ip = freshIp();
    for (let i = 0; i < 10; i++) {
      const res = await login.POST(req("/api/auth/login", { method: "POST", body: { password: `wrong-${i}` }, ip }));
      expect(res.status).toBe(401);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    const blocked = await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD }, ip }));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = await blocked.json();
    expect(body.error).toMatch(/try again in about \d+ minute/i);
    expect(body.retryAfterSeconds).toBeGreaterThan(0);
    // Another address is unaffected.
    expect((await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD } }))).status).toBe(200);
  });

  test("missing or non-string password is 400 and is not counted as a failure", async () => {
    gateOn();
    const ip = freshIp();
    for (let i = 0; i < 12; i++) {
      expect((await login.POST(req("/api/auth/login", { method: "POST", body: i % 2 ? {} : { password: 5 }, ip }))).status).toBe(400);
    }
    expect((await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD }, ip }))).status).toBe(200);
  });

  test("logout clears the cookie", async () => {
    gateOn();
    const res = await logout.POST(req("/api/auth/logout", { method: "POST", cookie: await signIn() }));
    expect(res.status).toBe(200);
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^helpdesk_session=;/);
    expect(set).toMatch(/Max-Age=0/i);
    expect(set).toMatch(/HttpOnly/i);
  });

  test("a session made under another secret is rejected", async () => {
    gateOn();
    const cookie = await signIn();
    setEnv({ NETLIFY_DB_URL: DB_URL, STAFF_PASSWORD: PASSWORD, SESSION_SECRET: "rotated-secret" });
    expect((await stats.GET(req("/api/stats", { cookie }))).status).toBe(401);
  });

  test("SESSION_SECRET is optional: STAFF_PASSWORD alone works end to end", async () => {
    setEnv({ NETLIFY_DB_URL: DB_URL, STAFF_PASSWORD: PASSWORD });
    const cookie = await signIn();
    expect((await stats.GET(req("/api/stats", { cookie }))).status).toBe(200);
  });

  describe("requester follow-up authorization", () => {
    test("non-matching email -> 403 and nothing is written", async () => {
      gateOn();
      const id = await makeTicket("owner@example.com");
      const before = await getPool().query("SELECT count(*)::int AS n FROM replies WHERE ticket_id = $1", [id]);
      const bad = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "hi", requesterEmail: "intruder@example.com" } }), ctx(id));
      expect(bad.status).toBe(403);
      expect((await bad.json()).error).toMatch(/requesterEmail/);
      const after = await getPool().query("SELECT count(*)::int AS n FROM replies WHERE ticket_id = $1", [id]);
      expect(after.rows[0].n).toBe(before.rows[0].n);
    });

    test("missing email, non-string email, and empty email -> 403", async () => {
      gateOn();
      const id = await makeTicket("owner@example.com");
      for (const extra of [{}, { requesterEmail: 7 }, { requesterEmail: "" }]) {
        const res = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "hi", ...extra } }), ctx(id));
        expect(res.status).toBe(403);
      }
    });

    test("a ticket with no email on file cannot be followed up by the public (empty never matches)", async () => {
      gateOn();
      const id = await makeTicket("");
      const res = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "hi", requesterEmail: "" } }), ctx(id));
      expect(res.status).toBe(403);
    });

    test("matching email (case/space-insensitive) -> 201; unknown ticket -> 404", async () => {
      gateOn();
      const id = await makeTicket("owner@example.com");
      const ok = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "hi", requesterEmail: "  OWNER@example.com" } }), ctx(id));
      expect(ok.status).toBe(201);
      const missing = await replies.POST(req(`/api/tickets/${ZERO}/replies`, { method: "POST", body: { author: "requester", body: "hi", requesterEmail: "a@b.co" } }), ctx(ZERO));
      expect(missing.status).toBe(404);
    });

    test("a staff session may log a follow-up without the email", async () => {
      gateOn();
      const id = await makeTicket("owner@example.com");
      const cookie = await signIn();
      const res = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "phoned in" }, cookie }), ctx(id));
      expect(res.status).toBe(201);
    });

    test("staff reply without a session is 401 even with a matching requesterEmail", async () => {
      gateOn();
      const id = await makeTicket("owner@example.com");
      const res = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "staff", body: "hi", requesterEmail: "owner@example.com" } }), ctx(id));
      expect(res.status).toBe(401);
    });
  });

  test("public submit works logged out; the 31st submission from one IP in an hour is 429", async () => {
    gateOn();
    const ip = freshIp();
    for (let i = 0; i < 30; i++) {
      const res = await tickets.POST(req("/api/tickets", { method: "POST", body: { title: "TEST rl" }, ip }));
      expect(res.status).toBe(201);
      created.push((await res.json()).ticket.id);
    }
    const limited = await tickets.POST(req("/api/tickets", { method: "POST", body: { title: "TEST rl" }, ip }));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await limited.json()).error).toMatch(/too many tickets/i);
    const other = await tickets.POST(req("/api/tickets", { method: "POST", body: { title: "TEST rl" } }));
    expect(other.status).toBe(201);
    created.push((await other.json()).ticket.id);
  });

  test("GET /api/tickets/:id needs a session or viewer pass (R11d); /api/health stays public", async () => {
    gateOn();
    const id = await makeTicket();
    expect((await ticketById.GET(req(`/api/tickets/${id}`), ctx(id))).status).toBe(401);
    expect((await health.GET()).status).toBe(200);
  });
});
