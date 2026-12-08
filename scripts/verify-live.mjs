#!/usr/bin/env node
/**
 * End-to-end verification for the Netlify Server live view.
 *
 * Requires `netlify dev` running (app + Netlify Server) and the local Postgres
 * migrated/seeded. Exits 0 only when two independent WebSocket clients both
 * receive a pushed snapshot containing a ticket created through the app's real
 * POST /api/tickets route. Deletes its test ticket on the way out.
 *
 *   LIVE_BASE_URL=http://localhost:8888 LIVE_API_BASE_URL=http://localhost:8888 \
 *     DATABASE_URL=<your-local-postgres-url> node scripts/verify-live.mjs
 *
 * When `netlify dev` is used with a full-stack framework, the CLI sends every
 * local request to the server (path/excludedPath aren't applied locally). Set
 * LIVE_API_BASE_URL to the framework dev server (3121) in that case; both
 * processes must point at the same database.
 */
import { readFileSync } from "node:fs";
import pg from "pg";

const BASE = process.env.LIVE_BASE_URL || "http://localhost:8888";
const API_BASE = process.env.LIVE_API_BASE_URL || BASE;
const TIMEOUT_MS = 20000;

function env(name) {
  if (process.env[name]) return process.env[name];
  try {
    const text = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
    for (const line of text.split("\n")) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
      if (match && match[1] === name) return match[2];
    }
  } catch {
    // .env.local is optional; DATABASE_URL may come from the environment.
  }
  return "";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(predicate, label, ms = TIMEOUT_MS) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

let createdId = "";
let pool = null;
const clients = [];

async function cleanup() {
  if (createdId && env("DATABASE_URL")) {
    try {
      pool = new pg.Pool({ connectionString: env("DATABASE_URL") });
      // Child tables use ON DELETE CASCADE in db/schema.sql.
      await pool.query("delete from tickets where id = $1", [createdId]);
      console.log("✓ removed verification ticket", createdId);
    } catch (err) {
      console.log("! could not remove verification ticket:", createdId, err.message);
    } finally {
      await pool?.end();
    }
  }
  for (const client of clients) client.ws.close();
}

async function main() {
  // 1. The health endpoint proves a long-lived Netlify Server instance is serving us.
  const healthResponse = await fetch(`${BASE}/live-api/health`);
  const health = await healthResponse.json().catch(() => ({}));
  assert(
    healthResponse.ok && health.ok && health.transport === "netlify-server",
    `/live-api/health did not report a Netlify Server (${healthResponse.status}): ${JSON.stringify(health)}`,
  );
  console.log("✓ /live-api/health → Netlify Server instance", {
    startedAt: health.startedAt,
    uptimeSeconds: health.uptimeSeconds,
  });

  // 2. Two independent WebSocket clients.
  const wsUrl = `${BASE.replace(/^http/, "ws")}/live-api/ws`;
  for (const index of [0, 1]) {
    const ws = new WebSocket(wsUrl);
    const state = { index, open: false, seen: [] };
    ws.addEventListener("open", () => {
      state.open = true;
    });
    ws.addEventListener("message", (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message && Array.isArray(message.tickets)) state.seen.push(message);
      } catch {
        // ignore
      }
    });
    ws.addEventListener("error", () => console.log(`! client ${index} websocket error`));
    clients.push({ ws, state });
  }
  await waitFor(
    () => clients.every((c) => c.state.open && c.state.seen.length > 0),
    "both WebSocket clients to connect and receive an initial snapshot",
  );
  console.log("✓ two WebSocket clients connected and received an initial snapshot");

  // 3. Create a real ticket through the app's existing Next.js API route.
  const title = `LIVE-VERIFY-${Date.now()}`;
  const response = await fetch(`${API_BASE}/api/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title,
      body: "Created by scripts/verify-live.mjs",
      requesterName: "Live check",
      requesterEmail: "live@example.com",
      source: "api",
    }),
  });
  const payload = await response.json().catch(() => ({}));
  assert(
    response.status === 201 && payload.ticket?.id,
    `POST /api/tickets failed (${response.status}): ${JSON.stringify(payload)}`,
  );
  createdId = payload.ticket.id;
  console.log("✓ created ticket via POST /api/tickets:", createdId);

  // 4. No client makes another request: the server must push the change to both.
  const hasTicket = (client) =>
    client.state.seen.some((message) => message.tickets.some((t) => t.id === createdId));
  await waitFor(
    () => clients.every(hasTicket),
    "both clients to receive a pushed snapshot containing the new ticket",
  );
  const pushed = clients.map((c) => c.state.seen.length);
  console.log("✓ both clients received the pushed data update", { framesSeen: pushed });

  console.log("\nPASS — Netlify Server real-time data updates verified end-to-end.");
}

try {
  await main();
} catch (err) {
  console.error("\nFAIL:", err.message);
  process.exitCode = 1;
} finally {
  await cleanup();
}
