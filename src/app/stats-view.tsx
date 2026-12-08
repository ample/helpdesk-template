"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api-client";
import { useLiveSync } from "./live-sync";
import { formatDuration } from "@/lib/format";
import type { Stats } from "@/lib/types";

type HitRow = Stats["routingRules"][number];

function HitTable({ title, rows }: { title: string; rows: readonly HitRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.hits));
  return (
    <section className="card stat-card" aria-label={title}>
      <h2 className="section-title">{title}</h2>
      <ul className="hit-list">
        {rows.map((r) => (
          <li key={r.id} className="hit-row">
            <span className={r.enabled ? "hit-name" : "hit-name muted"}>{r.name}{r.enabled ? "" : " (disabled)"}</span>
            <progress className="hit-bar" max={max} value={r.hits} aria-label={`${r.name} hits`} />
            <strong className="hit-count">{r.hits}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StatsView({ compact = false }: { compact?: boolean }) {
  const { version: liveVersion } = useLiveSync();
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setStats(await api.stats());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load stats.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, liveVersion]);

  return (
    <>
      {error ? <p role="alert" className="error-banner">{error}</p> : null}
      {stats ? (
        <>
          {compact ? (
            <div className="kpis" data-testid="stats-strip">
              <div className="kpi"><div className="k-label">Open tickets</div><div className="k-value" data-testid="stat-open">{stats.openTickets}</div></div>
              <div className="kpi"><div className="k-label">Median first response</div><div className="k-value" data-testid="stat-median">{stats.respondedCount ? formatDuration(stats.medianFirstResponseSeconds) : "n/a"}</div></div>
              <div className="kpi"><div className="k-label">Auto-handled</div><div className="k-value" data-testid="stat-auto">{stats.autoHandledPercent}<span className="k-unit">%</span></div></div>
              <div className="kpi"><div className="k-label">Need a person</div><div className="k-value" data-testid="stat-needs">{stats.needsHumanCount}</div></div>
            </div>
          ) : (
            <div className="stat-strip" data-testid="stats-strip">
              <div className="stat"><strong data-testid="stat-open">{stats.openTickets}</strong><span>Open tickets</span></div>
              <div className="stat"><strong data-testid="stat-median">{stats.respondedCount ? formatDuration(stats.medianFirstResponseSeconds) : "n/a"}</strong><span>Median first response</span></div>
              <div className="stat"><strong data-testid="stat-auto">{stats.autoHandledPercent}%</strong><span>Auto-handled ({stats.autoHandledCount} of {stats.totalTickets}){stats.autoHandledPercent > 0 ? <span className="up"> ▲ {stats.autoHandledPercent}%</span> : null}</span></div>
              <div className="stat"><strong data-testid="stat-needs">{stats.needsHumanCount}</strong><span>Need a person</span></div>
            </div>
          )}
          {compact ? null : (
            <>
              <section className="card stat-card" aria-label="Tickets by status">
                <h2 className="section-title">Tickets by status</h2>
                <ul className="hit-list">
                  {["new", "in_progress", "answered", "closed"].map((s) => (
                    <li key={s} className="hit-row">
                      <span className="hit-name">{s === "in_progress" ? "In progress" : s[0].toUpperCase() + s.slice(1)}</span>
                      <progress className="hit-bar" max={Math.max(1, stats.totalTickets)} value={stats.byStatus[s] ?? 0} aria-label={`${s} tickets`} />
                      <strong className="hit-count">{stats.byStatus[s] ?? 0}</strong>
                    </li>
                  ))}
                </ul>
              </section>
              <HitTable title="Routing rule hits" rows={stats.routingRules} />
              <HitTable title="FAQ auto-answer hits" rows={stats.faqEntries} />
              <HitTable title="Flag rule hits" rows={stats.flagRules} />
              <p className="status-msg">
                Median first response counts the time to the first <em>staff</em> reply ({stats.respondedCount} ticket{stats.respondedCount === 1 ? "" : "s"} so far); automatic FAQ replies are not counted.
              </p>
            </>
          )}
        </>
      ) : error ? null : (
        <p className="status-msg">Loading stats…</p>
      )}
    </>
  );
}
