/* Helpdesk SPA — no framework. One server owns the API and the live socket.
   Hash routes: #/ (public submission / staff queue), #/signin (staff gate),
   #/tickets/<id> (ticket page), #/view/<code> (public read-only). */
const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = (iso) => { const d = Date.parse(iso); if (!Number.isFinite(d)) return ""; const m = Math.round((Date.now() - d) / 60000); return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

const state = { session: null, tickets: [], stats: null, rules: null, selected: null, detail: null,
  ws: null, wsRetry: null, refreshes: 0, viewerOnly: false, editing: false };

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* ------------------------------------------------------------------ routing */

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "signin" && !parts[1]) return { kind: "signin" };
  if (parts[0] === "view" && parts[1]) return { kind: "view", code: decodeURIComponent(parts[1]) };
  if (parts[0] === "tickets" && parts[1]) return { kind: "ticket", id: decodeURIComponent(parts[1]) };
  return { kind: "queue" };
}

function show(node, visible) { node.hidden = !visible; node.style.display = ""; }

function goQueue() {
  if (location.hash && location.hash !== "#/") location.hash = "#/";
  else void renderRoute();
}

async function renderRoute() {
  const route = parseRoute();
  const gated = !!(state.session?.gateOn && !state.session?.staff);
  const viewer = route.kind === "view";
  // Public visitors get a submission form on #/. Everything else stays behind
  // the staff gate, except the intentionally public read-only viewer links.
  const showLogin = gated && (route.kind === "signin" || route.kind === "ticket");
  const showSubmit = gated && route.kind === "queue";

  if (route.kind === "signin" && !gated) { location.hash = "#/"; return; }

  $("#login-panel").hidden = !showLogin;
  $("#submit-view").hidden = !showSubmit;
  $("#signin-toggle").hidden = !gated || showLogin;
  $("#signout").hidden = !state.session?.gateOn || !state.session?.staff;

  const onQueue = route.kind === "queue" && !gated;
  const onDetail = (route.kind === "ticket" || viewer) && !showLogin;
  show($("#queue-view"), onQueue);
  show($("#ticket-view"), onDetail);

  if (!onDetail) {
    state.detail = null; state.selected = null; state.viewerOnly = false; state.editing = false;
    $("#detail-failure").hidden = true;
    return;
  }
  if (viewer) await openViewer(route.code);
  else await openDetail(route.id);
}

/* ---------------------------------------------------------------- rendering */

function renderMetrics() {
  const s = state.stats || {};
  const items = [
    ["Total tickets", s.total ?? 0], ["Open", s.open ?? 0], ["In progress", s.in_progress ?? 0],
    ["Needs a human", s.needs_human ?? 0], ["Auto-handled", s.auto_handled ?? 0],
  ];
  const box = $("#metrics");
  box.replaceChildren(...items.map(([k, n]) => {
    const c = el("div", "metric");
    c.append(el("div", "n", String(n)), el("div", "k", k));
    return c;
  }));
}

function renderTickets() {
  const list = $("#ticket-list");
  $("#ticket-count").textContent = `${state.tickets.length} ticket${state.tickets.length === 1 ? "" : "s"}`;
  if (!state.tickets.length) { list.replaceChildren(el("div", "empty", "No tickets match these filters.")); return; }
  list.replaceChildren(...state.tickets.map((t) => {
    const b = el("button", `ticket${state.selected === t.id ? " selected" : ""}`);
    const top = el("div", "ticket-top");
    top.append(el("span", "ticket-title", t.title));
    top.append(el("span", "muted small", when(t.createdAt)));
    const meta = el("div", "ticket-meta");
    const tags = [
      el("span", "tag", t.status.replace("_", " ")),
      el("span", `tag ${t.priority === "urgent" ? "urgent" : t.priority === "high" ? "high" : ""}`, t.priority),
    ];
    if (t.needsHuman) tags.push(el("span", "tag needs", "needs human"));
    if (t.autoHandled) tags.push(el("span", "tag auto", "auto-handled"));
    meta.append(...tags, document.createTextNode(` ${t.requesterName} · ${esc(t.category)}`));
    b.append(top, meta);
    b.addEventListener("click", () => {
      const hash = `#/tickets/${t.id}`;
      if (location.hash === hash) void renderRoute();
      else location.hash = hash;
    });
    return b;
  }));
}

function renderRules() {
  const r = state.rules;
  const box = $("#rules");
  if (!r) { box.replaceChildren(el("p", "muted", "Unavailable.")); return; }
  const rows = [
    ...r.routing.map((x) => ["Routing", x.name, `${x.match_type}: ${x.pattern} → ${x.category}`]),
    ...r.faq.map((x) => ["FAQ", x.question, x.keywords]),
    ...r.flags.map((x) => ["Flag", x.name, `${x.kind}: ${x.terms}`]),
  ];
  box.replaceChildren(...rows.map(([kind, name, detail]) => {
    const d = el("div", "rule");
    d.append(el("strong", "", `${kind} · ${name}`), el("div", "muted", detail));
    return d;
  }));
}

function renderEditState() {
  const editing = state.editing && !state.viewerOnly;
  $("#detail-fields").hidden = editing;
  $("#edit-form").hidden = !editing;
  $("#detail-edit-toggle").textContent = editing ? "Cancel" : "Edit";
}

function renderDetail() {
  const d = state.detail;
  if (!d) return;
  const t = d.ticket;
  const readOnly = state.viewerOnly;
  $("#detail-card").hidden = false;
  $("#detail-failure").hidden = true;
  $("#detail-error").hidden = true;
  $("#detail-title").textContent = t.title;
  $("#detail-mode").textContent = readOnly ? "Read-only viewer pass" : "";

  const tag = (text, cls) => el("span", `tag ${cls || ""}`.trim(), text);
  $("#detail-badges").replaceChildren(
    tag(t.status.replace(/_/g, " ")),
    tag(t.priority, t.priority === "urgent" ? "urgent" : t.priority === "high" ? "high" : ""),
    ...(t.needsHuman ? [tag("needs human", "needs")] : []),
    ...(t.autoHandled ? [tag("auto-handled", "auto")] : []),
  );

  const field = (label, value) => {
    const box = el("div", "detail-field");
    box.append(document.createTextNode(label), el("strong", "", value));
    return box;
  };
  $("#detail-fields").replaceChildren(
    field("Status", t.status.replace(/_/g, " ")),
    field("Priority", t.priority),
    field("Category", t.category),
    field("From", `${t.requesterName} <${t.requesterEmail}>`),
    field("Received", when(t.createdAt) || "—"),
    field("Ticket ID", t.id),
  );

  $("#detail-message").textContent = t.body || "";

  const rs = t.replies || [];
  $("#detail-replies-count").textContent = `${rs.length} repl${rs.length === 1 ? "y" : "ies"}`;
  $("#detail-replies").replaceChildren(...(rs.length ? rs.map((r) => {
    const box = el("div", "reply");
    box.append(el("div", "who", `${r.author}${r.isFollowUp ? " · follow-up" : ""} · ${when(r.createdAt)}`), el("div", "", r.body));
    return box;
  }) : [el("p", "muted small", "No replies yet.")]));

  const acts = d.activity || [];
  $("#detail-activity").replaceChildren(...(acts.length
    ? acts.map((a) => el("div", "", `${a.action} — ${a.detail} · ${when(a.createdAt)}`))
    : [el("div", "", "No activity yet.")]));

  const form = $("#edit-form");
  form.elements.title.value = t.title;
  form.elements.status.value = t.status;
  form.elements.priority.value = t.priority;
  form.elements.body.value = t.body || "";
  renderEditState();
  $("#detail-edit-toggle").hidden = readOnly;
  $("#reply-form").hidden = readOnly;
  $("#detail-share-input").value = `${location.origin}${location.pathname}#/view/${t.id.slice(0, 8)}`;
  $("#detail-copy").textContent = "Copy";

}

/* ------------------------------------------------------------------ actions */

async function loadSession() {
  try { state.session = await api("/api/session"); } catch { state.session = { gateOn: false, staff: true }; }
}

async function loadData() {
  const p = new URLSearchParams({
    status: $("#f-status").value, category: $("#f-category").value, q: $("#f-q").value,
    pageSize: "50", all: "true",
  });
  const [tickets, stats, rules] = await Promise.allSettled([
    api(`/api/tickets?${p}`), api("/api/stats"), api("/api/rules"),
  ]);
  if (tickets.status === "fulfilled") state.tickets = tickets.value.tickets || [];
  if (stats.status === "fulfilled") state.stats = stats.value;
  if (rules.status === "fulfilled") state.rules = rules.value;
  renderMetrics(); renderTickets(); renderRules();
  state.refreshes++;
  $("#updated").textContent = state.refreshes > 1 ? `updated ${when(new Date().toISOString())}` : "";
}

function showDetailFailure(message) {
  state.detail = null; state.selected = null; state.viewerOnly = false;
  $("#detail-card").hidden = true;
  $("#detail-failure-message").textContent = message;
  $("#detail-failure").hidden = false;
}

async function openDetail(id, pass = "") {
  try {
    state.detail = await api(`/api/tickets/${encodeURIComponent(id)}${pass ? `?pass=${encodeURIComponent(pass)}` : ""}`);
    state.selected = id;
    state.viewerOnly = !!pass;
    state.editing = false;
    renderDetail(); renderTickets();
  } catch (err) { showDetailFailure(err.message); }
}

async function openViewer(code) {
  try {
    const r = await api(`/api/viewer?code=${encodeURIComponent(code)}`);
    await openDetail(r.ticket.id, r.ticket.id.slice(0, 8));
  } catch (err) { showDetailFailure(err.message); }
}

function showError(node, message) { node.textContent = message; node.hidden = false; }

async function saveEdit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const f = new FormData(form);
  try {
    await api(`/api/tickets/${state.selected}`, {
      method: "PATCH",
      body: JSON.stringify({ title: f.get("title"), body: f.get("body"), status: f.get("status"), priority: f.get("priority") }),
    });
    state.editing = false;
    await openDetail(state.selected);
    await loadData();
  } catch (err) { showError($("#detail-error"), err.message); }
}

async function sendReply(event) {
  event.preventDefault();
  // Capture the form before the first await; event.currentTarget is null once dispatch ends.
  const form = event.currentTarget;
  const f = new FormData(form);
  try {
    await api(`/api/tickets/${state.selected}/replies`, { method: "POST", body: JSON.stringify({ body: f.get("body") }) });
    form.reset();
    await openDetail(state.selected);
    await loadData();
  } catch (err) { showError($("#detail-error"), err.message); }
}

/* Public submission: POST /api/tickets is intentionally open (no staff cookie). */
async function submitPublic(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const f = new FormData(form);
  try {
    const r = await api("/api/tickets", { method: "POST", body: JSON.stringify(Object.fromEntries(f)) });
    form.reset();
    form.hidden = true;
    $("#submit-error").hidden = true;
    const link = `${location.origin}${location.pathname}#/view/${String(r.id || "").slice(0, 8)}`;
    const a = $("#submit-view-link");
    a.href = link; a.textContent = link;
    $("#submit-success").hidden = false;
  } catch (err) { showError($("#submit-error"), err.message); }
}

function connectWS() {
  if (state.ws && [0, 1].includes(state.ws.readyState)) return;
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${protocol}//${location.host}/live-api/ws`);
  state.ws = ws;
  const pill = $("#live-pill");
  ws.addEventListener("open", () => { pill.className = "pill pill-on"; pill.textContent = "● live"; });
  ws.addEventListener("message", () => { void loadData(); });
  ws.addEventListener("close", (e) => {
    pill.className = "pill pill-off"; pill.textContent = "○ reconnecting";
    clearTimeout(state.wsRetry);
    state.wsRetry = setTimeout(connectWS, e.code === 1012 ? 0 : 1500);
  });
  ws.addEventListener("error", () => {});
}

/* -------------------------------------------------------------------- init */

$("#new-toggle").addEventListener("click", () => { $("#new-form").hidden = !$("#new-form").hidden; });
$("#new-cancel").addEventListener("click", () => { $("#new-form").hidden = true; });
$("#new-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  // Capture the form before the first await; event.currentTarget is null once dispatch ends.
  const form = event.currentTarget;
  const f = new FormData(form);
  try {
    await api("/api/tickets", { method: "POST", body: JSON.stringify(Object.fromEntries(f)) });
    form.reset(); form.hidden = true; $("#new-error").hidden = true;
    await loadData();
  } catch (err) { $("#new-error").hidden = false; $("#new-error").textContent = err.message; }
});
$("#submit-form").addEventListener("submit", submitPublic);
$("#submit-another").addEventListener("click", () => {
  $("#submit-form").hidden = false;
  $("#submit-success").hidden = true;
});
$("#submit-signin").addEventListener("click", () => { location.hash = "#/signin"; });
$("#login-cancel").addEventListener("click", goQueue);
$("#ticket-back").addEventListener("click", (event) => { event.preventDefault(); goQueue(); });
$("#detail-edit-toggle").addEventListener("click", () => { state.editing = !state.editing; renderEditState(); });
$("#edit-form").addEventListener("submit", saveEdit);
$("#reply-form").addEventListener("submit", sendReply);
$("#detail-copy").addEventListener("click", async () => {
  const input = $("#detail-share-input");
  try { await navigator.clipboard.writeText(input.value); }
  catch { input.select(); try { document.execCommand("copy"); } catch { /* clipboard unavailable */ } }
  $("#detail-copy").textContent = "Copied";
  setTimeout(() => { $("#detail-copy").textContent = "Copy"; }, 1600);
});
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password: $("#login-password").value }) });
    $("#login-error").hidden = true;
    await loadSession(); await loadData();
    if (location.hash && location.hash !== "#/") location.hash = "#/";
    else await renderRoute();
  } catch (err) { $("#login-error").hidden = false; $("#login-error").textContent = err.message; }
});
$("#signin-toggle").addEventListener("click", () => { location.hash = "#/signin"; });
$("#signout").addEventListener("click", async () => { await api("/api/auth/logout", { method: "POST" }); await loadSession(); await loadData(); await renderRoute(); });
$("#pass-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = $("#pass-code").value.trim();
  try {
    await api(`/api/viewer?code=${encodeURIComponent(code)}`);
    $("#pass-error").hidden = true;
    const target = `#/view/${encodeURIComponent(code)}`;
    if (location.hash === target) void renderRoute();
    else location.hash = target;
  } catch (err) { $("#pass-error").hidden = false; $("#pass-error").textContent = err.message; }
});
window.addEventListener("hashchange", () => { void renderRoute(); });
let searchTimer;
$("#f-q").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadData, 200); });
$("#f-status").addEventListener("change", loadData);
$("#f-category").addEventListener("change", loadData);

(async () => { await loadSession(); await loadData(); await renderRoute(); connectWS(); })();
