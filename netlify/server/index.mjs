/**
 * The whole helpdesk lives in ONE Netlify Server process and ONE Netlify site.
 *
 * There is no framework adapter here. Static assets are served from public/,
 * and this file owns every /api/* and /live-api/* route plus the WebSocket.
 * On startup it applies db/schema.sql (idempotent) to the site's Netlify
 * Database, so a one-click Deploy to Netlify needs no setup step.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Pool } from "pg";
import {
  getWebSockets,
  onShutdown,
  onStart,
  upgradeWebSocket,
} from "@netlify/server";
import SCHEMA_SQL from "./schema.mjs";

const STARTED_AT = new Date().toISOString();
const POLL_MS = 2000;
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const STAFF_PASSWORD = process.env.STAFF_PASSWORD || "";
const GATE_ON = !!(SESSION_SECRET && STAFF_PASSWORD);
const connectionString = process.env.NETLIFY_DB_URL || process.env.DATABASE_URL;

const pool = connectionString
  ? new Pool({ connectionString, max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000 })
  : null;
if (pool) pool.on("error", (err) => console.error("[helpdesk] idle db client:", err.message));

let digest = "";
let pollTimer = null;
let broadcasts = 0;

/* ---------------------------------------------------------------- helpers */

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
  });
}

function sessionToken() {
  return createHmac("sha256", SESSION_SECRET).update("staff").digest("hex");
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isStaff(req) {
  if (!GATE_ON) return true;
  const got = cookies(req).hd_session || "";
  const want = sessionToken();
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

function secureFlag(req) {
  return new URL(req.url).protocol === "https:" ? "; Secure" : "";
}

function needStaff(req) {
  return isStaff(req) ? null : json({ error: "Staff sign-in required." }, 401);
}

async function readBody(req) {
  try { return await req.json(); } catch { return {}; }
}

const STATUSES = ["new", "in_progress", "answered", "closed"];
const PRIORITIES = ["low", "normal", "high"];
const CATEGORIES = ["billing", "bug", "how-to", "account", "refund", "other"];

function ticket(row) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    requesterName: row.requester_name,
    requesterEmail: row.requester_email,
    source: row.source,
    status: row.status,
    category: row.category,
    priority: row.priority,
    tags: row.tags || [],
    needsHuman: row.needs_human,
    autoHandled: row.auto_handled,
    firstRespondedAt: row.first_responded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    replies: row.replies || [],
  };
}

function reply(row) {
  return { id: row.id, author: row.author, body: row.body, createdAt: row.created_at };
}

/* ------------------------------------------------------------------ data */

async function initSchema() {
  if (!pool) throw new Error("NETLIFY_DB_URL / DATABASE_URL is not set");
  await pool.query(SCHEMA_SQL);
  // A few example automations so a fresh deploy isn't an empty shell.
  await pool.query(`
    INSERT INTO routing_rules (name, match_type, pattern, category, priority, position)
    SELECT 'Billing keywords', 'keyword', 'billing,invoice,payment', 'billing', 'normal', 1
     WHERE NOT EXISTS (SELECT 1 FROM routing_rules WHERE name = 'Billing keywords');
    INSERT INTO faq_entries (question, answer, keywords, min_matches)
    SELECT 'How do I reset my password?', 'Use the Forgot password link on the sign-in page.', 'password,reset,login', 2
     WHERE NOT EXISTS (SELECT 1 FROM faq_entries WHERE question = 'How do I reset my password?');
    INSERT INTO flag_rules (name, kind, terms, sla_hours)
    SELECT 'Urgent wording', 'keyword', 'urgent,asap,immediately', 4
     WHERE NOT EXISTS (SELECT 1 FROM flag_rules WHERE name = 'Urgent wording');
  `);
}

async function snapshot() {
  const [counts, recent] = await Promise.all([
    pool.query("SELECT status, count(*)::int AS n FROM tickets GROUP BY status"),
    pool.query(
      `SELECT id, title, status, priority, category, needs_human, created_at, updated_at
         FROM tickets ORDER BY updated_at DESC, id DESC LIMIT 20`,
    ),
  ]);
  const byStatus = { new: 0, in_progress: 0, answered: 0, closed: 0 };
  let total = 0;
  for (const row of counts.rows) {
    if (row.status in byStatus) byStatus[row.status] = row.n;
    total += row.n;
  }
  return {
    type: "snapshot",
    at: new Date().toISOString(),
    instance: { startedAt: STARTED_AT, broadcasts, connections: getWebSockets().length },
    counts: { ...byStatus, total },
    tickets: recent.rows.map((r) => ({
      id: r.id, title: r.title, status: r.status, priority: r.priority,
      category: r.category, needsHuman: r.needs_human,
      createdAt: r.created_at, updatedAt: r.updated_at,
    })),
  };
}

function broadcast(message) {
  const payload = typeof message === "string" ? message : JSON.stringify(message);
  for (const socket of getWebSockets()) {
    if (socket.readyState === 1) socket.send(payload);
  }
}

async function publish() {
  try {
    broadcasts++;
    broadcast(await snapshot());
  } catch (err) {
    console.error("[helpdesk] publish failed:", err.message);
  }
}

// Safety net: detect changes made outside this process (e.g. a direct DB edit),
// so two windows stay in sync even then. Writes through /api/* publish instantly.
async function poll() {
  if (!pool || getWebSockets().length === 0) return;
  try {
    const { rows } = await pool.query(`
      SELECT md5(
        coalesce((SELECT string_agg(row_to_json(t)::text, '~' ORDER BY t.id::text) FROM tickets t), '') || '|' ||
        coalesce((SELECT string_agg(row_to_json(r)::text, '~' ORDER BY r.seq) FROM replies r), '') || '|' ||
        coalesce((SELECT string_agg(row_to_json(a)::text, '~' ORDER BY a.seq) FROM ticket_activity a), '') || '|' ||
        coalesce((SELECT string_agg(row_to_json(x)::text, '~' ORDER BY x.seq) FROM routing_rules x), '') || '|' ||
        coalesce((SELECT string_agg(row_to_json(x)::text, '~' ORDER BY x.seq) FROM faq_entries x), '') || '|' ||
        coalesce((SELECT string_agg(row_to_json(x)::text, '~' ORDER BY x.seq) FROM flag_rules x), '')
      ) AS digest`);
    const next = rows[0].digest;
    if (digest && next !== digest) await publish();
    digest = next;
  } catch (err) {
    console.error("[helpdesk] poll failed:", err.message);
  }
}

const TICKET_SELECT = `
  SELECT t.*, coalesce((
    SELECT json_agg(json_build_object('id', r.id, 'author', r.author, 'body', r.body,
                                       'createdAt', r.created_at)
                     ORDER BY r.seq)
      FROM replies r WHERE r.ticket_id = t.id), '[]'::json) AS replies
    FROM tickets t`;

async function listTickets(search, page, pageSize, all) {
  const where = [];
  const params = [];
  const add = (clause, value) => { params.push(value); where.push(clause.replace("?", `$${params.length}`)); };
  if (search.status === "closed") add("t.status = ?", "closed");
  else if (search.status === "new") add("t.status = ?", "new");
  else if (search.status === "in_progress") add("t.status = ?", "in_progress");
  else if (search.status === "answered") add("t.status = ?", "answered");
  else add("t.status <> ?", "closed");
  if (search.category !== "all") add("t.category = ?", search.category);
  if (search.needsHuman) add("t.needs_human = ?", true);
  if (search.autoHandled) add("t.auto_handled = ?", true);
  if (search.q) {
    const v = `%${search.q}%`;
    const a = params.push(v), b = params.push(v), c = params.push(v);
    where.push(`(t.title ILIKE $${a} OR t.body ILIKE $${b} OR t.requester_name ILIKE $${c})`);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const offset = (page - 1) * pageSize;
  const limit = all ? 200 : pageSize;
  const [{ rows }, countResult] = await Promise.all([
    pool.query(`${TICKET_SELECT} ${clause} ORDER BY t.updated_at DESC, t.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]),
    pool.query(`SELECT count(*)::int AS n FROM tickets t ${clause}`, params),
  ]);
  return { tickets: rows.map(ticket), total: countResult.rows[0].n, page, pageSize };
}

async function stats() {
  const { rows } = await pool.query(`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE status <> 'closed')::int AS open,
           count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
           count(*) FILTER (WHERE needs_human)::int AS needs_human,
           count(*) FILTER (WHERE auto_handled)::int AS auto_handled
      FROM tickets`);
  const { rows: byCategory } = await pool.query(
    "SELECT category, count(*)::int AS n FROM tickets GROUP BY category ORDER BY n DESC");
  return { ...rows[0], byCategory };
}

/* ---------------------------------------------------------------- routes */

export default async (req) => {
  const url = new URL(req.url);
  const { pathname } = url;
  const method = req.method;

  if (req.headers.get("upgrade") === "websocket" && pathname === "/live-api/ws") {
    const { socket, response } = upgradeWebSocket(req, { idleTimeout: 90 });
    socket.addEventListener("open", () => { void publish(); });
    return response;
  }

  if (pathname === "/live-api/health") {
    return json({ ok: true, transport: "netlify-server", startedAt: STARTED_AT,
      uptimeSeconds: Math.round((Date.now() - Date.parse(STARTED_AT)) / 1000),
      broadcasts, connections: getWebSockets().length });
  }
  if (pathname === "/live-api/snapshot") return json(await snapshot());
  if (pathname === "/api/health") return json({ ok: true });

  if (pathname === "/api/session") {
    return json({ gateOn: GATE_ON, staff: isStaff(req), verified: isStaff(req) });
  }

  if (pathname === "/api/auth/login" && method === "POST") {
    const { password } = await readBody(req);
    if (GATE_ON && password !== STAFF_PASSWORD) return json({ error: "Incorrect password." }, 401);
    return json({ ok: true, staff: true }, 200, {
      "set-cookie": `hd_session=${sessionToken()}; Path=/; HttpOnly; SameSite=Lax${secureFlag(req)}`,
    });
  }
  if (pathname === "/api/auth/logout" && method === "POST") {
    return json({ ok: true }, 200, { "set-cookie": `hd_session=; Path=/; HttpOnly; Max-Age=0${secureFlag(req)}` });
  }

  if (pathname === "/api/tickets" && method === "GET") {
    const denied = needStaff(req);
    if (denied) return denied;
    const p = url.searchParams;
    return json(await listTickets({
      status: p.get("status") || "open",
      category: p.get("category") || "all",
      needsHuman: p.get("needsHuman") === "all" || p.get("needsHuman") === "true",
      autoHandled: p.get("autoHandled") === "all" || p.get("autoHandled") === "true",
      q: (p.get("q") || "").trim(),
    }, Math.max(1, Number(p.get("page")) || 1), Math.min(100, Math.max(1, Number(p.get("pageSize")) || 25)),
       p.get("all") === "true"));
  }

  if (pathname === "/api/tickets" && method === "POST") {
    const b = await readBody(req);
    const title = String(b.title || "").trim();
    const body = String(b.body || "").trim();
    const name = String(b.name || "").trim();
    const email = String(b.email || "").trim();
    const category = CATEGORIES.includes(b.category) ? b.category : "other";
    const priority = PRIORITIES.includes(b.priority) ? b.priority : "normal";
    if (!title || title.length > 200 || !body || !name || !email.includes("@")) {
      return json({ error: "title, body, name and a valid email are required (title ≤ 200 chars)." }, 400);
    }
    const { rows } = await pool.query(
      `INSERT INTO tickets (title, body, requester_name, requester_email, source, category, priority)
       VALUES ($1,$2,$3,$4,'web',$5,$6) RETURNING id`,
      [title, body, name, email, category, priority]);
    void publish();
    return json({ id: rows[0].id }, 201);
  }

  const detail = pathname.match(/^\/api\/tickets\/([0-9a-f-]{36})$/i);
  if (detail) {
    const id = detail[1];
    if (method === "GET") {
      // A viewer pass is the first 8 characters of the ticket id.
      const pass = url.searchParams.get("pass");
      const viewer = pass && pass === id.slice(0, 8);
      if (!viewer) { const denied = needStaff(req); if (denied) return denied; }
      const { rows } = await pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [id]);
      if (!rows.length) return json({ error: "Not found." }, 404);
      const { rows: activity } = await pool.query(
        "SELECT id, kind, message, created_at FROM ticket_activity WHERE ticket_id = $1 ORDER BY seq", [id]);
      return json({ ticket: ticket(rows[0]), activity: activity.map((a) => ({
        id: a.id, action: a.kind, detail: a.message, createdAt: a.created_at })) });
    }
    if (method === "PATCH") {
      const denied = needStaff(req); if (denied) return denied;
      const b = await readBody(req);
      const fields = []; const params = [];
      const push = (col, value) => { params.push(value); fields.push(`${col} = $${params.length}`); };
      if (typeof b.title === "string" && b.title.trim()) push("title", b.title.trim());
      if (typeof b.body === "string") push("body", b.body);
      if (CATEGORIES.includes(b.category)) push("category", b.category);
      if (PRIORITIES.includes(b.priority)) push("priority", b.priority);
      if (STATUSES.includes(b.status)) push("status", b.status);
      if (typeof b.needsHuman === "boolean") push("needs_human", b.needsHuman);
      if (fields.length === 0) return json({ error: "No valid fields to update." }, 400);
      params.push(id);
      await pool.query(
        `UPDATE tickets SET ${fields.join(", ")}, updated_at = now() WHERE id = $${params.length}`, params);
      const fresh = await pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [id]);
      void publish();
      return json({ ticket: ticket(fresh.rows[0]) });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  const repliesPath = pathname.match(/^\/api\/tickets\/([0-9a-f-]{36})\/replies$/i);
  if (repliesPath && method === "POST") {
    const denied = needStaff(req); if (denied) return denied;
    const b = await readBody(req);
    const body = String(b.body || "").trim();
    if (!body) return json({ error: "Reply body is required." }, 400);
    const id = repliesPath[1];
    const { rows } = await pool.query(
      `INSERT INTO replies (ticket_id, author, body) VALUES ($1, 'staff', $2) RETURNING *`, [id, body]);
    await pool.query(
      `INSERT INTO ticket_activity (ticket_id, kind, message) VALUES ($1, 'staff', $2)`,
      [id, `Staff ${b.followUp ? "flagged a follow-up" : "replied"}`]);
    await pool.query("UPDATE tickets SET updated_at = now() WHERE id = $1", [id]);
    void publish();
    return json({ reply: reply(rows[0]) }, 201);
  }

  if (pathname === "/api/viewer" && method === "GET") {
    const code = (url.searchParams.get("code") || "").trim();
    if (code.length < 8) return json({ error: "Enter at least 8 characters." }, 400);
    const { rows } = await pool.query(`${TICKET_SELECT} WHERE t.id::text ILIKE $1 LIMIT 1`, [`${code}%`]);
    if (!rows.length) return json({ error: "No ticket found for that code." }, 404);
    return json({ ticket: ticket(rows[0]) });
  }

  if (pathname === "/api/stats" && method === "GET") {
    const denied = needStaff(req); if (denied) return denied;
    return json(await stats());
  }

  if (pathname === "/api/rules" && method === "GET") {
    const denied = needStaff(req); if (denied) return denied;
    const [routing, faq, flags] = await Promise.all([
      pool.query("SELECT * FROM routing_rules ORDER BY position"),
      pool.query("SELECT * FROM faq_entries ORDER BY seq"),
      pool.query("SELECT * FROM flag_rules ORDER BY seq"),
    ]);
    return json({ routing: routing.rows, faq: faq.rows, flags: flags.rows });
  }

  return json({ error: "Not found." }, 404);
};

// Catch-all: static files in public/ are served first by Netlify; everything
// else (including all API routes and the WebSocket) reaches this process.
export const config = { path: "/*" };

onStart(async () => {
  await initSchema();
  try { digest = (await pool.query("SELECT md5(coalesce((SELECT string_agg(row_to_json(t)::text, '~' ORDER BY t.id::text) FROM tickets t), '')) AS digest")).rows[0].digest; } catch {}
  pollTimer = setInterval(() => void poll(), POLL_MS);
});

onShutdown(async ({ drained }) => {
  if (pollTimer) clearInterval(pollTimer);
  for (const socket of getWebSockets()) socket.close(1012, "Server restarting");
  await drained;
  if (pool) await pool.end();
});
