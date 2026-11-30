// Integration (R11d): route handlers called directly with env simulated. Needs the dev DB (docker compose up -d; db:migrate; db:seed).
// Creates TEST-* tickets and removes them. Covers the viewer-pass access matrix with the gate on.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { loadEnv } from "../scripts/db";
import { loginLimiter, signViewerPass, submitLimiter } from "../src/lib/auth";
import { getPool } from "../src/lib/db";
import * as login from "../src/app/api/auth/login/route";
import * as tickets from "../src/app/api/tickets/route";
import * as ticketById from "../src/app/api/tickets/[id]/route";
import * as replies from "../src/app/api/tickets/[id]/replies/route";
import * as viewerPass from "../src/app/api/tickets/[id]/viewer-pass/route";
import * as routing from "../src/app/api/routing-rules/route";
import * as faq from "../src/app/api/faq-entries/route";
import * as flags from "../src/app/api/flag-rules/route";
import * as stats from "../src/app/api/stats/route";

const DB_URL = loadEnv();
const PASSWORD = "test-passphrase-r11d";
const SECRET = "test-session-secret-r11d";
const SAVED = { ...process.env };
const created: string[] = [];
let ipCounter = 0;
const freshIp = () => `10.98.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

const setEnv = (e: Record<string, string | undefined>) => {
  for (const k of ["NETLIFY_DB_URL", "STAFF_PASSWORD", "SESSION_SECRET"]) delete process.env[k];
  for (const [k, v] of Object.entries(e)) if (v !== undefined) process.env[k] = v;
};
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

const req = (path: string, init: { method?: string; body?: unknown; cookie?: string; ip?: string; url?: string } = {}) =>
  new Request(`${init.url ?? "http://localhost:3121"}${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", "x-forwarded-for": init.ip ?? freshIp(), ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const ZERO = "00000000-0000-4000-8000-000000000000";
const EMAIL = "owner-r11d@example.com";

async function makeTicket(email = EMAIL, title = "TEST viewer pass ticket"): Promise<string> {
  const res = await tickets.POST(req("/api/tickets", { method: "POST", body: { title, body: "secret thread body", requesterEmail: email } }));
  expect(res.status).toBe(201);
  const id = (await res.json()).ticket.id as string;
  created.push(id);
  return id;
}
const getPass = (id: string, email: string, ip = freshIp(), url?: string) => viewerPass.POST(req(`/api/tickets/${id}/viewer-pass`, { method: "POST", body: { requesterEmail: email }, ip, url }), ctx(id));
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const detail = (id: string, cookie?: string) => ticketById.GET(req(`/api/tickets/${id}`, { cookie }), ctx(id));

async function staffCookie(): Promise<string> {
  const res = await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD } }));
  return cookieOf(res);
}

describe("viewer pass: access matrix (gate on)", () => {
  test("bare UUID with no credentials -> 401 and no ticket data, for real and unknown tickets alike", async () => {
    gateOn();
    const id = await makeTicket();
    for (const target of [id, ZERO]) {
      const res = await detail(target);
      expect(res.status).toBe(401);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: "Verify your email to view this ticket" });
      expect(text).not.toMatch(/secret thread body|TEST viewer pass|owner-r11d|activity/);
    }
  });

  test("matching email (case/space-insensitive) -> 200 + HttpOnly SameSite=Lax 8h cookie; the cookie opens detail with ticket and activity", async () => {
    gateOn();
    const id = await makeTicket();
    const res = await getPass(id, `  ${EMAIL.toUpperCase()} `);
    expect(res.status).toBe(200);
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(new RegExp(`^helpdesk_viewer=${id}\\.\\d+\\.[\\w-]+;`));
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=lax/i);
    expect(set).toMatch(/Max-Age=28800/i);
    expect(set).toMatch(/Path=\//i);
    expect(set).not.toMatch(/Secure/i);
    const read = await detail(id, cookieOf(res));
    expect(read.status).toBe(200);
    const body = await read.json();
    expect(body.ticket.id).toBe(id);
    expect(Array.isArray(body.activity)).toBe(true);
  });

  test("cookie is Secure over https", async () => {
    gateOn();
    const id = await makeTicket();
    const res = await getPass(id, EMAIL, freshIp(), "https://helpdesk.example");
    expect(res.headers.get("set-cookie")).toMatch(/Secure/i);
  });

  test("wrong email -> 401 with no cookie, and counts toward the limiter: the 11th attempt is 429 even with the right email", async () => {
    gateOn();
    const id = await makeTicket();
    const ip = freshIp();
    for (let i = 0; i < 10; i++) {
      const res = await getPass(id, `wrong-${i}@example.com`, ip);
      expect(res.status).toBe(401);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    const blocked = await getPass(id, EMAIL, ip);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await getPass(id, EMAIL)).status).toBe(200); // another address is unaffected
  });

  test("wrong-email attempts do not lock staff sign-in from the same IP", async () => {
    gateOn();
    const id = await makeTicket();
    const ip = freshIp();
    for (let i = 0; i < 10; i++) await getPass(id, "nope@example.com", ip);
    const res = await login.POST(req("/api/auth/login", { method: "POST", body: { password: PASSWORD }, ip }));
    expect(res.status).toBe(200);
  });

  test("unknown ticket and ticket with no email on file are indistinguishable 401s", async () => {
    gateOn();
    const noEmail = await makeTicket("");
    expect((await getPass(ZERO, EMAIL)).status).toBe(401);
    expect((await getPass(noEmail, "")).status).toBe(400);
    expect((await getPass(noEmail, "anyone@example.com")).status).toBe(401);
  });

  test("a pass for ticket A does not open ticket B", async () => {
    gateOn();
    const a = await makeTicket(EMAIL, "TEST pass A");
    const b = await makeTicket(EMAIL, "TEST pass B");
    const cookie = cookieOf(await getPass(a, EMAIL));
    expect((await detail(a, cookie)).status).toBe(200);
    const res = await detail(b, cookie);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Verify your email to view this ticket" });
  });

  test("a tampered or foreign-secret pass is 401", async () => {
    gateOn();
    const id = await makeTicket();
    const good = cookieOf(await getPass(id, EMAIL));
    expect((await detail(id, `${good}x`)).status).toBe(401);
    const forged = `helpdesk_viewer=${signViewerPass(id, Date.now(), { STAFF_PASSWORD: "x", SESSION_SECRET: "y" } as unknown as NodeJS.ProcessEnv)}`;
    expect((await detail(id, forged)).status).toBe(401);
  });

  test("an expired pass is 401 (injected past clock)", async () => {
    gateOn();
    const id = await makeTicket();
    const old = `helpdesk_viewer=${signViewerPass(id, Date.now() - 9 * 60 * 60 * 1000)}`;
    expect((await detail(id, old)).status).toBe(401);
    const fresh = `helpdesk_viewer=${signViewerPass(id, Date.now() - 7 * 60 * 60 * 1000)}`;
    expect((await detail(id, fresh)).status).toBe(200);
  });

  test("a staff session reads any ticket", async () => {
    gateOn();
    const id = await makeTicket();
    expect((await detail(id, await staffCookie())).status).toBe(200);
  });

  test("a viewer pass cannot PATCH, post staff replies, list tickets, or touch rules/stats", async () => {
    gateOn();
    const id = await makeTicket();
    const cookie = cookieOf(await getPass(id, EMAIL));
    const patch = await ticketById.PATCH(req(`/api/tickets/${id}`, { method: "PATCH", body: { status: "closed" }, cookie }), ctx(id));
    expect(patch.status).toBe(401);
    const staffReply = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "staff", body: "hax" }, cookie }), ctx(id));
    expect(staffReply.status).toBe(401);
    const defaultAuthor = await replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { body: "hax" }, cookie }), ctx(id));
    expect(defaultAuthor.status).toBe(401);
    for (const call of [
      () => tickets.GET(req("/api/tickets", { cookie })),
      () => stats.GET(req("/api/stats", { cookie })),
      () => routing.GET(req("/api/routing-rules", { cookie })),
      () => routing.POST(req("/api/routing-rules", { method: "POST", body: {}, cookie })),
      () => faq.POST(req("/api/faq-entries", { method: "POST", body: {}, cookie })),
      () => flags.POST(req("/api/flag-rules", { method: "POST", body: {}, cookie })),
    ]) expect((await call()).status).toBe(401);
    const after = await getPool().query("SELECT status FROM tickets WHERE id = $1", [id]);
    expect(after.rows[0].status).not.toBe("closed");
    const staffReplies = await getPool().query("SELECT count(*)::int AS n FROM replies WHERE ticket_id = $1 AND author = 'staff'", [id]);
    expect(staffReplies.rows[0].n).toBe(0);
  });
});

describe("viewer pass: requester follow-up", () => {
  const followUp = (id: string, extra: Record<string, unknown>, cookie?: string) =>
    replies.POST(req(`/api/tickets/${id}/replies`, { method: "POST", body: { author: "requester", body: "still broken", ...extra }, cookie }), ctx(id));

  test("a viewer pass for the ticket authorizes a follow-up without re-sending the email; auto-answered tickets reopen", async () => {
    gateOn();
    const id = await makeTicket(EMAIL, "TEST how do I export my data");
    const cookie = cookieOf(await getPass(id, EMAIL));
    const res = await followUp(id, {}, cookie);
    expect(res.status).toBe(201);
    expect((await res.json()).ticket.needsHuman).toBe(true);
  });

  test("a pass for another ticket does not authorize a follow-up (403); neither does no credential", async () => {
    gateOn();
    const a = await makeTicket();
    const b = await makeTicket();
    const cookie = cookieOf(await getPass(a, EMAIL));
    expect((await followUp(b, {}, cookie)).status).toBe(403);
    expect((await followUp(b, {})).status).toBe(403);
  });

  test("after the pass expires, a matching requesterEmail still works", async () => {
    gateOn();
    const id = await makeTicket();
    const expired = `helpdesk_viewer=${signViewerPass(id, Date.now() - 9 * 60 * 60 * 1000)}`;
    expect((await followUp(id, {}, expired)).status).toBe(403);
    expect((await followUp(id, { requesterEmail: EMAIL }, expired)).status).toBe(201);
  });
});

describe("viewer pass: gate states", () => {
  test("gate off: detail is open as before; the viewer-pass endpoint needs no cookie", async () => {
    setEnv({});
    const id = await makeTicket();
    expect((await detail(id)).status).toBe(200);
    const res = await getPass(id, "anything@example.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("deployed but STAFF_PASSWORD unset: detail and viewer-pass are 401, a forged pass opens nothing", async () => {
    setEnv({ NETLIFY_DB_URL: DB_URL });
    const id = await makeTicket();
    expect((await detail(id)).status).toBe(401);
    expect((await getPass(id, EMAIL)).status).toBe(401);
    const forged = `helpdesk_viewer=${signViewerPass(id, Date.now(), { SESSION_SECRET: "s" } as unknown as NodeJS.ProcessEnv)}`;
    setEnv({ NETLIFY_DB_URL: DB_URL, SESSION_SECRET: "s" });
    expect((await detail(id, forged)).status).toBe(401);
  });

  test("a malformed id is 404 (not an existence signal)", async () => {
    gateOn();
    expect((await detail("not-a-uuid")).status).toBe(404);
  });
});
