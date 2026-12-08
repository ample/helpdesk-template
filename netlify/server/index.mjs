/**
 * Netlify Server - one long-lived process for the whole helpdesk.
 *
 * Holds WebSocket connections from every open tab, watches the database for
 * any change, and pushes a snapshot to all connected clients. Pages subscribe
 * via src/app/live-sync.tsx and refetch their own data on a push, so a change
 * made in one window appears in every other window without a refresh.
 *
 * Routes (scoped to /live-api/* so the Next.js adapter keeps the rest):
 *   GET /live-api/ws        WebSocket upgrade -> live snapshots
 *   GET /live-api/snapshot  current snapshot (JSON)
 *   GET /live-api/health    instance info
 */
import { Pool } from "pg";
import {
  getWebSockets,
  onShutdown,
  onStart,
  upgradeWebSocket,
} from "@netlify/server";

const POLL_MS = 500;
const RECENT_LIMIT = 20;
const STARTED_AT = new Date().toISOString();

const connectionString = process.env.NETLIFY_DB_URL || process.env.DATABASE_URL;
const pool = connectionString
  ? new Pool({
      connectionString,
      max: 3,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 30_000,
    })
  : null;
if (pool) pool.on("error", (err) => console.error("[live] idle db client:", err.message));

let polls = 0;
let broadcasts = 0;
let lastDigest = "";
let pollTimer = null;
let latest = null;
let lastError = "";

// Full-row digest of every table the UI reads. Any field change - a ticket
// title or requester name, a reply, a rule edit - changes this string, not
// just the 20 tickets rendered on /live. That is what makes cross-window
// updates reliable rather than limited to the live board.
const DIGEST_QUERY = `
  SELECT md5(
    coalesce((SELECT string_agg(row_to_json(t)::text, '~' ORDER BY t.id::text) FROM tickets t), '') ||
    '|' || coalesce((SELECT string_agg(row_to_json(r)::text, '~' ORDER BY r.seq) FROM replies r), '') ||
    '|' || coalesce((SELECT string_agg(row_to_json(a)::text, '~' ORDER BY a.seq) FROM ticket_activity a), '') ||
    '|' || coalesce((SELECT string_agg(row_to_json(x)::text, '~' ORDER BY x.seq) FROM routing_rules x), '') ||
    '|' || coalesce((SELECT string_agg(row_to_json(x)::text, '~' ORDER BY x.seq) FROM faq_entries x), '') ||
    '|' || coalesce((SELECT string_agg(row_to_json(x)::text, '~' ORDER BY x.seq) FROM flag_rules x), '')
  ) AS digest`;

const SNAPSHOT_QUERY = `
  SELECT id, title, status, priority, category, needs_human,
         created_at, updated_at
    FROM tickets
   ORDER BY updated_at DESC, id DESC
   LIMIT $1`;

const COUNTS_QUERY = `SELECT status, count(*)::int AS n FROM tickets GROUP BY status`;

async function readDigest() {
  const { rows } = await pool.query(DIGEST_QUERY);
  return rows[0].digest;
}

async function readSnapshot() {
  if (!pool) throw new Error("NETLIFY_DB_URL / DATABASE_URL is not set");
  const [recent, counts] = await Promise.all([
    pool.query(SNAPSHOT_QUERY, [RECENT_LIMIT]),
    pool.query(COUNTS_QUERY),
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
    instance: {
      startedAt: STARTED_AT,
      polls,
      broadcasts,
      connections: getWebSockets().length,
    },
    counts: { ...byStatus, total },
    tickets: recent.rows.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      priority: r.priority,
      category: r.category,
      needsHuman: r.needs_human,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  };
}

function broadcast(payload) {
  const message = typeof payload === "string" ? payload : JSON.stringify(payload);
  let sent = 0;
  for (const socket of getWebSockets()) {
    if (socket.readyState === 1) {
      socket.send(message);
      sent++;
    }
  }
  return sent;
}

async function poll() {
  const sockets = getWebSockets();
  // Nothing to do when nobody is watching; the instance may scale to zero.
  if (sockets.length === 0) return;
  polls++;
  try {
    const [digest, snap] = await Promise.all([readDigest(), readSnapshot()]);
    lastError = "";
    latest = snap;
    if (digest !== lastDigest) {
      lastDigest = digest;
      broadcasts++;
      snap.instance = { ...snap.instance, polls, broadcasts, connections: sockets.length };
      broadcast(snap);
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.error("[live] poll failed:", lastError);
    broadcast({
      type: "error",
      at: new Date().toISOString(),
      message: "Ticket data is temporarily unavailable.",
    });
  }
}

onStart(async () => {
  try {
    const [digest, snap] = await Promise.all([readDigest(), readSnapshot()]);
    lastDigest = digest;
    latest = snap;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.error("[live] initial read failed:", lastError);
  }
  pollTimer = setInterval(() => void poll(), POLL_MS);
});

onShutdown(async ({ drained }) => {
  if (pollTimer) clearInterval(pollTimer);
  for (const socket of getWebSockets()) socket.close(1012, "Server restarting");
  await drained;
  if (pool) await pool.end();
});

export default async (req) => {
  const { pathname } = new URL(req.url);

  if (req.headers.get("upgrade") === "websocket" && pathname === "/live-api/ws") {
    const { socket, response } = upgradeWebSocket(req, { idleTimeout: 90 });
    // Force a fresh broadcast so the newcomer (and everyone else) gets data.
    lastDigest = "";
    socket.addEventListener("close", () => { lastDigest = ""; });
    const greet = () => {
      if (latest && socket.readyState === 1) {
        socket.send(JSON.stringify({
          ...latest,
          type: "hello",
          instance: { ...latest.instance, connections: getWebSockets().length },
        }));
      }
    };
    socket.addEventListener("open", greet);
    greet();
    return response;
  }

  if (pathname === "/live-api/health") {
    return Response.json({
      ok: true,
      transport: "netlify-server",
      startedAt: STARTED_AT,
      uptimeSeconds: Math.round((Date.now() - Date.parse(STARTED_AT)) / 1000),
      polls,
      broadcasts,
      connections: getWebSockets().length,
      lastError: lastError || null,
    });
  }

  if (pathname === "/live-api/snapshot") {
    try { return Response.json(await readSnapshot()); }
    catch (err) {
      return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 503 });
    }
  }

  return new Response("Not found", { status: 404 });
};

// Keep the server's routing away from every Next.js path.
export const config = {
  path: "/live-api/*",
};
