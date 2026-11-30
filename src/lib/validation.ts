// Pure request parsing/validation. Validators return a result; they never throw (CV-11).
import { splitTerms } from "./automation";
import {
  CATEGORIES, FLAG_KINDS, MATCH_TYPES, PRIORITIES, REPLY_AUTHORS, SOURCES, STATUSES,
  type Category, type FlagKind, type MatchType, type Priority, type ReplyAuthor, type Source, type Status,
} from "./types";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Parsed<T> => ({ ok: true, value });
const fail = <T,>(error: string): Parsed<T> => ({ ok: false, error });

export const TITLE_MAX = 200;
export const BODY_MAX = 10_000;
export const NAME_MAX = 200;
export const EMAIL_MAX = 254;
export const TAG_MAX = 40;
export const TAGS_MAX_COUNT = 10;
export const RULE_TEXT_MAX = 500;
export const ANSWER_MAX = 5_000;
export const SLA_HOURS_MAX = 24 * 90;
export const MIN_MATCHES_MAX = 20;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Escapes LIKE metacharacters so user input matches literally (the SQL carries ESCAPE '\\'). */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, "\\$&");

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

function text(raw: Record<string, unknown>, key: string, label: string, max: number, required: boolean, trim: boolean): Parsed<string | undefined> {
  const v = raw[key];
  if (v === undefined) return required ? fail(`${label} is required.`) : ok(undefined);
  if (v === null && !required) return ok("");
  if (typeof v !== "string") return fail(`${label} must be text.`);
  const value = trim ? v.trim() : v;
  if (required && value.trim() === "") return fail(`${label} is required.`);
  if (value.length > max) return fail(`${label} must be ${max.toLocaleString("en-US")} characters or fewer.`);
  return ok(value);
}

function email(raw: Record<string, unknown>): Parsed<string | undefined> {
  const t = text(raw, "requesterEmail", "Email", EMAIL_MAX, false, true);
  if (!t.ok || !t.value) return t;
  return EMAIL_RE.test(t.value) ? t : fail("Email must look like name@example.com.");
}

function tags(v: unknown): Parsed<string[] | undefined> {
  if (v === undefined) return ok(undefined);
  if (v === null) return ok([]);
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : null;
  if (list === null || list.some((t) => typeof t !== "string")) return fail("Tags must be a list of text values.");
  const clean = [...new Set((list as string[]).map((t) => t.trim()).filter((t) => t !== ""))];
  if (clean.length > TAGS_MAX_COUNT) return fail(`Use at most ${TAGS_MAX_COUNT} tags.`);
  if (clean.some((t) => t.length > TAG_MAX)) return fail(`Each tag must be ${TAG_MAX} characters or fewer.`);
  return ok(clean);
}

function bool(raw: Record<string, unknown>, key: string, label: string): Parsed<boolean | undefined> {
  const v = raw[key];
  if (v === undefined) return ok(undefined);
  return typeof v === "boolean" ? ok(v) : fail(`${label} must be true or false.`);
}

// ---------- tickets ----------

export interface NewTicket {
  readonly title: string;
  readonly body: string;
  readonly requesterName: string;
  readonly requesterEmail: string;
  readonly source: Source;
}

/** Only these fields are accepted from clients; category/priority/tags/status are the automations' job. */
export function parseCreateTicket(raw: unknown): Parsed<NewTicket> {
  if (!isObject(raw)) return fail("Request body must be a JSON object.");
  const title = text(raw, "title", "Title", TITLE_MAX, true, true);
  if (!title.ok) return title;
  const body = text(raw, "body", "Description", BODY_MAX, false, false);
  if (!body.ok) return body;
  const name = text(raw, "requesterName", "Name", NAME_MAX, false, true);
  if (!name.ok) return name;
  const mail = email(raw);
  if (!mail.ok) return mail;
  const source = raw.source ?? "web";
  if (!oneOf(SOURCES, source)) return fail("Source must be web, email or api.");
  return ok({ title: title.value ?? "", body: body.value ?? "", requesterName: name.value ?? "", requesterEmail: mail.value ?? "", source });
}

export interface TicketPatch {
  readonly title?: string;
  readonly body?: string;
  readonly category?: Category;
  readonly priority?: Priority;
  readonly status?: Status;
  readonly needsHuman?: boolean;
  readonly tags?: string[];
}

export function parseUpdateTicket(raw: unknown): Parsed<TicketPatch> {
  if (!isObject(raw)) return fail("Request body must be a JSON object.");
  const patch: { -readonly [K in keyof TicketPatch]: TicketPatch[K] } = {};
  if (raw.title !== undefined) {
    const t = text(raw, "title", "Title", TITLE_MAX, true, true);
    if (!t.ok) return t;
    patch.title = t.value;
  }
  if (raw.body !== undefined) {
    const b = text(raw, "body", "Description", BODY_MAX, false, false);
    if (!b.ok) return b;
    patch.body = b.value;
  }
  if (raw.category !== undefined) {
    if (!oneOf(CATEGORIES, raw.category)) return fail(`Category must be one of: ${CATEGORIES.join(", ")}.`);
    patch.category = raw.category;
  }
  if (raw.priority !== undefined) {
    if (!oneOf(PRIORITIES, raw.priority)) return fail(`Priority must be one of: ${PRIORITIES.join(", ")}.`);
    patch.priority = raw.priority;
  }
  if (raw.status !== undefined) {
    if (!oneOf(STATUSES, raw.status)) return fail(`Status must be one of: ${STATUSES.join(", ")}.`);
    patch.status = raw.status;
  }
  const nh = bool(raw, "needsHuman", "needsHuman");
  if (!nh.ok) return nh;
  if (nh.value !== undefined) patch.needsHuman = nh.value;
  if (raw.tags !== undefined) {
    const t = tags(raw.tags);
    if (!t.ok) return t;
    patch.tags = t.value;
  }
  if (Object.keys(patch).length === 0) return fail("Nothing to update: send at least one of title, body, category, priority, status, needsHuman or tags.");
  return ok(patch);
}

export interface TicketFilter {
  readonly status: Status | null;
  readonly category: Category | null;
  readonly needsHuman: boolean | null;
  readonly autoHandled: boolean | null;
  readonly query: string;
}

function filterBool(v: string | null, label: string): Parsed<boolean | null> {
  if (v === null || v === "") return ok(null);
  if (v === "true") return ok(true);
  if (v === "false") return ok(false);
  return fail(`${label} filter must be true or false.`);
}

export function parseTicketFilter(params: URLSearchParams): Parsed<TicketFilter> {
  const status = params.get("status");
  if (status && !oneOf(STATUSES, status)) return fail(`Status filter must be one of: ${STATUSES.join(", ")}.`);
  const category = params.get("category");
  if (category && !oneOf(CATEGORIES, category)) return fail(`Category filter must be one of: ${CATEGORIES.join(", ")}.`);
  const nh = filterBool(params.get("needsHuman"), "needsHuman");
  if (!nh.ok) return nh;
  const ah = filterBool(params.get("autoHandled"), "autoHandled");
  if (!ah.ok) return ah;
  return ok({
    status: status ? (status as Status) : null,
    category: category ? (category as Category) : null,
    needsHuman: nh.value,
    autoHandled: ah.value,
    query: (params.get("q") ?? "").trim(),
  });
}

export interface NewReply {
  readonly author: Exclude<ReplyAuthor, "automation">;
  readonly body: string;
}

export function parseReply(raw: unknown): Parsed<NewReply> {
  if (!isObject(raw)) return fail("Request body must be a JSON object.");
  const author = raw.author ?? "staff";
  if (author !== "staff" && author !== "requester") return fail("Author must be staff or requester.");
  const body = text(raw, "body", "Reply", BODY_MAX, true, true);
  if (!body.ok) return body;
  return ok({ author, body: body.value ?? "" });
}

// ---------- config tables ----------

function checkRegex(pattern: string): string | null {
  try {
    new RegExp(pattern, "i");
    return null;
  } catch {
    return "Pattern is not a valid regular expression.";
  }
}

function intField(raw: Record<string, unknown>, key: string, label: string, min: number, max: number): Parsed<number | undefined> {
  const v = raw[key];
  if (v === undefined) return ok(undefined);
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return fail(`${label} must be a whole number from ${min} to ${max}.`);
  return ok(v);
}

export interface RoutingRuleInput {
  readonly name: string; readonly matchType: MatchType; readonly pattern: string;
  readonly category: Category; readonly priority: Priority; readonly tags: string[]; readonly enabled?: boolean;
}
export type RoutingRulePatch = Partial<RoutingRuleInput>;

function routingFields(raw: Record<string, unknown>, partial: boolean): Parsed<RoutingRulePatch> {
  const out: { -readonly [K in keyof RoutingRuleInput]?: RoutingRuleInput[K] } = {};
  const name = text(raw, "name", "Name", RULE_TEXT_MAX, !partial, true);
  if (!name.ok) return name;
  if (name.value !== undefined) out.name = name.value;
  const pattern = text(raw, "pattern", "Pattern", RULE_TEXT_MAX, !partial, true);
  if (!pattern.ok) return pattern;
  if (pattern.value !== undefined) out.pattern = pattern.value;
  const mt = raw.matchType ?? (partial ? undefined : "keyword");
  if (mt !== undefined) {
    if (!oneOf(MATCH_TYPES, mt)) return fail("Match type must be keyword or regex.");
    out.matchType = mt;
  }
  const cat = raw.category ?? (partial ? undefined : "other");
  if (cat !== undefined) {
    if (!oneOf(CATEGORIES, cat)) return fail(`Category must be one of: ${CATEGORIES.join(", ")}.`);
    out.category = cat;
  }
  const pri = raw.priority ?? (partial ? undefined : "normal");
  if (pri !== undefined) {
    if (!oneOf(PRIORITIES, pri)) return fail(`Priority must be one of: ${PRIORITIES.join(", ")}.`);
    out.priority = pri;
  }
  const t = tags(raw.tags ?? (partial ? undefined : []));
  if (!t.ok) return t;
  if (t.value !== undefined) out.tags = t.value;
  const en = bool(raw, "enabled", "Enabled");
  if (!en.ok) return en;
  if (en.value !== undefined) out.enabled = en.value;
  return ok(out);
}

export function parseRoutingRule(raw: unknown, partial: boolean): Parsed<RoutingRulePatch> {
  if (!isObject(raw)) return fail("Request body must be a JSON object.");
  const parsed = routingFields(raw, partial);
  if (!parsed.ok) return parsed;
  const v = parsed.value;
  if (partial && Object.keys(v).length === 0) return fail("Nothing to update.");
  if (v.pattern !== undefined && v.matchType === undefined) return fail("Send matchType together with pattern.");
  if (v.pattern !== undefined && v.matchType === "regex") {
    const bad = checkRegex(v.pattern);
    if (bad) return fail(bad);
  }
  if (v.pattern !== undefined && v.matchType === "keyword" && splitTerms(v.pattern).length === 0) return fail("Pattern needs at least one keyword.");
  return ok(v);
}

export interface FaqInput { readonly question: string; readonly answer: string; readonly keywords: string; readonly minMatches: number; readonly enabled?: boolean }
export type FaqPatch = Partial<FaqInput>;

export function parseFaq(raw: unknown, partial: boolean): Parsed<FaqPatch> {
  if (!isObject(raw)) return fail("Request body must be a JSON object.");
  const out: { -readonly [K in keyof FaqInput]?: FaqInput[K] } = {};
  const q = text(raw, "question", "Question", RULE_TEXT_MAX, !partial, true);
  if (!q.ok) return q;
  if (q.value !== undefined) out.question = q.value;
  const a = text(raw, "answer", "Answer", ANSWER_MAX, !partial, true);
  if (!a.ok) return a;
  if (a.value !== undefined) out.answer = a.value;
  const k = text(raw, "keywords", "Keywords", RULE_TEXT_MAX, !partial, true);
  if (!k.ok) return k;
  if (k.value !== undefined) {
    if (splitTerms(k.value).length === 0) return fail("Keywords needs at least one keyword.");
    out.keywords = k.value;
  }
  const m = intField(raw, "minMatches", "Match threshold", 1, MIN_MATCHES_MAX);
  if (!m.ok) return m;
  if (m.value !== undefined) out.minMatches = m.value;
  else if (!partial) out.minMatches = 2;
  const en = bool(raw, "enabled", "Enabled");
  if (!en.ok) return en;
  if (en.value !== undefined) out.enabled = en.value;
  if (partial && Object.keys(out).length === 0) return fail("Nothing to update.");
  return ok(out);
}

export interface FlagInput { readonly name: string; readonly kind: FlagKind; readonly terms: string; readonly slaHours: number; readonly enabled?: boolean }
export type FlagPatch = Partial<FlagInput>;

export function parseFlagRule(raw: unknown, partial: boolean): Parsed<FlagPatch> {
  if (!isObject(raw)) return fail("Request body must be a JSON object.");
  const out: { -readonly [K in keyof FlagInput]?: FlagInput[K] } = {};
  const name = text(raw, "name", "Name", RULE_TEXT_MAX, !partial, true);
  if (!name.ok) return name;
  if (name.value !== undefined) out.name = name.value;
  if (raw.kind !== undefined || !partial) {
    if (!oneOf(FLAG_KINDS, raw.kind)) return fail("Kind must be keyword, sentiment or sla.");
    out.kind = raw.kind;
  }
  const terms = text(raw, "terms", "Keywords", RULE_TEXT_MAX, false, true);
  if (!terms.ok) return terms;
  if (terms.value !== undefined) out.terms = terms.value;
  else if (!partial) out.terms = "";
  const hours = intField(raw, "slaHours", "SLA hours", 1, SLA_HOURS_MAX);
  if (!hours.ok) return hours;
  if (hours.value !== undefined) out.slaHours = hours.value;
  else if (!partial) out.slaHours = 24;
  const en = bool(raw, "enabled", "Enabled");
  if (!en.ok) return en;
  if (en.value !== undefined) out.enabled = en.value;
  if (!partial && out.kind !== "sla" && splitTerms(out.terms ?? "").length === 0) return fail("Keyword and sentiment rules need at least one keyword.");
  if (partial && out.terms !== undefined && out.kind !== "sla" && raw.kind !== undefined && splitTerms(out.terms).length === 0) return fail("Keyword and sentiment rules need at least one keyword.");
  if (partial && Object.keys(out).length === 0) return fail("Nothing to update.");
  return ok(out);
}

// ---------- import (restores an export file) ----------

export interface ImportReply { readonly id: string; readonly author: ReplyAuthor; readonly body: string; readonly createdAt: string }
export interface ImportTicket {
  readonly id: string; readonly title: string; readonly body: string; readonly requesterName: string; readonly requesterEmail: string;
  readonly source: Source; readonly status: Status; readonly category: Category; readonly priority: Priority; readonly tags: string[];
  readonly needsHuman: boolean; readonly autoHandled: boolean; readonly firstRespondedAt: number | "";
  readonly createdAt: string; readonly updatedAt: string; readonly replies: ImportReply[];
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(new Date(v).getTime());

export function parseImport(raw: unknown): Parsed<ImportTicket[]> {
  if (!Array.isArray(raw)) return fail("Import file must be a JSON array of tickets.");
  const out: ImportTicket[] = [];
  for (const [i, r] of raw.entries()) {
    const at = `Record ${i + 1}`;
    if (!isObject(r)) return fail(`${at} must be an object.`);
    if (typeof r.id !== "string" || !UUID.test(r.id)) return fail(`${at}: id must be a UUID.`);
    const created = parseCreateTicket(r);
    if (!created.ok) return fail(`${at}: ${created.error}`);
    if (!oneOf(STATUSES, r.status)) return fail(`${at}: invalid status.`);
    if (!oneOf(CATEGORIES, r.category)) return fail(`${at}: invalid category.`);
    if (!oneOf(PRIORITIES, r.priority)) return fail(`${at}: invalid priority.`);
    const t = tags(r.tags);
    if (!t.ok) return fail(`${at}: ${t.error}`);
    if (typeof r.needsHuman !== "boolean" || typeof r.autoHandled !== "boolean") return fail(`${at}: needsHuman and autoHandled must be booleans.`);
    if (!(r.firstRespondedAt === "" || (typeof r.firstRespondedAt === "number" && Number.isFinite(r.firstRespondedAt)))) return fail(`${at}: firstRespondedAt must be a number or "".`);
    if (!isIso(r.createdAt) || !isIso(r.updatedAt)) return fail(`${at}: createdAt and updatedAt must be ISO timestamps.`);
    const repliesRaw = r.replies ?? [];
    if (!Array.isArray(repliesRaw)) return fail(`${at}: replies must be a list.`);
    const replies: ImportReply[] = [];
    for (const rep of repliesRaw) {
      if (!isObject(rep) || typeof rep.id !== "string" || !UUID.test(rep.id) || !oneOf(REPLY_AUTHORS, rep.author) || typeof rep.body !== "string" || !isIso(rep.createdAt)) {
        return fail(`${at}: a reply is malformed.`);
      }
      replies.push({ id: rep.id, author: rep.author, body: rep.body, createdAt: rep.createdAt });
    }
    out.push({
      id: r.id, ...created.value, status: r.status, category: r.category, priority: r.priority, tags: t.value ?? [],
      needsHuman: r.needsHuman, autoHandled: r.autoHandled, firstRespondedAt: r.firstRespondedAt as number | "",
      createdAt: r.createdAt, updatedAt: r.updatedAt, replies,
    });
  }
  return ok(out);
}

// ---------- create wrappers: required fields are guaranteed present by the non-partial parse ----------

export function parseNewRoutingRule(raw: unknown): Parsed<RoutingRuleInput> {
  const p = parseRoutingRule(raw, false);
  if (!p.ok) return p;
  const { name, matchType, pattern, category, priority, tags: t } = p.value;
  if (name === undefined || matchType === undefined || pattern === undefined || category === undefined || priority === undefined || t === undefined) return fail("Rule is incomplete.");
  return ok({ name, matchType, pattern, category, priority, tags: t, enabled: p.value.enabled });
}

export function parseNewFaq(raw: unknown): Parsed<FaqInput> {
  const p = parseFaq(raw, false);
  if (!p.ok) return p;
  const { question, answer, keywords, minMatches } = p.value;
  if (question === undefined || answer === undefined || keywords === undefined || minMatches === undefined) return fail("FAQ entry is incomplete.");
  return ok({ question, answer, keywords, minMatches, enabled: p.value.enabled });
}

export function parseNewFlagRule(raw: unknown): Parsed<FlagInput> {
  const p = parseFlagRule(raw, false);
  if (!p.ok) return p;
  const { name, kind, terms, slaHours } = p.value;
  if (name === undefined || kind === undefined || terms === undefined || slaHours === undefined) return fail("Flag rule is incomplete.");
  return ok({ name, kind, terms, slaHours, enabled: p.value.enabled });
}
