// Staff passphrase gate (R11c). Pure and server-only: node:crypto, no Next imports, so it is unit-testable.
// STAFF_PASSWORD / SESSION_SECRET are read from the environment here and nowhere that a client component imports.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "helpdesk_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const LOGIN_FAILURE_LIMIT = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const SUBMIT_LIMIT = 30;
export const SUBMIT_WINDOW_MS = 60 * 60 * 1000;

type Env = NodeJS.ProcessEnv;

/**
 * off:           no NETLIFY_DB_URL (local dev, the factory evaluator): everything is open.
 * misconfigured: deployed (NETLIFY_DB_URL present) but STAFF_PASSWORD unset: privileged endpoints fail closed (503).
 * on:            deployed with a password: privileged endpoints need a valid session.
 */
export type GateState = "off" | "misconfigured" | "on";

export function gateState(env: Env = process.env): GateState {
  if (!env.NETLIFY_DB_URL) return "off";
  return env.STAFF_PASSWORD ? "on" : "misconfigured";
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();
const b64url = (b: Buffer) => b.toString("base64url");

/** Constant-time string equality: both sides are hashed to 32 bytes first so lengths never leak. */
function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

export function passwordMatches(input: string, env: Env = process.env): boolean {
  const expected = env.STAFF_PASSWORD;
  if (!expected) return false;
  return safeEqual(input, expected);
}

export function emailsMatch(posted: string, onTicket: string): boolean {
  const a = posted.trim().toLowerCase();
  const b = onTicket.trim().toLowerCase();
  if (a === "" || b === "") return false;
  return safeEqual(a, b);
}

// ---------- sessions: "<expiresAtMs>.<nonce>.<mac>" ----------

/** MAC key is SESSION_SECRET (falls back to STAFF_PASSWORD). The password digest is also MACed, so rotating the password revokes sessions. */
function mac(payload: string, env: Env): string | null {
  const password = env.STAFF_PASSWORD;
  const key = env.SESSION_SECRET || password;
  if (!password || !key) return null;
  return b64url(createHmac("sha256", key).update(payload).update("|").update(sha256(password)).digest());
}

export function signSession(nowMs: number = Date.now(), env: Env = process.env): string {
  const payload = `${nowMs + SESSION_TTL_SECONDS * 1000}.${b64url(randomBytes(16))}`;
  const signature = mac(payload, env);
  if (!signature) throw new Error("STAFF_PASSWORD is not configured");
  return `${payload}.${signature}`;
}

export function verifySession(token: string | undefined, nowMs: number = Date.now(), env: Env = process.env): boolean {
  if (!token || token.length > 256) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [exp, nonce, given] = parts;
  if (!/^\d{10,16}$/.test(exp) || nonce === "" || Number(exp) <= nowMs) return false;
  const expected = mac(`${exp}.${nonce}`, env);
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- viewer pass (R11d): per-ticket cookie "<ticketId>.<expiresAtMs>.<mac>", never grants staff powers ----------

export const VIEWER_COOKIE = "helpdesk_viewer";
export const VIEWER_TTL_SECONDS = 8 * 60 * 60;

/** Viewer-pass MAC key: SESSION_SECRET, falling back to STAFF_PASSWORD. The "viewer|" prefix domain-separates it from staff sessions. */
function viewerMac(ticketId: string, exp: string, env: Env): string | null {
  const key = env.SESSION_SECRET || env.STAFF_PASSWORD;
  if (!key) return null;
  return b64url(createHmac("sha256", key).update(`viewer|${ticketId}|${exp}`).digest());
}

export function signViewerPass(ticketId: string, nowMs: number = Date.now(), env: Env = process.env): string {
  const exp = String(nowMs + VIEWER_TTL_SECONDS * 1000);
  const signature = viewerMac(ticketId, exp, env);
  if (!signature) throw new Error("SESSION_SECRET or STAFF_PASSWORD is not configured");
  return `${ticketId}.${exp}.${signature}`;
}

/** True only for an unexpired, correctly signed pass issued for exactly this ticket id. */
export function verifyViewerPass(token: string | undefined, ticketId: string, nowMs: number = Date.now(), env: Env = process.env): boolean {
  if (!token || token.length > 256) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [id, exp, given] = parts;
  if (id.toLowerCase() !== ticketId.toLowerCase() || !/^\d{10,16}$/.test(exp) || Number(exp) <= nowMs) return false;
  const expected = viewerMac(id, exp, env);
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- in-memory rate limiting (per server instance; serverless instances reset) ----------

export interface RateCheck { readonly blocked: boolean; readonly retryAfterSeconds: number }
export interface RateLimiter {
  check(key: string, nowMs?: number): RateCheck;
  hit(key: string, nowMs?: number): void;
  reset(key: string): void;
  clear(): void;
}

const MAX_KEYS = 5000;

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();
  const live = (key: string, nowMs: number) => (hits.get(key) ?? []).filter((t) => t > nowMs - windowMs);
  return {
    check(key, nowMs = Date.now()) {
      const recent = live(key, nowMs);
      if (recent.length < limit) return { blocked: false, retryAfterSeconds: 0 };
      const frees = recent[recent.length - limit] + windowMs;
      return { blocked: true, retryAfterSeconds: Math.max(1, Math.ceil((frees - nowMs) / 1000)) };
    },
    hit(key, nowMs = Date.now()) {
      if (hits.size >= MAX_KEYS) {
        for (const k of hits.keys()) if (live(k, nowMs).length === 0) hits.delete(k);
        if (hits.size >= MAX_KEYS) hits.delete(hits.keys().next().value as string);
      }
      hits.set(key, [...live(key, nowMs), nowMs]);
    },
    reset(key) {
      hits.delete(key);
    },
    clear() {
      hits.clear();
    },
  };
}

// One set of limiters per process; kept on globalThis so dev hot reloads do not reset them.
const g = globalThis as unknown as { __helpdeskLimiters?: { login: RateLimiter; submit: RateLimiter } };
const limiters = (g.__helpdeskLimiters ??= {
  login: createRateLimiter(LOGIN_FAILURE_LIMIT, LOGIN_WINDOW_MS),
  submit: createRateLimiter(SUBMIT_LIMIT, SUBMIT_WINDOW_MS),
});
export const loginLimiter = limiters.login;
export const submitLimiter = limiters.submit;

// ---------- request helpers ----------

export function parseCookie(header: string | null | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/** Netlify sets x-nf-client-connection-ip itself; X-Forwarded-For is client-influenced off-platform, so it is a fallback only. */
export function clientIp(headers: Headers): string {
  const nf = headers.get("x-nf-client-connection-ip")?.trim();
  if (nf) return nf;
  const xff = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return xff || "unknown";
}
