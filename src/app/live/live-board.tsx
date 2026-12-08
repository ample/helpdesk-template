"use client";

import { type FormEvent, useCallback, useState } from "react";
import { useLiveSync } from "../live-sync";

function clock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function LiveBoard() {
  const { snapshot, connected, error: feedError } = useLiveSync();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const submit = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          body: "Submitted from the live board demo.",
          requesterName: "Live demo",
          requesterEmail: "live@example.com",
          source: "web",
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not create the ticket.");
      setTitle("");
      setNotice("Ticket created. Every open page in every window updates on its own.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the ticket.");
    } finally {
      setBusy(false);
    }
  }, [title, busy]);

  const counts = snapshot?.counts;
  const metrics = [
    { label: "Total", value: counts?.total ?? 0 },
    { label: "New", value: counts?.new ?? 0 },
    { label: "In progress", value: counts?.in_progress ?? 0 },
    { label: "Answered", value: counts?.answered ?? 0 },
    { label: "Closed", value: counts?.closed ?? 0 },
  ];
  const started = snapshot ? Date.parse(snapshot.instance.startedAt) : 0;
  const uptime = Number.isFinite(started) && started > 0
    ? Math.max(0, Math.round((Date.now() - started) / 1000)) : 0;
  const banner = error || feedError;

  return (
    <main className="page page-wide">
      <h1 className="page-title">Live queue</h1>
      <p className="live-sub">
        Ticket data pushed from a long-lived Netlify Server. Open this page in two tabs and create a ticket - both update without a refresh. Every other page in the app is subscribed too.
      </p>

      {banner ? <p role="alert" className="error-banner">{banner}</p> : null}
      {notice ? <p role="status" className="status-msg">{notice}</p> : null}

      <div className="live-strip">
        <span className={`live-pill ${connected ? "live-pill-on" : "live-pill-off"}`}>
          {connected ? "live" : "connecting"}
        </span>
        {snapshot ? (
          <>
            <span className="live-pill">instance up {uptime}s</span>
            <span className="live-pill">{snapshot.instance.connections} client{snapshot.instance.connections === 1 ? "" : "s"}</span>
            <span className="live-pill">{snapshot.instance.polls} polls</span>
            <span className="live-pill">{snapshot.instance.broadcasts} pushes</span>
          </>
        ) : null}
      </div>

      <div className="live-metrics">
        {metrics.map((m) => (
          <div className="live-metric" key={m.label}><b>{m.value}</b><span>{m.label}</span></div>
        ))}
      </div>

      <div className="live-grid">
        <section className="card" aria-label="Create a ticket">
          <h2 className="section-title">Push a ticket</h2>
          <form className="live-form" onSubmit={submit}>
            <label className="login-label" htmlFor="live-title">Title</label>
            <input id="live-title" className="login-input" value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Printer on floor 2 is jammed" maxLength={200} />
            <button type="submit" className="btn-primary" disabled={busy || !title.trim()}>
              {busy ? "Creating" : "Create ticket"}
            </button>
          </form>
          <p className="live-note">The POST goes to the existing Next.js API. The Netlify Server notices the changed data and pushes to every connected page in every window.</p>
        </section>

        <section className="card" aria-label="Live tickets">
          <h2 className="section-title">Recent tickets <span className="live-row-meta">updated live</span></h2>
          {snapshot && snapshot.tickets.length ? (
            <ul className="live-list">
              {snapshot.tickets.map((t) => (
                <li key={t.id} className="live-row">
                  <span className="live-row-title">{t.title}</span>
                  <span className="live-row-meta">
                    <span className={`tag tag-${t.status}`}>{t.status.replace("_", " ")}</span>{" "}
                    {clock(t.updatedAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="live-note">{snapshot ? "No tickets yet." : "Waiting for the first snapshot"}</p>
          )}
        </section>
      </div>

      <p className="live-note">
        <strong>What illustrates Netlify Server:</strong> one long-lived instance keeps a warm Postgres pool, holds open WebSockets, and watches full-row digests of every table the UI reads. Any change - not just new tickets - triggers a push; each page then refetches its own data. Instances scale to zero when idle, so shared state stays in the database.
      </p>
    </main>
  );
}
