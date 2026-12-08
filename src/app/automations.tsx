"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type RuleBody, type RuleKind } from "./api-client";
import { useLiveSync } from "./live-sync";
import { CATEGORIES, PRIORITIES, type FaqEntry, type FlagRule, type RoutingRule } from "@/lib/types";

type Values = Readonly<Record<string, string>>;
interface Field { readonly key: string; readonly label: string; readonly kind: "text" | "area" | "number" | "select"; readonly options?: readonly string[] }

interface Section<T extends { id: string; enabled: boolean; hits: number }> {
  readonly kind: RuleKind;
  readonly listKey: string;
  readonly title: string;
  readonly help: string;
  readonly fields: readonly Field[];
  readonly name: (r: T) => string;
  readonly detail: (r: T) => string;
  readonly toValues: (r: T) => Values;
  readonly toBody: (v: Values) => RuleBody;
  readonly blank: Values;
}

const csv = (s: string): string[] => s.split(",").map((t) => t.trim()).filter((t) => t !== "");

const ROUTING: Section<RoutingRule> = {
  kind: "routing-rules", listKey: "rules", title: "Routing rules",
  help: "Keyword (comma or OR separated) or regex, matched against title and body on ticket creation. First match sets the category; highest priority wins; tags are merged.",
  fields: [
    { key: "name", label: "Name", kind: "text" },
    { key: "matchType", label: "Match type", kind: "select", options: ["keyword", "regex"] },
    { key: "pattern", label: "Pattern", kind: "text" },
    { key: "category", label: "Category", kind: "select", options: CATEGORIES },
    { key: "priority", label: "Priority", kind: "select", options: PRIORITIES },
    { key: "tags", label: "Tags (comma separated)", kind: "text" },
  ],
  name: (r) => r.name,
  detail: (r) => `${r.matchType}: ${r.pattern} → ${r.category}, ${r.priority}${r.tags.length ? `, tags ${r.tags.join(", ")}` : ""}`,
  toValues: (r) => ({ name: r.name, matchType: r.matchType, pattern: r.pattern, category: r.category, priority: r.priority, tags: r.tags.join(", ") }),
  toBody: (v) => ({ name: v.name, matchType: v.matchType, pattern: v.pattern, category: v.category, priority: v.priority, tags: csv(v.tags) }),
  blank: { name: "", matchType: "keyword", pattern: "", category: "other", priority: "normal", tags: "" },
};

const FAQ: Section<FaqEntry> = {
  kind: "faq-entries", listKey: "entries", title: "FAQ auto-answers",
  help: "When at least the threshold number of keywords appear in a new ticket, the answer is posted automatically and the ticket is marked auto-handled.",
  fields: [
    { key: "question", label: "Question", kind: "text" },
    { key: "answer", label: "Answer", kind: "area" },
    { key: "keywords", label: "Keywords (comma separated)", kind: "text" },
    { key: "minMatches", label: "Match threshold", kind: "number" },
  ],
  name: (r) => r.question,
  detail: (r) => `keywords: ${r.keywords} (needs ${r.minMatches})`,
  toValues: (r) => ({ question: r.question, answer: r.answer, keywords: r.keywords, minMatches: String(r.minMatches) }),
  toBody: (v) => ({ question: v.question, answer: v.answer, keywords: v.keywords, minMatches: Number(v.minMatches) }),
  blank: { question: "", answer: "", keywords: "", minMatches: "2" },
};

const FLAGS: Section<FlagRule> = {
  kind: "flag-rules", listKey: "rules", title: "Human-flag rules",
  help: "Keyword and sentiment rules flag new tickets as needing a person. The SLA rule flags tickets with no staff reply after the window.",
  fields: [
    { key: "name", label: "Name", kind: "text" },
    { key: "kind", label: "Kind", kind: "select", options: ["keyword", "sentiment", "sla"] },
    { key: "terms", label: "Keywords (comma separated)", kind: "text" },
    { key: "slaHours", label: "SLA hours", kind: "number" },
  ],
  name: (r) => r.name,
  detail: (r) => (r.kind === "sla" ? `no reply within ${r.slaHours}h` : `${r.kind}: ${r.terms}`),
  toValues: (r) => ({ name: r.name, kind: r.kind, terms: r.terms, slaHours: String(r.slaHours) }),
  toBody: (v) => ({ name: v.name, kind: v.kind, terms: v.terms, slaHours: Number(v.slaHours) }),
  blank: { name: "", kind: "keyword", terms: "", slaHours: "24" },
};

function RuleForm({ section, initial, submitLabel, onSubmit, onCancel }: {
  section: Section<never>; initial: Values; submitLabel: string; onSubmit: (v: Values) => void; onCancel?: () => void;
}) {
  const [values, setValues] = useState<Values>(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(values);
  };
  return (
    <form className="edit-form" onSubmit={submit}>
      <div className="field-row">
        {section.fields.map((f) => (
          <label key={f.key} className="field-label">
            {f.label}
            {f.kind === "select" ? (
              <select aria-label={f.label} value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : f.kind === "area" ? (
              <textarea aria-label={f.label} value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            ) : (
              <input aria-label={f.label} type="text" inputMode={f.kind === "number" ? "numeric" : undefined} value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            )}
          </label>
        ))}
      </div>
      <div className="actions">
        <button type="submit" className="btn-primary">{submitLabel}</button>
        {onCancel ? <button type="button" onClick={onCancel}>Cancel</button> : null}
      </div>
    </form>
  );
}

function RuleSection<T extends { id: string; enabled: boolean; hits: number }>({ section, onError }: { section: Section<T>; onError: (m: string) => void }) {
  const [items, setItems] = useState<readonly T[]>([]);
  const { version: liveVersion } = useLiveSync();
  const [editing, setEditing] = useState("");

  const load = useCallback(async () => {
    try {
      setItems(await api.rules<T>(section.kind, section.listKey));
      onError("");
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not load automations.");
    }
  }, [section.kind, section.listKey, onError]);

  useEffect(() => {
    void load();
  }, [load, liveVersion]);

  async function run(action: () => Promise<unknown>, afterOk?: () => void) {
    try {
      await action();
      afterOk?.();
      await load();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }

  return (
    <section className="detail-section" aria-label={section.title} data-testid={`section-${section.kind}`}>
      <h2 className="section-title">{section.title}</h2>
      <p className="muted">{section.help}</p>
      <ul className="rule-table">
        {items.map((r) => (
          <li key={r.id} className="card" data-testid="rule">
            <div className="rule-summary">
              <strong>{section.name(r)}</strong>
              <em className={`badge ${r.enabled ? "badge-answered" : "badge-closed"}`}>{r.enabled ? "Enabled" : "Disabled"}</em>
              <span className="rule-hits" data-testid="rule-hits">{r.hits} hit{r.hits === 1 ? "" : "s"}</span>
            </div>
            <p className="rule-detail">{section.detail(r)}</p>
            {editing === r.id ? (
              <RuleForm section={section as Section<never>} initial={section.toValues(r)} submitLabel="Save" onCancel={() => setEditing("")}
                onSubmit={(v) => void run(() => api.updateRule(section.kind, r.id, section.toBody(v)), () => setEditing(""))} />
            ) : (
              <div className="actions">
                <button type="button" onClick={() => setEditing(r.id)}>Edit</button>
                <button type="button" onClick={() => void run(() => api.updateRule(section.kind, r.id, { enabled: !r.enabled }))}>{r.enabled ? "Disable" : "Enable"}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <details>
        <summary>Add {section.title.toLowerCase()}</summary>
        <RuleForm section={section as Section<never>} initial={section.blank} submitLabel="Add" onSubmit={(v) => void run(() => api.createRule(section.kind, section.toBody(v)))} />
      </details>
    </section>
  );
}

export function Automations() {
  const [error, setError] = useState("");
  return (
    <main className="page page-wide">
      <h1 className="page-title">Automations</h1>
      {error ? <p role="alert" className="error-banner">{error}</p> : null}
      <RuleSection section={ROUTING} onError={setError} />
      <RuleSection section={FAQ} onError={setError} />
      <RuleSection section={FLAGS} onError={setError} />
    </main>
  );
}
