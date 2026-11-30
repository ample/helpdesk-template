"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type TicketQuery } from "./api-client";
import { TicketBadges } from "./badges";
import { StatsView } from "./stats-view";
import { categoryLabel, formatCreated } from "@/lib/format";
import { CATEGORIES, STATUSES, type Ticket } from "@/lib/types";
import { statusLabel } from "@/lib/format";

const SEARCH_DEBOUNCE_MS = 200;
const PREVIEW_CHARS = 140;

export function Dashboard() {
  const [tickets, setTickets] = useState<readonly Ticket[]>([]);
  const [needsPerson, setNeedsPerson] = useState<readonly Ticket[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [needsHuman, setNeedsHuman] = useState(false);
  const [autoHandled, setAutoHandled] = useState(false);
  const [q, setQ] = useState("");
  const [version, setVersion] = useState(0);

  const refresh = useCallback(async (filter: TicketQuery) => {
    try {
      const [queue, attention] = await Promise.all([api.list(filter), api.list({ needsHuman: true })]);
      setTickets(queue);
      setNeedsPerson(attention.filter((t) => t.status !== "closed"));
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
  }, [refresh, status, category, needsHuman, autoHandled, q, version]);

  async function setTicketStatus(t: Ticket, next: "closed" | "new") {
    try {
      await api.update(t.id, { status: next });
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the ticket.");
    }
  }

  return (
    <main className="page page-wide">
      <h1 className="page-title">Queue</h1>
      {error ? <p role="alert" className="error-banner">{error}</p> : null}
      <StatsView key={version} compact />
      {needsPerson.length > 0 ? (
        <section className="callout" aria-label="Needs a person" data-testid="needs-person">
          <strong>Needs a person ({needsPerson.length})</strong>
          <ul>
            {needsPerson.map((t) => (
              <li key={t.id}><Link href={`/tickets/${t.id}`}>{t.title}</Link></li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="filters">
        <input type="search" className="search" aria-label="Search tickets" placeholder="Search title, description or requester email" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </select>
        <select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
        </select>
        <label className="toggle"><input type="checkbox" checked={needsHuman} onChange={(e) => setNeedsHuman(e.target.checked)} />Needs a person</label>
        <label className="toggle"><input type="checkbox" checked={autoHandled} onChange={(e) => setAutoHandled(e.target.checked)} />Auto-handled</label>
        <a className="export-link" href="/api/tickets/export" download>Export JSON</a>
      </div>
      {!loaded ? <p className="status-msg">Loading tickets…</p> : null}
      {loaded && tickets.length === 0 ? <p className="status-msg">No tickets match.</p> : null}
      <ul className="issue-list">
        {tickets.map((t) => (
          <li key={t.id} className={`card${t.status === "closed" ? " issue-archived" : ""}`} data-testid="ticket">
            <div className="issue-head">
              <Link href={`/tickets/${t.id}`} className="ticket-title">{t.title}</Link>
              <TicketBadges ticket={t} />
            </div>
            {t.body ? <p className="ticket-preview">{t.body.length > PREVIEW_CHARS ? `${t.body.slice(0, PREVIEW_CHARS)}…` : t.body}</p> : null}
            <span className="issue-meta">
              {formatCreated(t.createdAt)}{t.requesterEmail ? ` · ${t.requesterEmail}` : ""}
            </span>
            <div className="actions">
              <Link href={`/tickets/${t.id}`} className="export-link">Open</Link>
              {t.status === "closed" ? (
                <button type="button" onClick={() => void setTicketStatus(t, "new")}>Reopen</button>
              ) : (
                <button type="button" onClick={() => void setTicketStatus(t, "closed")}>Resolve and close</button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
