"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type TicketQuery } from "./api-client";
import { useLiveSync } from "./live-sync";
import { StatsView } from "./stats-view";
import { categoryLabel, displayId, relativeTime, statusLabel } from "@/lib/format";
import { CATEGORIES, STATUSES, type Ticket } from "@/lib/types";

const SEARCH_DEBOUNCE_MS = 200;
const PREVIEW_CHARS = 90;

type SideFilter = "open" | "answered" | "needs" | "closed" | string;

function dotClass(p: string): string {
  if (p === "high") return "dot dot-high";
  if (p === "normal") return "dot dot-normal";
  return "dot dot-low";
}

function tagClass(s: string): string {
  return `tag tag-${s}`;
}

function avatarColor(title: string): string {
  const h = [...title].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return `hsl(${h}, 55%, 48%)`;
}

export function Dashboard() {
  const { version: liveVersion } = useLiveSync();
  const [tickets, setTickets] = useState<readonly Ticket[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [needsHuman, setNeedsHuman] = useState(false);
  const [autoHandled, setAutoHandled] = useState(false);
  const [q, setQ] = useState("");
  const [version, setVersion] = useState(0);
  const [sideFilter, setSideFilter] = useState<SideFilter>("open");

  const refresh = useCallback(async (filter: TicketQuery) => {
    try {
      const queue = await api.list(filter);
      setTickets(queue);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load tickets.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void refresh({ status, category, needsHuman, autoHandled, q: q.trim() }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [refresh, status, category, needsHuman, autoHandled, q, version, liveVersion]);

  useEffect(() => {
    if (loaded && typeof window !== "undefined") {
      (window as unknown as Record<string, unknown>).__hdTickets = tickets.map((t) => ({ id: t.id, title: t.title }));
    }
  }, [loaded, tickets]);

  function applySideFilter(f: SideFilter) {
    setSideFilter(f);
    if (f === "open") { setStatus(""); setNeedsHuman(false); setAutoHandled(false); setCategory(""); }
    else if (f === "answered") { setStatus("answered"); setNeedsHuman(false); setAutoHandled(false); setCategory(""); }
    else if (f === "needs") { setStatus(""); setNeedsHuman(true); setAutoHandled(false); setCategory(""); }
    else if (f === "closed") { setStatus("closed"); setNeedsHuman(false); setAutoHandled(false); setCategory(""); }
    else { setStatus(""); setNeedsHuman(false); setAutoHandled(false); setCategory(f); }
  }

  const openCount = tickets.filter((t) => t.status !== "closed").length;
  const answeredCount = tickets.filter((t) => t.status === "answered").length;
  const needsCount = tickets.filter((t) => t.needsHuman && t.status !== "closed").length;
  const closedCount = tickets.filter((t) => t.status === "closed").length;

  const catCounts: Record<string, number> = {};
  for (const t of tickets) {
    catCounts[t.category] = (catCounts[t.category] ?? 0) + 1;
  }

  const displayTickets = sideFilter === "open" ? tickets.filter((t) => t.status !== "closed")
    : sideFilter === "answered" ? tickets.filter((t) => t.status === "answered")
    : sideFilter === "needs" ? tickets.filter((t) => t.needsHuman && t.status !== "closed")
    : sideFilter === "closed" ? tickets.filter((t) => t.status === "closed")
    : tickets.filter((t) => t.category === sideFilter);

  const sideLabel: Record<string, string> = { open: "Open", answered: "Awaiting reply", needs: "Needs human", closed: "Closed" };

  return (
    <div className="body">
      <aside className="side" aria-label="Queues">
        <p className="side-label">Queues</p>
        {(["open", "answered", "needs", "closed"] as const).map((key) => (
          <button key={key} type="button" className={`side-item${sideFilter === key ? " active" : ""}`} onClick={() => applySideFilter(key)}>
            {sideLabel[key]}
            <span className="side-count">{key === "open" ? openCount : key === "answered" ? answeredCount : key === "needs" ? needsCount : closedCount}</span>
          </button>
        ))}
        <p className="side-label">Categories</p>
        {CATEGORIES.map((c) => (
          <button key={c} type="button" className={`side-item${sideFilter === c ? " active" : ""}`} onClick={() => applySideFilter(c)}>
            {categoryLabel(c)}
            <span className="side-count">{catCounts[c] ?? 0}</span>
          </button>
        ))}
      </aside>
      <main className="main">
        {error ? <p role="alert" className="error-banner">{error}</p> : null}
        <div className="main-head">
          <div>
            <h1>{sideLabel[sideFilter] ?? categoryLabel(sideFilter as never) ?? "Queue"}</h1>
            <p>{displayTickets.length} ticket{displayTickets.length === 1 ? "" : "s"} · updated just now</p>
          </div>
          <Link href="/tickets/new" className="btn-primary">+ New ticket</Link>
        </div>
        <StatsView key={version} compact />
        <div className="filters">
          <label className="search">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input type="search" className="field" aria-label="Search tickets" placeholder="Search title, description or requester email" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <span className="select-wrap">
            <select className="field" aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setSideFilter("open"); }}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="m6 9 6 6 6-6" /></svg>
          </span>
          <span className="select-wrap">
            <select className="field" aria-label="Filter by category" value={category} onChange={(e) => { setCategory(e.target.value); setSideFilter("open"); }}>
              <option value="">All categories</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
            </select>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="m6 9 6 6 6-6" /></svg>
          </span>
          <label className="check"><input type="checkbox" checked={needsHuman} onChange={(e) => setNeedsHuman(e.target.checked)} />Needs a person</label>
          <label className="check"><input type="checkbox" checked={autoHandled} onChange={(e) => setAutoHandled(e.target.checked)} />Auto-handled</label>
          <a className="export" href="/api/tickets/export" download>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
            Export
          </a>
        </div>
        {!loaded ? <p className="status-msg">Loading tickets…</p> : null}
        {loaded && displayTickets.length === 0 ? <p className="status-msg">No tickets match.</p> : null}
        <div className="tickets">
          {displayTickets.map((t) => (
            <Link key={t.id} href={`/tickets/${t.id}`} className="row" data-testid="ticket">
              <span className="row-avatar" style={{ background: avatarColor(t.requesterName || t.requesterEmail || t.title) }} aria-hidden="true">
                {(t.requesterName || t.requesterEmail || "?")[0].toUpperCase()}
              </span>
              <span className="row-id">{displayId(t.id)}</span>
              <span>
                <span className="row-title">{t.title}</span>
                {t.body ? <span className="row-sub">{t.body.length > PREVIEW_CHARS ? `${t.body.slice(0, PREVIEW_CHARS)}…` : t.body}</span> : null}
              </span>
              <span className="row-meta">
                <span className="pri"><span className={dotClass(t.priority)} />{t.priority}</span>
                <span className={tagClass(t.status)}>{statusLabel(t.status)}</span>
                <span className="when">{relativeTime(t.createdAt)}</span>
              </span>
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
