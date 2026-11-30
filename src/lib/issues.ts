// THE data-access module (file name fixed by the blueprint for every app): ALL SQL lives here, parameterized only.
// Entity-specific content: tickets, replies, activity, and the three automation config tables.
import type { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";
import {
  applyRequesterFollowUp, evaluateAutomation, evaluateRouting, ticketText,
  type AutomationRules, type RoutingOutcome,
} from "./automation";
import { getPool } from "./db";
import type {
  ActivityEntry, AutomationReport, Category, FaqEntry, FlagRule, Priority, Reply, RoutingRule, Stats, Ticket, TicketDetail,
} from "./types";
import {
  escapeLike, type FaqInput, type FaqPatch, type FlagInput, type FlagPatch, type ImportTicket, type NewReply, type NewTicket,
  type RoutingRuleInput, type RoutingRulePatch, type TicketFilter, type TicketPatch,
} from "./validation";

interface Db {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
}

const TICKET_COLUMNS =
  "id, title, body, requester_name, requester_email, source, status, category, priority, tags, needs_human, auto_handled, first_responded_at, created_at, updated_at";
const REPLY_COLUMNS = "id, ticket_id, author, body, created_at";
const ACTIVITY_COLUMNS = "id, kind, message, created_at";
const ROUTING_COLUMNS = "id, name, match_type, pattern, category, priority, tags, position, enabled, hits";
const FAQ_COLUMNS = "id, question, answer, keywords, min_matches, enabled, hits";
const FLAG_COLUMNS = "id, name, kind, terms, sla_hours, enabled, hits";

// ---------- row mappers (optional text is never null: CV-27) ----------

interface TicketRow {
  id: string; title: string; body: string; requester_name: string; requester_email: string; source: Ticket["source"];
  status: Ticket["status"]; category: Category; priority: Priority; tags: string[]; needs_human: boolean; auto_handled: boolean;
  first_responded_at: Date | null; created_at: Date; updated_at: Date;
}
interface ReplyRow { id: string; ticket_id: string; author: Reply["author"]; body: string; created_at: Date }
interface ActivityRow { id: string; kind: ActivityEntry["kind"]; message: string; created_at: Date }

const toReply = (r: ReplyRow): Reply => ({ id: r.id, ticketId: r.ticket_id, author: r.author, body: r.body, createdAt: r.created_at.toISOString() });

const toTicket = (r: TicketRow, replies: readonly Reply[]): Ticket => ({
  id: r.id, title: r.title, body: r.body, requesterName: r.requester_name, requesterEmail: r.requester_email, source: r.source,
  status: r.status, category: r.category, priority: r.priority, tags: r.tags, needsHuman: r.needs_human, autoHandled: r.auto_handled,
  firstRespondedAt: r.first_responded_at ? r.first_responded_at.getTime() : "",
  createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(), replies,
});

async function withReplies(db: Db, rows: readonly TicketRow[]): Promise<Ticket[]> {
  if (rows.length === 0) return [];
  const { rows: replyRows } = await db.query<ReplyRow>(
    `SELECT ${REPLY_COLUMNS} FROM replies WHERE ticket_id = ANY($1::uuid[]) ORDER BY seq`,
    [rows.map((r) => r.id)],
  );
  const byTicket = new Map<string, Reply[]>();
  for (const rr of replyRows) byTicket.set(rr.ticket_id, [...(byTicket.get(rr.ticket_id) ?? []), toReply(rr)]);
  return rows.map((r) => toTicket(r, byTicket.get(r.id) ?? []));
}

async function transaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function logActivity(db: Db, ticketId: string, kind: ActivityEntry["kind"], message: string): Promise<void> {
  await db.query("INSERT INTO ticket_activity (ticket_id, kind, message) VALUES ($1, $2, $3)", [ticketId, kind, message]);
}

// ---------- automation config (read side) ----------

interface RoutingRow { id: string; name: string; match_type: RoutingRule["matchType"]; pattern: string; category: Category; priority: Priority; tags: string[]; position: number; enabled: boolean; hits: number }
interface FaqRow { id: string; question: string; answer: string; keywords: string; min_matches: number; enabled: boolean; hits: number }
interface FlagRow { id: string; name: string; kind: FlagRule["kind"]; terms: string; sla_hours: number; enabled: boolean; hits: number }

const toRouting = (r: RoutingRow): RoutingRule => ({ id: r.id, name: r.name, matchType: r.match_type, pattern: r.pattern, category: r.category, priority: r.priority, tags: r.tags, position: r.position, enabled: r.enabled, hits: r.hits });
const toFaq = (r: FaqRow): FaqEntry => ({ id: r.id, question: r.question, answer: r.answer, keywords: r.keywords, minMatches: r.min_matches, enabled: r.enabled, hits: r.hits });
const toFlag = (r: FlagRow): FlagRule => ({ id: r.id, name: r.name, kind: r.kind, terms: r.terms, slaHours: r.sla_hours, enabled: r.enabled, hits: r.hits });

export async function listRoutingRules(db: Db = getPool()): Promise<RoutingRule[]> {
  const { rows } = await db.query<RoutingRow>(`SELECT ${ROUTING_COLUMNS} FROM routing_rules ORDER BY position, seq`);
  return rows.map(toRouting);
}
export async function listFaqEntries(db: Db = getPool()): Promise<FaqEntry[]> {
  const { rows } = await db.query<FaqRow>(`SELECT ${FAQ_COLUMNS} FROM faq_entries ORDER BY seq`);
  return rows.map(toFaq);
}
export async function listFlagRules(db: Db = getPool()): Promise<FlagRule[]> {
  const { rows } = await db.query<FlagRow>(`SELECT ${FLAG_COLUMNS} FROM flag_rules ORDER BY seq`);
  return rows.map(toFlag);
}

async function loadRules(db: Db): Promise<AutomationRules> {
  // Sequential on purpose: `db` may be a single transaction client, which cannot run queries concurrently.
  const routing = await listRoutingRules(db);
  const faq = await listFaqEntries(db);
  const flags = await listFlagRules(db);
  return { routing, faq, flags };
}

async function bumpHits(db: Db, routingIds: readonly string[], faqIds: readonly string[], flagIds: readonly string[]): Promise<void> {
  if (routingIds.length) await db.query("UPDATE routing_rules SET hits = hits + 1 WHERE id = ANY($1::uuid[])", [routingIds]);
  if (faqIds.length) await db.query("UPDATE faq_entries SET hits = hits + 1 WHERE id = ANY($1::uuid[])", [faqIds]);
  if (flagIds.length) await db.query("UPDATE flag_rules SET hits = hits + 1 WHERE id = ANY($1::uuid[])", [flagIds]);
}

// ---------- tickets ----------

const FALLBACK_NOTE = "automation could not run (details are in the server log); ticket left unrouted as other / normal for a person to triage";

function routingMessage(o: RoutingOutcome): string {
  if (o.category === null || o.priority === null) return "automation found no matching routing rule; left as other / normal";
  const tags = o.tags.length ? `, tags: ${o.tags.join(", ")}` : "";
  return `automation routed this to ${o.category} (priority ${o.priority}${tags}) via ${o.ruleNames.map((n) => `rule "${n}"`).join(", ")}`;
}

/** The create-time pass (route -> auto-answer -> flag), run inside a SAVEPOINT so a failure leaves a plain, logged ticket. */
async function runCreateAutomation(client: PoolClient, ticket: TicketRow): Promise<{ row: TicketRow; report: AutomationReport }> {
  const rules = await loadRules(client);
  const out = evaluateAutomation(ticket.title, ticket.body, rules);
  const category = out.routing.category ?? ticket.category;
  const priority = out.routing.priority ?? ticket.priority;
  const tags = out.routing.category === null ? ticket.tags : [...out.routing.tags];
  const answered = out.faq !== null;
  const flagged = out.flag.ruleIds.length > 0;
  const { rows } = await client.query<TicketRow>(
    `UPDATE tickets SET category = $2, priority = $3, tags = $4::text[], status = $5, auto_handled = $6, needs_human = $7, updated_at = now()
     WHERE id = $1 RETURNING ${TICKET_COLUMNS}`,
    [ticket.id, category, priority, tags, answered ? "answered" : "new", answered, flagged],
  );
  const actions = [
    routingMessage(out.routing),
    out.faq ? `automation replied from FAQ "${out.faq.question}"` : "automation found no FAQ match",
    flagged ? `automation flagged this for a person: ${out.flag.reasons.join("; ")}` : "automation found nothing to flag",
  ];
  for (const message of actions) await logActivity(client, ticket.id, "automation", message);
  if (out.faq) {
    await client.query("INSERT INTO replies (ticket_id, author, body) VALUES ($1, 'automation', $2)", [ticket.id, out.faq.answer]);
    await logActivity(client, ticket.id, "automation", "status set to answered (auto-handled)");
  }
  await bumpHits(client, out.routing.ruleIds, out.faq ? [out.faq.entryId] : [], out.flag.ruleIds);
  const report: AutomationReport = {
    fallback: false,
    routing: { matched: out.routing.category !== null, ruleNames: out.routing.ruleNames, category, priority, tags },
    faq: { answered, question: out.faq?.question ?? "" },
    flag: { flagged, reasons: out.flag.reasons },
    actions,
  };
  return { row: rows[0], report };
}

export async function createTicket(input: NewTicket): Promise<{ ticket: Ticket; automation: AutomationReport }> {
  return transaction(async (client) => {
    const { rows } = await client.query<TicketRow>(
      `INSERT INTO tickets (title, body, requester_name, requester_email, source) VALUES ($1, $2, $3, $4, $5) RETURNING ${TICKET_COLUMNS}`,
      [input.title, input.body, input.requesterName, input.requesterEmail, input.source],
    );
    let row = rows[0];
    await logActivity(client, row.id, "system", `ticket created via ${input.source}`);
    let automation: AutomationReport;
    await client.query("SAVEPOINT automation");
    try {
      const result = await runCreateAutomation(client, row);
      row = result.row;
      automation = result.report;
      await client.query("RELEASE SAVEPOINT automation");
    } catch (err) {
      console.error("[automation] create-time pass failed; falling back to an unrouted ticket:", err);
      await client.query("ROLLBACK TO SAVEPOINT automation");
      await logActivity(client, row.id, "automation", FALLBACK_NOTE);
      automation = {
        fallback: true,
        routing: { matched: false, ruleNames: [], category: row.category, priority: row.priority, tags: row.tags },
        faq: { answered: false, question: "" },
        flag: { flagged: false, reasons: [] },
        actions: [FALLBACK_NOTE],
      };
    }
    const [ticket] = await withReplies(client, [row]);
    return { ticket, automation };
  });
}

/** Reachability probe for GET /api/health: throws if the database cannot be queried. */
export async function pingDb(db: Db = getPool()): Promise<void> {
  await db.query("SELECT 1");
}

/** SLA rule: tickets with no staff reply past the window get flagged. Time-based, so it runs lazily on reads. */
export async function sweepSla(db: Db = getPool()): Promise<void> {
  await db.query(
    `WITH sla AS (SELECT id, sla_hours FROM flag_rules WHERE kind = 'sla' AND enabled ORDER BY sla_hours, seq LIMIT 1),
          flagged AS (
            UPDATE tickets t SET needs_human = true, updated_at = now() FROM sla
            WHERE t.status IN ('new', 'in_progress') AND t.first_responded_at IS NULL AND NOT t.needs_human
              AND t.created_at < now() - make_interval(hours => sla.sla_hours)
            RETURNING t.id, sla.id AS rule_id, sla.sla_hours),
          logged AS (
            INSERT INTO ticket_activity (ticket_id, kind, message)
            SELECT id, 'automation', 'automation flagged this for a person: no reply within the ' || sla_hours || 'h SLA' FROM flagged
            RETURNING 1)
     UPDATE flag_rules SET hits = hits + (SELECT count(*) FROM flagged)::int
     WHERE id IN (SELECT rule_id FROM flagged LIMIT 1)`,
  );
}

export async function listTickets(f: TicketFilter): Promise<Ticket[]> {
  await sweepSla();
  const pattern = f.query === "" ? null : `%${escapeLike(f.query)}%`;
  const { rows } = await getPool().query<TicketRow>(
    `SELECT ${TICKET_COLUMNS} FROM tickets
     WHERE ($1::text IS NULL OR status = $1)
       AND ($2::text IS NULL OR category = $2)
       AND ($3::boolean IS NULL OR needs_human = $3)
       AND ($4::boolean IS NULL OR auto_handled = $4)
       AND ($5::text IS NULL OR title ILIKE $5 ESCAPE '\\' OR body ILIKE $5 ESCAPE '\\' OR requester_email ILIKE $5 ESCAPE '\\')
     ORDER BY created_at DESC, id`,
    [f.status, f.category, f.needsHuman, f.autoHandled, pattern],
  );
  return withReplies(getPool(), rows);
}

export async function getTicketDetail(id: string): Promise<TicketDetail | null> {
  await sweepSla();
  const pool = getPool();
  const { rows } = await pool.query<TicketRow>(`SELECT ${TICKET_COLUMNS} FROM tickets WHERE id = $1`, [id]);
  if (!rows[0]) return null;
  const [ticket] = await withReplies(pool, rows);
  const { rows: act } = await pool.query<ActivityRow>(`SELECT ${ACTIVITY_COLUMNS} FROM ticket_activity WHERE ticket_id = $1 ORDER BY seq`, [id]);
  const activity = act.map((a) => ({ id: a.id, kind: a.kind, message: a.message, createdAt: a.created_at.toISOString() }));
  return { ticket, activity };
}

async function lockTicket(client: PoolClient, id: string): Promise<TicketRow | null> {
  const { rows } = await client.query<TicketRow>(`SELECT ${TICKET_COLUMNS} FROM tickets WHERE id = $1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

/** Re-routing on reopen: only rules that match change category/priority/tags; a failure is logged, never fatal. */
async function rerouteOnReopen(client: PoolClient, row: TicketRow): Promise<void> {
  await client.query("SAVEPOINT reroute");
  try {
    const rules = await loadRules(client);
    const out = evaluateRouting(ticketText(row.title, row.body), rules.routing);
    if (out.category !== null && out.priority !== null) {
      await client.query("UPDATE tickets SET category = $2, priority = $3, tags = $4::text[], updated_at = now() WHERE id = $1", [row.id, out.category, out.priority, [...out.tags]]);
      await bumpHits(client, out.ruleIds, [], []);
    }
    await logActivity(client, row.id, "automation", out.category === null ? "reopened: no routing rule matched; category and priority left unchanged" : `reopened: ${routingMessage(out)}`);
    await client.query("RELEASE SAVEPOINT reroute");
  } catch (err) {
    console.error("[automation] re-route on reopen failed:", err);
    await client.query("ROLLBACK TO SAVEPOINT reroute");
    await logActivity(client, row.id, "automation", "reopened: automation could not re-route (details are in the server log); routing left unchanged");
  }
}

export async function updateTicket(id: string, patch: TicketPatch): Promise<Ticket | null> {
  return transaction(async (client) => {
    const before = await lockTicket(client, id);
    if (!before) return null;
    const { rows } = await client.query<TicketRow>(
      `UPDATE tickets SET
         title       = COALESCE($2::text, title),
         body        = COALESCE($3::text, body),
         category    = COALESCE($4::text, category),
         priority    = COALESCE($5::text, priority),
         status      = COALESCE($6::text, status),
         needs_human = COALESCE($7::boolean, needs_human),
         tags        = COALESCE($8::text[], tags),
         updated_at  = now()
       WHERE id = $1 RETURNING ${TICKET_COLUMNS}`,
      [id, patch.title ?? null, patch.body ?? null, patch.category ?? null, patch.priority ?? null, patch.status ?? null, patch.needsHuman ?? null, patch.tags ?? null],
    );
    let after = rows[0];
    const changes: string[] = [];
    if (after.title !== before.title || after.body !== before.body) changes.push("edited the title/description");
    if (after.category !== before.category) changes.push(`changed category ${before.category} -> ${after.category}`);
    if (after.priority !== before.priority) changes.push(`changed priority ${before.priority} -> ${after.priority}`);
    if (after.status !== before.status) changes.push(`changed status ${before.status} -> ${after.status}`);
    if (after.needs_human !== before.needs_human) changes.push(after.needs_human ? "marked as needing a person" : "cleared the needs-a-person flag");
    if (changes.length) await logActivity(client, id, "staff", `staff ${changes.join("; ")}`);
    if (before.status === "closed" && after.status === "new" && patch.category === undefined && patch.priority === undefined) {
      await rerouteOnReopen(client, after);
      const refreshed = await lockTicket(client, id);
      if (refreshed) after = refreshed;
    }
    const [ticket] = await withReplies(client, [after]);
    return ticket;
  });
}

/** Requester email on file ("" when none was given); null when the ticket does not exist. Used to authorize requester follow-ups. */
export async function getTicketRequesterEmail(id: string): Promise<string | null> {
  const { rows } = await getPool().query<{ requester_email: string }>("SELECT requester_email FROM tickets WHERE id = $1", [id]);
  return rows[0] ? rows[0].requester_email : null;
}

export async function addReply(id: string, input: NewReply): Promise<{ reply: Reply; ticket: Ticket } | null> {
  return transaction(async (client) => {
    const before = await lockTicket(client, id);
    if (!before) return null;
    const { rows: replyRows } = await client.query<ReplyRow>(
      `INSERT INTO replies (ticket_id, author, body) VALUES ($1, $2, $3) RETURNING ${REPLY_COLUMNS}`,
      [id, input.author, input.body],
    );
    let row: TicketRow;
    if (input.author === "staff") {
      const { rows } = await client.query<TicketRow>(
        `UPDATE tickets SET status = 'answered', needs_human = false, first_responded_at = COALESCE(first_responded_at, now()), updated_at = now()
         WHERE id = $1 RETURNING ${TICKET_COLUMNS}`,
        [id],
      );
      row = rows[0];
      await logActivity(client, id, "staff", `staff replied; status ${before.status} -> answered, needs-a-person flag cleared`);
    } else {
      const next = applyRequesterFollowUp({ status: before.status, needsHuman: before.needs_human, autoHandled: before.auto_handled });
      const { rows } = await client.query<TicketRow>(
        `UPDATE tickets SET status = $2, needs_human = $3, updated_at = now() WHERE id = $1 RETURNING ${TICKET_COLUMNS}`,
        [id, next.status, next.needsHuman],
      );
      row = rows[0];
      const note = next.reopened
        ? `requester followed up${before.auto_handled ? " on an auto-handled ticket" : ""}; ticket reopened (status ${before.status} -> new) and flagged as needing a person`
        : `requester followed up${next.needsHuman ? "; flagged as needing a person" : ""}`;
      await logActivity(client, id, "requester", note);
    }
    const [ticket] = await withReplies(client, [row]);
    return { reply: toReply(replyRows[0]), ticket };
  });
}

// ---------- export / import ----------

export async function exportTickets(): Promise<Ticket[]> {
  const { rows } = await getPool().query<TicketRow>(`SELECT ${TICKET_COLUMNS} FROM tickets ORDER BY created_at, id`);
  return withReplies(getPool(), rows);
}

/** Inserts by id, never overwrites; the whole batch is one transaction. Returns counts. */
export async function importTickets(records: readonly ImportTicket[]): Promise<{ inserted: number; skipped: number }> {
  return transaction(async (client) => {
    let inserted = 0;
    for (const r of records) {
      const res = await client.query(
        `INSERT INTO tickets (id, title, body, requester_name, requester_email, source, status, category, priority, tags, needs_human, auto_handled, first_responded_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11, $12, CASE WHEN $13::float8 IS NULL THEN NULL ELSE to_timestamp($13::float8 / 1000.0) END, $14, $15)
         ON CONFLICT (id) DO NOTHING`,
        [r.id, r.title, r.body, r.requesterName, r.requesterEmail, r.source, r.status, r.category, r.priority, r.tags, r.needsHuman, r.autoHandled,
          r.firstRespondedAt === "" ? null : r.firstRespondedAt, r.createdAt, r.updatedAt],
      );
      if (res.rowCount === 0) continue;
      inserted += 1;
      for (const rep of r.replies) {
        await client.query("INSERT INTO replies (id, ticket_id, author, body, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING", [rep.id, r.id, rep.author, rep.body, rep.createdAt]);
      }
      await logActivity(client, r.id, "system", "ticket restored from an export file");
    }
    return { inserted, skipped: records.length - inserted };
  });
}

// ---------- stats ----------

interface StatsRow { total: number; open: number; auto: number; needs: number; responded: number; median_seconds: number }

export async function getStats(): Promise<Stats> {
  await sweepSla();
  const pool = getPool();
  const { rows } = await pool.query<StatsRow>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status <> 'closed')::int AS open,
            count(*) FILTER (WHERE auto_handled)::int AS auto,
            count(*) FILTER (WHERE needs_human AND status <> 'closed')::int AS needs,
            count(first_responded_at)::int AS responded,
            COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_responded_at - created_at)::float8), 0)::float8 AS median_seconds
     FROM tickets`,
  );
  const { rows: statusRows } = await pool.query<{ status: string; n: number }>("SELECT status, count(*)::int AS n FROM tickets GROUP BY status");
  const [routing, faq, flags] = await Promise.all([listRoutingRules(), listFaqEntries(), listFlagRules()]);
  const s = rows[0];
  return {
    totalTickets: s.total,
    openTickets: s.open,
    byStatus: Object.fromEntries(statusRows.map((r) => [r.status, r.n])),
    autoHandledCount: s.auto,
    autoHandledPercent: s.total === 0 ? 0 : Math.round((s.auto * 1000) / s.total) / 10,
    needsHumanCount: s.needs,
    respondedCount: s.responded,
    medianFirstResponseSeconds: s.median_seconds,
    routingRules: routing.map((r) => ({ id: r.id, name: r.name, enabled: r.enabled, hits: r.hits })),
    faqEntries: faq.map((r) => ({ id: r.id, name: r.question, enabled: r.enabled, hits: r.hits })),
    flagRules: flags.map((r) => ({ id: r.id, name: r.name, enabled: r.enabled, hits: r.hits })),
  };
}

// ---------- config tables: create / update ----------

export async function createRoutingRule(v: RoutingRuleInput): Promise<RoutingRule> {
  const { rows } = await getPool().query<RoutingRow>(
    `INSERT INTO routing_rules (name, match_type, pattern, category, priority, tags, position, enabled)
     VALUES ($1, $2, $3, $4, $5, $6::text[], (SELECT COALESCE(MAX(position), 0) + 10 FROM routing_rules), COALESCE($7::boolean, true))
     RETURNING ${ROUTING_COLUMNS}`,
    [v.name, v.matchType, v.pattern, v.category, v.priority, v.tags, v.enabled ?? null],
  );
  return toRouting(rows[0]);
}

export async function updateRoutingRule(id: string, p: RoutingRulePatch): Promise<RoutingRule | null> {
  const { rows } = await getPool().query<RoutingRow>(
    `UPDATE routing_rules SET
       name       = COALESCE($2::text, name),
       match_type = COALESCE($3::text, match_type),
       pattern    = COALESCE($4::text, pattern),
       category   = COALESCE($5::text, category),
       priority   = COALESCE($6::text, priority),
       tags       = COALESCE($7::text[], tags),
       enabled    = COALESCE($8::boolean, enabled)
     WHERE id = $1 RETURNING ${ROUTING_COLUMNS}`,
    [id, p.name ?? null, p.matchType ?? null, p.pattern ?? null, p.category ?? null, p.priority ?? null, p.tags ?? null, p.enabled ?? null],
  );
  return rows[0] ? toRouting(rows[0]) : null;
}

export async function createFaqEntry(v: FaqInput): Promise<FaqEntry> {
  const { rows } = await getPool().query<FaqRow>(
    `INSERT INTO faq_entries (question, answer, keywords, min_matches, enabled)
     VALUES ($1, $2, $3, $4, COALESCE($5::boolean, true)) RETURNING ${FAQ_COLUMNS}`,
    [v.question, v.answer, v.keywords, v.minMatches, v.enabled ?? null],
  );
  return toFaq(rows[0]);
}

export async function updateFaqEntry(id: string, p: FaqPatch): Promise<FaqEntry | null> {
  const { rows } = await getPool().query<FaqRow>(
    `UPDATE faq_entries SET
       question    = COALESCE($2::text, question),
       answer      = COALESCE($3::text, answer),
       keywords    = COALESCE($4::text, keywords),
       min_matches = COALESCE($5::int, min_matches),
       enabled     = COALESCE($6::boolean, enabled)
     WHERE id = $1 RETURNING ${FAQ_COLUMNS}`,
    [id, p.question ?? null, p.answer ?? null, p.keywords ?? null, p.minMatches ?? null, p.enabled ?? null],
  );
  return rows[0] ? toFaq(rows[0]) : null;
}

export async function createFlagRule(v: FlagInput): Promise<FlagRule> {
  const { rows } = await getPool().query<FlagRow>(
    `INSERT INTO flag_rules (name, kind, terms, sla_hours, enabled)
     VALUES ($1, $2, $3, $4, COALESCE($5::boolean, true)) RETURNING ${FLAG_COLUMNS}`,
    [v.name, v.kind, v.terms, v.slaHours, v.enabled ?? null],
  );
  return toFlag(rows[0]);
}

export async function updateFlagRule(id: string, p: FlagPatch): Promise<FlagRule | null> {
  const { rows } = await getPool().query<FlagRow>(
    `UPDATE flag_rules SET
       name      = COALESCE($2::text, name),
       kind      = COALESCE($3::text, kind),
       terms     = COALESCE($4::text, terms),
       sla_hours = COALESCE($5::int, sla_hours),
       enabled   = COALESCE($6::boolean, enabled)
     WHERE id = $1 RETURNING ${FLAG_COLUMNS}`,
    [id, p.name ?? null, p.kind ?? null, p.terms ?? null, p.slaHours ?? null, p.enabled ?? null],
  );
  return rows[0] ? toFlag(rows[0]) : null;
}
