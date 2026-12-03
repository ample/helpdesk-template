"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "../api-client";

export function LoginForm() {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.login(key);
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open the queue.");
      setBusy(false);
    }
  }

  return (
    <>
      <p className="login-subtitle">Enter the shared staff key to open the queue.</p>
      <form className="login-form" onSubmit={submit}>
        <label className="login-label" htmlFor="staff-key">Staff key</label>
        <div className="login-field">
          <input
            id="staff-key"
            className="login-input"
            type={showKey ? "text" : "password"}
            aria-label="Staff key"
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? "staff-key-error" : undefined}
            placeholder="Enter staff key"
            autoComplete="current-password"
            autoFocus
            value={key}
            onChange={(e) => { setKey(e.target.value); if (error) setError(""); }}
          />
          <button
            type="button"
            className="login-toggle"
            aria-label={showKey ? "Hide key" : "Show key"}
            onClick={() => setShowKey((v) => !v)}
          >
            {showKey ? (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M3 3l18 18M10.6 10.7a2 2 0 002.8 2.8M9.9 5.2A10.5 10.5 0 0112 5c6.5 0 10 6 10 6a17 17 0 01-2.2 2.8M6.3 6.3A17 17 0 002 11s3.5 6 10 6a10 10 0 003.3-.5" />
              </svg>
            ) : (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" /><circle cx="12" cy="12" r="2.5" />
              </svg>
            )}
          </button>
        </div>
        {error ? (
          <p role="alert" id="staff-key-error" className="login-error">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 8v5M12 17h.01" /></svg>
            {error}
          </p>
        ) : null}
        <button type="submit" className="login-submit" disabled={busy || key === ""}>
          {busy ? "Opening queue…" : "Open queue"}
        </button>
      </form>
      <p className="login-helper">
        Customers can <Link href="/tickets/new">submit a ticket</Link> without signing in.
      </p>
    </>
  );
}
