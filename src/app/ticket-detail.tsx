"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "./api-client";
import { useLiveSync } from "./live-sync";
import { categoryLabel, displayId, formatCreated, formatStamp, priorityLabel, statusLabel } from "@/lib/format";
import { CATEGORIES, PRIORITIES, STATUSES, type Category, type Priority, type Status, type TicketDetail } from "@/lib/types";

const AUTHOR_LABEL = { automation: "Automation", staff: "Staff", requester: "Requester" } as const;
type ComposerMode = "reply" | "followup";

const avatarClass = (author: string) =>
  author === "automation" ? "avatar-automation" : author === "staff" ? "avatar-staff" : "avatar-requester";

export function TicketDetailView({ id, staff, verified }: { id: string; staff: boolean; verified: boolean }) {
  const { version: liveVersion } = useLiveSync();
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
  const [composer, setComposer] = useState<ComposerMode>(staff ? "reply" : "followup");
  const [editOpen, setEditOpen] = useState(false);
  const [editError, setEditError] = useState("");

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
      if (!staff) setUnlocked(false);
    }
  }, [id, staff]);

  useEffect(() => {
    if (unlocked && !editOpen) void load();
  }, [load, unlocked, liveVersion, editOpen]);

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

  async function run(action: () => Promise<unknown>, onError?: (message: string) => void) {
    setEditError("");
    try {
      await action();
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not complete that action. Review the ticket and try again.";
      setError(message);
      onError?.(message);
    }
  }

  const saveEdit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.update(id, { title, body, category, priority, status }), setEditError);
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
  const errorBanner = error ? (
    <div role="alert" className="error-banner">
      <span className="error-icon" aria-hidden="true">!</span>
      <span>{error}</span>
      <button type="button" className="error-dismiss" onClick={() => setError("")}>Dismiss</button>
    </div>
  ) : null;

  if (!staff && !unlocked) {
    return (
      <main className="page">
        <h1 className="page-title">Confirm your email to view this ticket</h1>
        <p className="issue-meta">Enter the email address this ticket was submitted with. We never show ticket details without this check.</p>
        {errorBanner}
        <form className="create-form" onSubmit={confirm}>
          <input type="email" required aria-label="Your email (the one on this ticket)" placeholder="Your email (the one you submitted this ticket with)" value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} />
          <button type="submit" className="btn-primary" disabled={confirming}>{confirming ? "Checking…" : "View ticket"}</button>
        </form>
      </main>
    );
  }

  return (
    <main className="detail-layout">
      {errorBanner}
      <div className="detail-main">
        {staff ? <Link className="breadcrumb" href="/">← Back to the queue</Link> : null}
        {!ticket ? (error ? null : <p className="status-msg">Loading ticket…</p>) : (
          <>
            <section className="ticket-head" aria-label="Ticket header">
              <div className="ticket-head-top">
                <span className="ticket-id">{displayId(ticket.id)}</span>
                {staff ? (
                  <div className="ticket-actions">
                    {ticket.status === "closed" ? (
                      <button type="button" className="btn-secondary" onClick={() => void run(() => api.update(id, { status: "new" }))}>Reopen</button>
                    ) : (
                      <button type="button" className="btn-secondary" onClick={() => void run(() => api.update(id, { status: "closed" }))}>Resolve and close</button>
                    )}
                    <button type="button" className="btn-secondary" onClick={() => void run(() => api.update(id, { needsHuman: !ticket.needsHuman }))}>
                      {ticket.needsHuman ? "Clear needs-a-person flag" : "Flag as needs a person"}
                    </button>
                  </div>
                ) : null}
              </div>
              <h1 className="page-title ticket-title" data-testid="ticket-title">{ticket.title}</h1>
              <p className="ticket-meta">
                {formatCreated(ticket.createdAt)}
                {ticket.requesterName ? ` · ${ticket.requesterName}` : ""}
              </p>
            </section>

            <section className="card conversation-card" aria-label="Conversation">
              <h2 className="section-title">Conversation</h2>
              <ul className="thread" data-testid="thread">
                <li className="message">
                  <div className="msg-who">
                    <span className={`avatar-sm ${avatarClass("requester")}`} aria-hidden="true">{(ticket.requesterName || ticket.requesterEmail || "R")[0].toUpperCase()}</span>
                    <b>Requester</b><span>original request</span>
                  </div>
                  {ticket.body || "(no description)"}
                </li>
                {ticket.replies.map((r) => (
                  <li key={r.id} className={`message message-${r.author}`}>
                    <div className="msg-who">
                      <span className={`avatar-sm ${avatarClass(r.author)}`} aria-hidden="true">{AUTHOR_LABEL[r.author][0]}</span>
                      <b>{AUTHOR_LABEL[r.author]}</b><span>{formatStamp(r.createdAt)}</span>
                    </div>
                    {r.body}
                  </li>
                ))}
              </ul>

              {staff ? (
                <div className="composer-tabs" role="group" aria-label="Message type">
                  <button type="button" aria-pressed={composer === "reply"} className={composer === "reply" ? "active" : ""} onClick={() => setComposer("reply")}>Reply to requester</button>
                  <button type="button" aria-pressed={composer === "followup"} className={composer === "followup" ? "active" : ""} onClick={() => setComposer("followup")}>Requester follow-up</button>
                </div>
              ) : (
                <h3 className="composer-title">Add a follow-up</h3>
              )}

              {staff && composer === "reply" ? (
                <form className="reply-form" onSubmit={sendReply}>
                  <label className="field-label" htmlFor="staff-reply">Staff reply</label>
                  <textarea id="staff-reply" aria-label="Reply to the requester" placeholder="Write a reply" value={reply} onChange={(e) => setReply(e.target.value)} />
                  <div className="reply-actions">
                    <span className="reply-hint">Sets the ticket to Answered</span>
                    <button type="submit" className="btn-primary">Send <kbd className="kbd">⌘↵</kbd></button>
                  </div>
                </form>
              ) : (
                <form className="reply-form followup-form" onSubmit={sendFollowUp}>
                  <label className="field-label" htmlFor="requester-followup">Follow-up note</label>
                  <p className="composer-note">For a pasted email or phone note from the requester — not an internal note.</p>
                  {staff || confirmEmail ? null : (
                    <input type="email" aria-label="Your email (the one on this ticket)" placeholder="Your email (the one you submitted this ticket with)" value={followUpEmail} onChange={(e) => setFollowUpEmail(e.target.value)} />
                  )}
                  <textarea id="requester-followup" aria-label="Requester follow-up" placeholder="Paste the requester's follow-up" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
                  <div className="reply-actions">
                    <span className="reply-hint">Reopens answered tickets for a person</span>
                    <button type="submit" className="btn-soft">Add follow-up</button>
                  </div>
                </form>
              )}
            </section>
          </>
        )}
      </div>

      {ticket ? (
        <aside className="ctx-rail" aria-label="Ticket context">
          <section className="rail-card" aria-label="Details">
            <h2 className="section-title">Details</h2>
            <div className="ctx-kv"><span>Status</span><b>{statusLabel(ticket.status)}</b></div>
            <div className="ctx-kv"><span>Priority</span><b>{priorityLabel(ticket.priority)}</b></div>
            <div className="ctx-kv"><span>Category</span><b>{categoryLabel(ticket.category)}</b></div>
            <div className="ctx-kv"><span>Source</span><b>{ticket.source}</b></div>
            {ticket.requesterEmail ? <div className="ctx-kv"><span>Requester</span><b>{ticket.requesterEmail}</b></div> : null}
            {ticket.autoHandled ? <div className="ctx-kv"><span>Auto-handled</span><b>Yes</b></div> : null}

            {staff ? (
              <details className="aux-panel aux-panel-flat" id="edit-ticket" open={editOpen} onToggle={(e) => setEditOpen(e.currentTarget.open)}>
                <summary>Edit ticket</summary>
                <form className="aux-body edit-grid" onSubmit={saveEdit}>
                  <div><label className="field-label" htmlFor="edit-title">Title</label><input id="edit-title" aria-label="Edit title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
                  <div><label className="field-label" htmlFor="edit-body">Description</label><textarea id="edit-body" className="compact-textarea" aria-label="Edit description" value={body} onChange={(e) => setBody(e.target.value)} /></div>
                  <div><label className="field-label" htmlFor="edit-category">Category</label><div className="select-wrap"><select id="edit-category" aria-label="Edit category" value={category} onChange={(e) => setCategory(e.target.value as Category)}>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}</select><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></div></div>
                  <div><label className="field-label" htmlFor="edit-priority">Priority</label><div className="select-wrap"><select id="edit-priority" aria-label="Edit priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p} value={p}>{priorityLabel(p)}</option>)}</select><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></div></div>
                  <div><label className="field-label" htmlFor="edit-status">Status</label><div className="select-wrap"><select id="edit-status" aria-label="Edit status" aria-invalid={editError ? true : undefined} aria-describedby={editError ? "edit-error" : undefined} value={status} onChange={(e) => setStatus(e.target.value as Status)}>{STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></div></div>
                  {editError ? <p className="field-error" id="edit-error">{editError}</p> : null}
                  <div className="aux-actions">
                    <button type="button" className="btn-text" onClick={() => { setTitle(ticket.title); setBody(ticket.body); setStatus(ticket.status); setPriority(ticket.priority); setCategory(ticket.category); setEditOpen(false); }}>Cancel</button>
                    <button type="submit" className="btn-soft">Save changes</button>
                  </div>
                </form>
              </details>
            ) : null}
          </section>

          {staff ? (
            <section className="rail-card" aria-label="Activity">
              <h2 className="section-title">Activity</h2>
              <ul className="activity" data-testid="activity">
                {detail.activity.map((a) => (
                  <li key={a.id}><time>{formatStamp(a.createdAt)}</time>{a.message}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      ) : null}
    </main>
  );
}
