// Integration: needs the dev Postgres (docker compose up -d; npm run db:migrate; npm run db:seed). Creates TEST-* tickets and removes them.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEnv } from "../scripts/db";
import { getPool } from "../src/lib/db";
import { addReply, createTicket, getTicketDetail, listFaqEntries, updateTicket } from "../src/lib/issues";

const created: string[] = [];
const FAQ_TITLE = "TEST how do I export my data";

beforeAll(async () => {
  loadEnv();
  const faqs = await listFaqEntries();
  if (!faqs.some((f) => f.enabled && f.question === "How do I export my data?")) throw new Error("Run npm run db:seed first: the FAQ library is empty.");
});

afterAll(async () => {
  if (created.length) await getPool().query("DELETE FROM tickets WHERE id = ANY($1::uuid[])", [created]);
  await getPool().end();
});

const make = async (title: string, body = "") => {
  const r = await createTicket({ title, body, requesterName: "", requesterEmail: "", source: "api" });
  created.push(r.ticket.id);
  return r;
};

describe("create-time automations", () => {
  test("FAQ match auto-answers with an automation reply and autoHandled=true", async () => {
    const { ticket, automation } = await make(FAQ_TITLE, "I want a backup");
    expect(ticket).toMatchObject({ status: "answered", autoHandled: true, needsHuman: false });
    expect(ticket.replies.map((r) => r.author)).toEqual(["automation"]);
    expect(automation.faq.answered).toBe(true);
    const detail = await getTicketDetail(ticket.id);
    expect(detail?.activity.some((a) => a.message.includes('replied from FAQ "How do I export my data?"'))).toBe(true);
  });

  test("the same input always yields the same automation outcome", async () => {
    const a = await make("TEST refund please", "I want my money back");
    const b = await make("TEST refund please", "I want my money back");
    const pick = (t: typeof a.ticket) => [t.category, t.priority, t.tags, t.needsHuman, t.autoHandled, t.status];
    expect(pick(a.ticket)).toEqual(pick(b.ticket));
    expect(a.ticket).toMatchObject({ category: "refund", priority: "high", needsHuman: true });
  });

  test("a plain ticket stays new with defaults and unset optional fields are never null", async () => {
    const { ticket } = await make("TEST zzzz nothing matches");
    expect(ticket).toMatchObject({ status: "new", category: "other", priority: "normal", needsHuman: false, autoHandled: false, firstRespondedAt: "", tags: [] });
    expect(JSON.stringify(ticket)).not.toContain("null");
  });
});

describe("requester follow-up", () => {
  test("a follow-up on an auto-handled ticket reopens it as needsHuman", async () => {
    const { ticket } = await make(FAQ_TITLE, "I want a backup");
    expect(ticket.status).toBe("answered");
    const result = await addReply(ticket.id, { author: "requester", body: "That did not help." });
    expect(result?.ticket).toMatchObject({ status: "new", needsHuman: true, autoHandled: true });
    const detail = await getTicketDetail(ticket.id);
    expect(detail?.activity.some((a) => a.message.includes("followed up on an auto-handled ticket"))).toBe(true);
    expect(detail?.ticket.replies.map((r) => r.author)).toEqual(["automation", "requester"]);
  });

  test("a staff reply answers, clears needsHuman and stamps firstRespondedAt once", async () => {
    const { ticket } = await make("TEST refund again", "refund please");
    expect(ticket.needsHuman).toBe(true);
    const first = await addReply(ticket.id, { author: "staff", body: "On it." });
    expect(first?.ticket).toMatchObject({ status: "answered", needsHuman: false });
    const stamp = first?.ticket.firstRespondedAt;
    expect(typeof stamp).toBe("number");
    const second = await addReply(ticket.id, { author: "staff", body: "Done." });
    expect(second?.ticket.firstRespondedAt).toBe(stamp);
  });

  test("closing then reopening a ticket returns it to new", async () => {
    const { ticket } = await make("TEST close me");
    expect((await updateTicket(ticket.id, { status: "closed" }))?.status).toBe("closed");
    expect((await updateTicket(ticket.id, { status: "new" }))?.status).toBe("new");
  });
});
