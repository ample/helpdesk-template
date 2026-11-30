// Integration: needs the dev Postgres (migrated + seeded). Creates TEST-* tickets and removes them.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEnv } from "../scripts/db";
import handler, { config } from "../netlify/functions/sla-sweep";
import { getPool } from "../src/lib/db";
import { createTicket } from "../src/lib/issues";

const created: string[] = [];
const SLA_NOTE = "%no reply within the%SLA%";

beforeAll(() => { loadEnv(); });
afterAll(async () => {
  if (created.length) await getPool().query("DELETE FROM tickets WHERE id = ANY($1::uuid[])", [created]);
  await getPool().end();
});

const slaEntries = async (id: string) =>
  (await getPool().query("SELECT 1 FROM ticket_activity WHERE ticket_id = $1 AND message LIKE $2", [id, SLA_NOTE])).rowCount;

const makeOverdue = async (title: string, hoursOld: number) => {
  const { ticket } = await createTicket({ title, body: "", requesterName: "", requesterEmail: "", source: "api" });
  created.push(ticket.id);
  await getPool().query("UPDATE tickets SET created_at = now() - make_interval(hours => $2) WHERE id = $1", [ticket.id, hoursOld]);
  return ticket.id;
};

describe("scheduled SLA sweep function", () => {
  test("is scheduled every 15 minutes", () => {
    expect(config.schedule).toBe("*/15 * * * *");
  });

  test("flags an unanswered ticket past the SLA exactly once across two consecutive runs", async () => {
    const id = await makeOverdue("TEST zzzz overdue unanswered", 48);
    expect((await handler()).status).toBe(200);
    const after1 = await getPool().query("SELECT needs_human FROM tickets WHERE id = $1", [id]);
    expect(after1.rows[0].needs_human).toBe(true);
    expect(await slaEntries(id)).toBe(1);
    expect((await handler()).status).toBe(200);
    expect(await slaEntries(id)).toBe(1);
  });

  test("leaves tickets inside the SLA window untouched", async () => {
    const id = await makeOverdue("TEST zzzz fresh ticket", 1);
    await handler();
    const { rows } = await getPool().query("SELECT needs_human FROM tickets WHERE id = $1", [id]);
    expect(rows[0].needs_human).toBe(false);
    expect(await slaEntries(id)).toBe(0);
  });

  test("concurrent runs do not duplicate the activity entry", async () => {
    const id = await makeOverdue("TEST zzzz concurrent sweep", 72);
    const results = await Promise.all([handler(), handler(), handler()]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await slaEntries(id)).toBe(1);
  });
});
