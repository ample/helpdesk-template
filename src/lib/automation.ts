// Pure, deterministic automation logic: no I/O, no clock, no randomness. The same input and the same rules
// always produce the same outcome. issues.ts loads the rules, calls these functions and persists the result.
import type { Category, FaqEntry, FlagRule, Priority, RoutingRule, Ticket } from "./types";

const PRIORITY_RANK: Readonly<Record<Priority, number>> = { low: 0, normal: 1, high: 2 };

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "refund, charge back OR chargeback" -> ["refund", "charge back", "chargeback"] (lowercased, de-duplicated). */
export function splitTerms(list: string): string[] {
  const terms = list.split(/,|\s+OR\s+/i).map((t) => t.trim().toLowerCase()).filter((t) => t !== "");
  return [...new Set(terms)];
}

/** Term matches at a word start, so "refund" matches "refunds" but "ui" does not match "guide". */
export function termMatches(text: string, term: string): boolean {
  return new RegExp(`(?<![a-z0-9])${escapeRegExp(term)}`, "i").test(text);
}

export function ticketText(title: string, body: string): string {
  return `${title}\n${body}`.toLowerCase();
}

export interface RoutingOutcome {
  readonly ruleIds: readonly string[];
  readonly ruleNames: readonly string[];
  readonly category: Category | null;
  readonly priority: Priority | null;
  readonly tags: readonly string[];
}

function ruleMatches(rule: RoutingRule, text: string): boolean {
  if (rule.matchType === "regex") return new RegExp(rule.pattern, "i").test(text);
  return splitTerms(rule.pattern).some((t) => termMatches(text, t));
}

/** Rules apply in (position, caller order). Category = first match; priority = highest among matches; tags = union. */
export function evaluateRouting(text: string, rules: readonly RoutingRule[]): RoutingOutcome {
  const matched = rules
    .filter((r) => r.enabled)
    .map((r, index) => ({ r, index }))
    .sort((a, b) => a.r.position - b.r.position || a.index - b.index)
    .map((x) => x.r)
    .filter((r) => ruleMatches(r, text));
  if (matched.length === 0) return { ruleIds: [], ruleNames: [], category: null, priority: null, tags: [] };
  const priority = matched.reduce<Priority>((best, r) => (PRIORITY_RANK[r.priority] > PRIORITY_RANK[best] ? r.priority : best), "low");
  const tags = [...new Set(matched.flatMap((r) => r.tags))].sort();
  return { ruleIds: matched.map((r) => r.id), ruleNames: matched.map((r) => r.name), category: matched[0].category, priority, tags };
}

export interface FaqOutcome {
  readonly entryId: string;
  readonly question: string;
  readonly answer: string;
  readonly matched: readonly string[];
}

/** Best enabled entry = most distinct keywords found, at least its own threshold; ties go to the earlier entry. */
export function evaluateFaq(text: string, entries: readonly FaqEntry[]): FaqOutcome | null {
  let best: FaqOutcome | null = null;
  for (const entry of entries) {
    if (!entry.enabled) continue;
    const matched = splitTerms(entry.keywords).filter((k) => termMatches(text, k));
    if (matched.length < entry.minMatches) continue;
    if (best === null || matched.length > best.matched.length) {
      best = { entryId: entry.id, question: entry.question, answer: entry.answer, matched };
    }
  }
  return best;
}

export interface FlagOutcome {
  readonly ruleIds: readonly string[];
  readonly reasons: readonly string[];
}

/** keyword/sentiment rules flag at create time. SLA rules are time-based and handled by the SLA sweep. */
export function evaluateFlags(text: string, rules: readonly FlagRule[]): FlagOutcome {
  const ruleIds: string[] = [];
  const reasons: string[] = [];
  for (const rule of rules) {
    if (!rule.enabled || rule.kind === "sla") continue;
    const hit = splitTerms(rule.terms).find((t) => termMatches(text, t));
    if (hit === undefined) continue;
    ruleIds.push(rule.id);
    reasons.push(`rule "${rule.name}" matched "${hit}"`);
  }
  return { ruleIds, reasons };
}

export interface AutomationRules {
  readonly routing: readonly RoutingRule[];
  readonly faq: readonly FaqEntry[];
  readonly flags: readonly FlagRule[];
}

export interface AutomationOutcome {
  readonly routing: RoutingOutcome;
  readonly faq: FaqOutcome | null;
  readonly flag: FlagOutcome;
}

/** Create-time pass in the order the brief fixes: route, then auto-answer, then flag. */
export function evaluateAutomation(title: string, body: string, rules: AutomationRules): AutomationOutcome {
  const text = ticketText(title, body);
  return {
    routing: evaluateRouting(text, rules.routing),
    faq: evaluateFaq(text, rules.faq),
    flag: evaluateFlags(text, rules.flags),
  };
}

export interface FollowUpResult {
  readonly status: Ticket["status"];
  readonly needsHuman: boolean;
  readonly reopened: boolean;
}

/**
 * A requester reply on an answered/closed ticket reopens it (status -> new) and flags it for a person.
 * On an auto-handled ticket the flag is set even if staff had already moved it. Nothing auto-closes a conversation.
 */
export function applyRequesterFollowUp(ticket: Pick<Ticket, "status" | "needsHuman" | "autoHandled">): FollowUpResult {
  const reopened = ticket.status === "answered" || ticket.status === "closed";
  return {
    status: reopened ? "new" : ticket.status,
    needsHuman: reopened || ticket.autoHandled ? true : ticket.needsHuman,
    reopened,
  };
}
