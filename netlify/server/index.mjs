/**
 * Netlify Server — the live-data half of the helpdesk template.
 *
 * A long-lived Node.js process, defined in one file. It keeps one warm
 * Postgres pool, holds WebSocket connections open, and pushes a fresh ticket
 * snapshot to every connected dashboard whenever the data changes. None of
 * that is possible in a per-request Function, which is the point of this
 * illustration: state between requests and open connections need a server.
 *
 * Endpoints (scoped to /live-api/* so the Next.js adapter keeps the rest):
 *   GET /live-api/ws         WebSocket upgrade -> live ticket snapshots
 *   GET /live-api/snapshot   current snapshot as JSON (debugging)
 *   GET /live-api/health     instance info: uptime, polls, pushes, connections
 */
import { Pool } from "pg";
import {
  upgradeWebSocket,
  getWebSockets,
  onStart,
  onShutdown,
} from "@netlify/server";

const POLL_MS = 750;
const RECENT_LIMIT = 20;
const STARTED_AT = new Date().toISOString();

// One pool, created once when the instance loads and reused by every poll.
const connectionString = process.env.NETLIFY_DB_URL || process.env.DATABASE_URL;
const pool = connectionString
  ? new Pool({
      connectionString,
      max: 3,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 30_000,
    })
  : null;
if (pool) {
  // An idle-client error must never take down the instance.
  pool.on("error", (err) => console.error("[live] idle db client:", err.message));
}

const RECENT_QUERY = `
  select id, title, status, priority, category, needs_human,
         created_at, updated_at
    from tickets
   order by updated_at desc, id desc
   limit $1`;

const COUNTS_QUERY = `
  select status, count(*)::int as n from tickets group by status`;

let polls = 0;
let broadcasts = 0;
let lastDigest = "";
let pollTimer = null;
let latest = null;
let lastError = "";

async function readSnapshot() {
  if (!pool) throw new Error("NETLIFY_DB_URL / DATABASE_URL is not set");
  const [recent, counts] = await Promise.all([
    pool.query(RECENT_QUERY, [RECENT_LIMIT]),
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
  const message = JSON.stringify(payload);
  let sent = 0;
  for (const socket of getWebSockets()) {
    if (socket.readyState === 1) {
      socket.send(message);
      sent++;
    }
  }
  return sent;
}

/** Called by the interval, not by a request. Skips work when nobody is watching. */
async function poll() {
  const sockets = getWebSockets();
  if (sockets.length === 0) return;
  polls++;
  try {
    const snap = await readSnapshot();
    lastError = "";
    const digest = JSON.stringify([snap.counts, snap.tickets]);
    if (digest === lastDigest) return;
    lastDigest = digest;
    latest = snap;
    broadcasts++;
    snap.instance = {
      ...snap.instance,
      polls,
      broadcasts,
      connections: sockets.length,
    };
    broadcast(snap);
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
  // Prime the digest so the first connected client always gets a snapshot.
  try {
    const snap = await readSnapshot();
    latest = snap;
    lastDigest = JSON.stringify([snap.counts, snap.tickets]);
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.error("[live] initial read failed:", lastError);
  }
  pollTimer = setInterval(() => void poll(), POLL_MS);
});

onShutdown(async ({ drained }) => {
  if (pollTimer) clearInterval(pollTimer);
  for (const socket of getWebSockets()) {
    socket.close(1012, "Server restarting");
  }
  await drained;
  if (pool) await pool.end();
});

export default async (req) => {
  const { pathname } = new URL(req.url);

  if (req.headers.get("upgrade") === "websocket" && pathname === "/live-api/ws") {
    const { socket, response } = upgradeWebSocket(req, { idleTimeout: 90 });
    const greet = () => {
      if (latest && socket.readyState === 1) {
        socket.send(
          JSON.stringify({
            ...latest,
            type: "hello",
            instance: { ...latest.instance, connections: getWebSockets().length },
          }),
        );
      }
    };
    socket.addEventListener("open", greet);
    greet();
    socket.addEventListener("close", () => {
      lastDigest = "";
    });
    // Force a fresh broadcast on the next poll for the newcomer and everyone else.
    lastDigest = "";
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
    try {
      return Response.json(await readSnapshot());
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : String(err) },
        { status: 503 },
      );
    }
  }

  return new Response("Not found", { status: 404 });
};

// Scope the server to one prefix so it never claims a Next.js path.
export const config = {
  path: "/live-api/*",
};
