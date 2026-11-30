"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "./api-client";
import { TicketBadges } from "./badges";
import { categoryLabel, formatCreated, formatStamp, priorityLabel, statusLabel } from "@/lib/format";
import { CATEGORIES, PRIORITIES, STATUSES, type Category, type Priority, type Status, type TicketDetail } from "@/lib/types";

const AUTHOR_LABEL = { automation: "Automation", staff: "Staff", requester: "Requester" } as const;

/**
 * staff=false is the requester's view. Without a staff session or viewer pass (verified=false) it shows only an email-confirmation step;
 * confirming sets the 8-hour viewer pass cookie and loads the thread. The confirmed email is kept to authorize follow-ups if the pass lapses.
 */
export function TicketDetailView({ id, staff, verified }: { id: string; staff: boolean; verified: boolean }) {
  const [unlocked, setUnlocked] = useState(verified);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<Category>("other");
  const [priority, setPriority] = useState<Priority>("normal");
  const [status, setStatus] = useState<Status>("new");
  const [reply, setReply] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [followUpEmail, setFollowUpEmail] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await api.get(id);
      setDetail(d);
      setTitle(d.ticket.title);
      setBody(d.ticket.body);
      setCategory(d.ticket.category);
      setPriority(d.ticket.priority);
      setStatus(d.ticket.status);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the ticket.");
      if (!staff) setUnlocked(false); // pass expired or revoked: back to the email step
    }
  }, [id, staff]);

  useEffect(() => {
    if (unlocked) void load();
  }, [load, unlocked]);

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    setConfirming(true);
    try {
      await api.verifyEmail(id, confirmEmail);
      setError("");
      setUnlocked(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify your email.");
    } finally {
      setConfirming(false);
    }
  };

  /** One error path for every action: run it, reload, show the message if it fails. */
  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }

  const saveEdit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.update(id, { title, body, category, priority, status }));
  };
  const sendReply = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.reply(id, "staff", reply);
      setReply("");
    });
  };
  const sendFollowUp = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.reply(id, "requester", followUp, staff ? undefined : confirmEmail || followUpEmail);
      setFollowUp("");
    });
  };

  const ticket = detail?.ticket;
  if (!staff && !unlocked) {
    return (
      <main className="page">
        <h1 className="page-title">Confirm your email to view this ticket</h1>
        <p className="issue-meta">Enter the email address this ticket was submitted with. We never show ticket details without this check.</p>
        {error ? <p role="alert" className="error-banner">{error}</p> : null}
        <form className="create-form" onSubmit={confirm}>
          <input type="email" required aria-label="Your email (the one on this ticket)" placeholder="Your email (the one you submitted this ticket with)" value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} />
          <button type="submit" className="btn-primary" disabled={confirming}>{confirming ? "Checking…" : "View ticket"}</button>
        </form>
      </main>
    );
  }
  return (
    <main className="page">
      {staff ? <p><Link className="export-link" href="/">← Back to the queue</Link></p> : null}
      {error ? <p role="alert" className="error-banner">{error}</p> : null}
      {!ticket ? (error ? null : <p className="status-msg">Loading ticket…</p>) : (
        <>
          <h1 className="page-title" data-testid="ticket-title">{ticket.title}</h1>
          <p><TicketBadges ticket={ticket} /></p>
          <p className="issue-meta">
            {formatCreated(ticket.createdAt)} · via {ticket.source}
            {ticket.requesterName ? ` · ${ticket.requesterName}` : ""}{ticket.requesterEmail ? ` <${ticket.requesterEmail}>` : ""}
          </p>
          {staff ? <div className="actions">
            {ticket.status === "closed" ? (
              <button type="button" onClick={() => void run(() => api.update(id, { status: "new" }))}>Reopen</button>
            ) : (
              <button type="button" onClick={() => void run(() => api.update(id, { status: "closed" }))}>Resolve and close</button>
            )}
            <button type="button" onClick={() => void run(() => api.update(id, { needsHuman: !ticket.needsHuman }))}>
              {ticket.needsHuman ? "Clear needs-a-person flag" : "Flag as needs a person"}
            </button>
          </div> : null}

          <section className="detail-section" aria-label="Thread">
            <h2 className="section-title">Thread</h2>
            <ul className="thread" data-testid="thread">
              <li className="message"><span className="message-meta">Requester · original request</span>{ticket.body || "(no description)"}</li>
              {ticket.replies.map((r) => (
                <li key={r.id} className={`message message-${r.author}`}>
                  <span className="message-meta">{AUTHOR_LABEL[r.author]} · {formatStamp(r.createdAt)}</span>
                  {r.body}
                </li>
              ))}
            </ul>
            {staff ? <form className="create-form detail-section" onSubmit={sendReply}>
              <textarea aria-label="Reply to the requester" placeholder="Write a reply (sets the ticket to Answered)" value={reply} onChange={(e) => setReply(e.target.value)} />
              <button type="submit" className="btn-primary">Send reply</button>
            </form> : null}
            <details open={!staff}>
              <summary>{staff ? "Log a requester follow-up" : "Add a follow-up"}</summary>
              <form className="create-form" onSubmit={sendFollowUp}>
                {staff || confirmEmail ? null : (
                  <input type="email" aria-label="Your email (the one on this ticket)" placeholder="Your email (the one you submitted this ticket with)" value={followUpEmail} onChange={(e) => setFollowUpEmail(e.target.value)} />
                )}
                <textarea aria-label="Requester follow-up" placeholder="Paste the requester's follow-up (reopens answered tickets for a person)" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
                <button type="submit">Add follow-up</button>
              </form>
            </details>
          </section>

          {staff ? <section className="detail-section" aria-label="Edit ticket">
            <h2 className="section-title">Edit</h2>
            <form className="edit-form" onSubmit={saveEdit}>
              <input aria-label="Edit title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
              <textarea aria-label="Edit description" value={body} onChange={(e) => setBody(e.target.value)} />
              <div className="field-row">
                <select aria-label="Edit category" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
                </select>
                <select aria-label="Edit priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                  {PRIORITIES.map((p) => <option key={p} value={p}>{priorityLabel(p)}</option>)}
                </select>
                <select aria-label="Edit status" value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                  {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </div>
              <button type="submit" className="btn-primary">Save changes</button>
            </form>
          </section> : null}

          {staff ? <section className="detail-section" aria-label="Activity">
            <h2 className="section-title">Activity</h2>
            <ul className="activity" data-testid="activity">
              {detail.activity.map((a) => (
                <li key={a.id}>{formatStamp(a.createdAt)} · {a.message}</li>
              ))}
            </ul>
          </section> : null}
        </>
      )}
    </main>
  );
}
