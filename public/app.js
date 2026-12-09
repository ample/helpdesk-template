/* Helpdesk SPA — no framework. One server owns the API and the live socket. */
const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = (iso) => { const d = Date.parse(iso); if (!Number.isFinite(d)) return ""; const m = Math.round((Date.now() - d) / 60000); return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

const state = { session: null, tickets: [], stats: null, rules: null, selected: null, detail: null, ws: null, wsRetry: null, refreshes: 0, viewerOnly: false };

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
    b.addEventListener("click", () => openDetail(t.id));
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

function renderAuth() {
  const gateOn = state.session?.gateOn;
  const staff = state.session?.staff;
  $("#login-panel").hidden = !(gateOn && !staff);
  $("#signin-toggle").hidden = !gateOn || staff;
  $("#signout").hidden = !gateOn || !staff;
  $(".layout").style.display = gateOn && !staff ? "none" : "";
}

function renderDetail() {
  const card = $("#detail-card");
  const d = state.detail;
  if (!d) { card.hidden = true; return; }
  card.hidden = false;
  const t = d.ticket;
  $("#detail-title").textContent = t.title;
  const body = $("#detail-body");
  body.innerHTML = `
    <div class="detail-grid">
      <div class="detail-field">Status<strong>${esc(t.status.replace("_", " "))}</strong></div>
      <div class="detail-field">Priority<strong>${esc(t.priority)}</strong></div>
      <div class="detail-field">From<strong>${esc(t.requesterName)} &lt;${esc(t.requesterEmail)}&gt;</strong></div>
      <div class="detail-field">Category<strong>${esc(t.category)}</strong></div>
    </div>
    <div class="body-text">${esc(t.body)}</div>
    <p class="muted small">Viewer code: <code>${esc(t.id.slice(0, 8))}</code></p>
    <h3>Replies</h3>
    <div id="detail-replies"></div>
    <hr />
    <h3>Edit</h3>
    <form id="edit-form">
      <label>Title <input name="title" value="${esc(t.title)}" /></label>
      <div class="grid-2">
        <label>Status <select name="status">${["new", "in_progress", "answered", "closed"].map((s) => `<option ${s === t.status ? "selected" : ""}>${s}</option>`).join("")}</select></label>
        <label>Priority <select name="priority">${["low", "normal", "high"].map((s) => `<option ${s === t.priority ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      </div>
      <label>Message <textarea name="body" rows="3">${esc(t.body)}</textarea></label>
      <button class="btn btn-primary" type="submit">Save changes</button>
    </form>
    <hr />
    <h3>Reply</h3>
    <form id="reply-form">
      <label>Reply <textarea name="body" rows="3" required placeholder="Write a reply…"></textarea></label>
      <button class="btn" type="submit">Send reply</button>
    </form>
    <p id="detail-error" class="error" hidden></p>
    <h3 style="margin-top:14px">Activity</h3>
    <div class="activity">${(d.activity || []).map((a) => `<div>${esc(a.action)} — ${esc(a.detail)} · ${when(a.createdAt)}</div>`).join("") || "No activity yet."}</div>`;
  const repliesBox = $("#detail-replies", body);
  (t.replies || []).forEach((r) => {
    const p = el("div", "reply");
    p.append(el("div", "who", `${r.author}${r.isFollowUp ? " · follow-up" : ""} · ${when(r.createdAt)}`), el("div", "", r.body));
    repliesBox.append(p);
  });
  $("#edit-form", body).addEventListener("submit", saveEdit);
  $("#reply-form", body).addEventListener("submit", sendReply);
  if (state.viewerOnly) {
    const e = $("#edit-form", body), r = $("#reply-form", body);
    if (e) e.hidden = true;
    if (r) r.hidden = true;
    body.prepend(el("p", "muted small", "Read-only viewer pass."));
  }
}

/* ------------------------------------------------------------------ actions */

async function loadSession() {
  try { state.session = await api("/api/session"); } catch { state.session = { gateOn: false, staff: true }; }
  renderAuth();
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

async function openDetail(id, pass = "") {
  try {
    state.detail = await api(`/api/tickets/${id}${pass ? `?pass=${encodeURIComponent(pass)}` : ""}`);
    state.selected = id;
    state.viewerOnly = false;
    renderDetail(); renderTickets();
  } catch (err) { alert(err.message); }
}

async function saveEdit(event) {
  event.preventDefault();
  const f = new FormData(event.currentTarget);
  try {
    await api(`/api/tickets/${state.selected}`, {
      method: "PATCH",
      body: JSON.stringify({ title: f.get("title"), body: f.get("body"), status: f.get("status"), priority: f.get("priority") }),
    });
    await openDetail(state.selected);
    await loadData();
  } catch (err) { $("#detail-error").hidden = false; $("#detail-error").textContent = err.message; }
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
  } catch (err) { $("#detail-error").hidden = false; $("#detail-error").textContent = err.message; }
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
$("#detail-close").addEventListener("click", () => { state.detail = null; state.selected = null; renderDetail(); renderTickets(); });
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password: $("#login-password").value }) });
    $("#login-error").hidden = true;
    await loadSession(); await loadData();
  } catch (err) { $("#login-error").hidden = false; $("#login-error").textContent = err.message; }
});
$("#signin-toggle").addEventListener("click", () => { $("#login-panel").hidden = false; });
$("#signout").addEventListener("click", async () => { await api("/api/auth/logout", { method: "POST" }); await loadSession(); await loadData(); });
$("#pass-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = $("#pass-code").value.trim();
  try {
    const r = await api(`/api/viewer?code=${encodeURIComponent(code)}`);
    state.detail = await api(`/api/tickets/${r.ticket.id}?pass=${encodeURIComponent(r.ticket.id.slice(0, 8))}`);
    state.selected = r.ticket.id;
    state.viewerOnly = true;
    renderDetail(); $("#pass-error").hidden = true;
  } catch (err) { $("#pass-error").hidden = false; $("#pass-error").textContent = err.message; }
});
let searchTimer;
$("#f-q").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadData, 200); });
$("#f-status").addEventListener("change", loadData);
$("#f-category").addEventListener("change", loadData);

(async () => { await loadSession(); await loadData(); connectWS(); })();
