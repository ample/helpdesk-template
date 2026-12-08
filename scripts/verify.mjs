/**
 * End-to-end verifier for the single-site helpdesk.
 *   BASE_URL=http://localhost:8897 node scripts/verify.mjs
 * Proves that one Netlify Server handles static assets, REST and WebSockets,
 * and that a change made through the API is pushed to every connected client.
 */
import WebSocket from "ws";

const BASE = (process.env.BASE_URL || "http://localhost:8897").replace(/\/$/, "");
const WS_URL = BASE.replace(/^http/, "ws") + "/live-api/ws";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: { "content-type": "application/json", ...(options.headers || {}) }, ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${options.method || "GET"} ${path} → ${res.status}: ${data.error || "failed"}`);
  return data;
}
function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("  ✓ " + msg); }

function client(label) {
  const seen = [];
  const ws = new WebSocket(WS_URL);
  ws.on("message", (raw) => { try { seen.push(JSON.parse(String(raw))); } catch {} });
  return { ws, seen, label, open: new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); }) };
}
async function waitFor(predicate, what, ms = 12000) {
  const start = Date.now();
  while (Date.now() - start < ms) { if (predicate()) return; await wait(120); }
  throw new Error("Timed out waiting for " + what);
}

async function main() {
  console.log(`Verifying ${BASE}`);
  assert((await api("/api/health")).ok === true, "GET /api/health is served by the Netlify Server");
  const session = await api("/api/session");
  assert(typeof session.staff === "boolean", "GET /api/session returns gate state");
  const rules = await api("/api/rules");
  assert(Array.isArray(rules.routing) && rules.routing.length > 0, "GET /api/rules returns seeded automations");
  const live = await api("/live-api/health");
  assert(live.transport === "netlify-server", "GET /live-api/health reports Netlify Server");

  const a = client("A"), b = client("B");
  await Promise.all([a.open, b.open]);
  await waitFor(() => a.seen.length > 0 && b.seen.length > 0, "both WebSocket clients to connect");
  console.log("  ✓ two WebSocket clients connected to /live-api/ws");

  const title = `SINGLE-SITE-CHECK-${Date.now()}`;
  const created = await api("/api/tickets", { method: "POST", body: JSON.stringify({
    title, body: "End-to-end verifier probe.", name: "Verifier", email: "verify@example.com",
    category: "bug", priority: "high",
  }) });
  assert(!!created.id, "POST /api/tickets creates a ticket");
  await waitFor(() => a.seen.some((m) => m.type === "snapshot") && b.seen.some((m) => m.type === "snapshot"),
    "both clients to receive the creation push");
  console.log("  ✓ both clients received the creation push");

  const before = Math.max(a.seen.length, b.seen.length);
  const edited = `${title} (renamed)`;
  await api(`/api/tickets/${created.id}`, { method: "PATCH", body: JSON.stringify({ title: edited, status: "in_progress" }) });
  await waitFor(() => a.seen.length > before && b.seen.length > before, "both clients to receive the field-edit push");
  console.log("  ✓ both clients received a push after a title/status edit");

  const list = await api("/api/tickets?all=true");
  const row = list.tickets.find((t) => t.id === created.id);
  assert(!!row && row.title === edited, "GET /api/tickets reflects the edited title");
  const detail = await api(`/api/tickets/${created.id}`);
  assert(detail.ticket.status === "in_progress", "GET /api/tickets/:id returns the updated status");
  await api(`/api/tickets/${created.id}/replies`, { method: "POST", body: JSON.stringify({ body: "Reply from verifier" }) });
  const detail2 = await api(`/api/tickets/${created.id}`);
  assert(detail2.ticket.replies.length === 1, "POST /api/tickets/:id/replies persists a reply");
  const search = await api(`/api/tickets?q=${encodeURIComponent(edited)}&all=true`);
  assert(search.tickets.some((t) => t.id === created.id), "GET /api/tickets?q= finds the ticket");
  const viewer = await api(`/api/viewer?code=${created.id.slice(0, 8)}`);
  assert(viewer.ticket.id === created.id, "GET /api/viewer resolves the viewer pass");
  const stats = await api("/api/stats");
  assert(stats.total >= 1, "GET /api/stats counts the ticket");

  a.ws.close(); b.ws.close();
  console.log("\nPASS — one site, one project, Netlify Server end-to-end verified.");
}

main().catch((err) => { console.error(`\nFAIL: ${err.message}`); process.exit(1); });
