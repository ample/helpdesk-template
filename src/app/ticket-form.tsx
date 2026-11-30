"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api } from "./api-client";
import type { AutomationReport, Ticket } from "@/lib/types";

/** Customer-facing submit form: the template's public face. Shows what the automations did. */
export function TicketForm() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ticket: Ticket; automation: AutomationReport } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      setResult(await api.create({ title, body, requesterName: name, requesterEmail: email, source: "web" }));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit the ticket.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setResult(null);
    setTitle("");
    setBody("");
  }

  return (
    <main className="page">
      <h1 className="page-title">How can we help?</h1>
      {error ? <p role="alert" className="error-banner">{error}</p> : null}
      {result ? (
        <section className="card" data-testid="submit-result">
          <h2 className="section-title">Thanks, we have your request</h2>
          {result.automation.faq.answered ? (
            <p>
              We found an answer that may help: &ldquo;{result.automation.faq.question}&rdquo;. It is in your ticket thread, and a person will follow up if it does not solve it.
            </p>
          ) : (
            <p>A member of the team will reply soon.</p>
          )}
          <ul className="activity" aria-label="What the automations did">
            {result.automation.actions.map((a) => <li key={a}>{a}</li>)}
          </ul>
          <div className="actions">
            <Link className="export-link" href={`/tickets/${result.ticket.id}`}>Open your ticket</Link>
            <button type="button" onClick={reset}>Submit another</button>
          </div>
        </section>
      ) : (
        <form className="card create-form" onSubmit={submit}>
          <input aria-label="Subject" placeholder="Subject (required)" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          <textarea aria-label="Describe your issue" placeholder="Describe your issue" value={body} onChange={(e) => setBody(e.target.value)} />
          <input aria-label="Your name" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
          <input aria-label="Your email" placeholder="Your email" type="text" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Sending…" : "Send"}</button>
        </form>
      )}
    </main>
  );
}
