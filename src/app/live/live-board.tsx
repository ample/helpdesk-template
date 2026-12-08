"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

type LiveTicket = {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly priority: string;
  readonly category: string;
  readonly needsHuman: boolean;
  readonly updatedAt: string;
};

type Snapshot = {
  readonly type: string;
  readonly at: string;
  readonly instance: {
    readonly startedAt: string;
    readonly polls: number;
    readonly broadcasts: number;
    readonly connections: number;
  };
  readonly counts: {
    readonly new: number;
    readonly in_progress: number;
    readonly answered: number;
    readonly closed: number;
    readonly total: number;
  };
  readonly tickets: readonly LiveTicket[];
};

function clock(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? "—"
    : at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

const EMPTY_COUNTS = { new: 0, in_progress: 0, answered: 0, closed: 0, total: 0 };

export function LiveBoard() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      // Local `netlify dev` sends every request to the server, so the page is
      // opened from the framework dev server instead. On localhost, ?ws= can
      // point the demo at the server's origin; production uses a single origin.
      const isLocalhost = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
      const override = isLocalhost
        ? new URLSearchParams(window.location.search).get("ws")
        : null;
      const wsUrl =
        override && /^wss?:\/\//.test(override)
          ? override
          : `${protocol}//${window.location.host}/live-api/ws`;
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        if (!disposed) {
          setConnected(true);
          setError("");
        }
      };
      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          const message = JSON.parse(event.data as string) as Record<string, unknown>;
          if (message.type === "error") {
            setError(String(message.message ?? "Live feed error."));
            return;
          }
          if (message.counts && Array.isArray(message.tickets)) {
            setSnapshot(message as unknown as Snapshot);
          }
        } catch {
          // Ignore malformed frames; the next poll will send a fresh snapshot.
        }
      };
      socket.onclose = (event) => {
        if (disposed) return;
        setConnected(false);
        // 1012 = the instance is being replaced; reconnect immediately.
        retry = setTimeout(connect, event.code === 1012 ? 0 : 1200);
      };
      socket.onerror = () => {
        if (!disposed) setError("Live connection unavailable — reconnecting.");
      };
    }

    connect();
    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      socket?.close();
    };
  }, []);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!title.trim() || busy) return;
      setBusy(true);
      setError("");
      setNotice("");
      try {
        const response = await fetch("/api/tickets", {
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
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(body.error ?? "Could not create the ticket.");
        setTitle("");
        setNotice("Ticket created. Every open tab updates on its own — no refresh, no browser polling.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not create the ticket.");
      } finally {
        setBusy(false);
      }
    },
    [title, busy],
  );

  const counts = snapshot?.counts ?? EMPTY_COUNTS;
  const started = snapshot ? Date.parse(snapshot.instance.startedAt) : 0;
  const uptime =
    Number.isFinite(started) && started > 0
      ? Math.max(0, Math.round((Date.now() - started) / 1000))
      : 0;

  const metrics = [
    { label: "Total", value: counts.total },
    { label: "New", value: counts.new },
    { label: "In progress", value: counts.in_progress },
    { label: "Answered", value: counts.answered },
    { label: "Closed", value: counts.closed },
  ];

  return (
    <main className="page page-wide">
      <h1 className="page-title">Live queue</h1>
      <p className="live-sub">
        Ticket data pushed from a long-lived Netlify Server instance. Open this page in two tabs and
        create a ticket — both update without a refresh.
      </p>

      {error ? <p role="alert" className="error-banner">{error}</p> : null}
      {notice ? <p role="status" className="status-msg">{notice}</p> : null}

      <div className="live-strip">
        <span className={`live-pill ${connected ? "live-pill-on" : "live-pill-off"}`}>
          {connected ? "● live" : "○ connecting"}
        </span>
        {snapshot ? (
          <>
            <span className="live-pill">instance up {uptime}s</span>
            <span className="live-pill">
              {snapshot.instance.connections} client{snapshot.instance.connections === 1 ? "" : "s"}
            </span>
            <span className="live-pill">{snapshot.instance.polls} polls</span>
            <span className="live-pill">{snapshot.instance.broadcasts} pushes</span>
          </>
        ) : null}
      </div>

      <div className="live-metrics" aria-label="Ticket counts">
        {metrics.map((m) => (
          <div className="live-metric" key={m.label}>
            <b>{m.value}</b>
            <span>{m.label}</span>
          </div>
        ))}
      </div>

      <div className="live-grid">
        <section className="card" aria-label="Create a ticket">
          <h2 className="section-title">Push a ticket</h2>
          <form className="live-form" onSubmit={submit}>
            <label className="login-label" htmlFor="live-title">Title</label>
            <input
              id="live-title"
              className="login-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Printer on floor 2 is jammed"
              maxLength={200}
              aria-invalid={error ? true : undefined}
            />
            <button type="submit" className="btn-primary" disabled={busy || !title.trim()}>
              {busy ? "Creating…" : "Create ticket"}
            </button>
          </form>
          <p className="live-note">
            The POST goes to the existing Next.js API. The Netlify Server notices the changed data
            and pushes a new snapshot to every connected client.
          </p>
        </section>

        <section className="card" aria-label="Live tickets">
          <h2 className="section-title">Recent tickets</h2>
          {snapshot && snapshot.tickets.length ? (
            <ul className="live-list">
              {snapshot.tickets.map((ticket) => (
                <li className="live-row" key={ticket.id}>
                  <span className="live-row-title">{ticket.title}</span>
                  <span className="live-row-meta">
                    <span className={`tag tag-${ticket.status}`}>
                      {ticket.status.replace("_", " ")}
                    </span>{" "}
                    {clock(ticket.updatedAt)}
                    {ticket.needsHuman ? " · needs a person" : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="live-note">
              {snapshot ? "No tickets yet." : "Waiting for the first snapshot…"}
            </p>
          )}
        </section>
      </div>

      <p className="live-note">
        <strong>What makes this a Netlify Server:</strong> one long-lived process at{" "}
        <code>netlify/server/index.mjs</code> keeps a warm Postgres pool, holds the WebSocket
        connections open, and uses <code>getWebSockets()</code> to broadcast. Health and uptime
        live at <code>/live-api/health</code>. Instances scale to zero when idle and close
        connections with code 1012 on shutdown, so clients reconnect. Each instance holds its own
        connections — shared state stays in the database, as it does here.
      </p>
    </main>
  );
}
