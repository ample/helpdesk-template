import { describe, expect, test } from "vitest";
import { formatCreated, formatDuration } from "../src/lib/format";
import {
  escapeLike, parseCreateTicket, parseFaq, parseFlagRule, parseImport, parseNewRoutingRule, parseReply, parseRoutingRule, parseTicketFilter, parseUpdateTicket,
} from "../src/lib/validation";

describe("parseCreateTicket", () => {
  test("accepts a title alone and normalizes optional text to empty strings", () => {
    const r = parseCreateTicket({ title: "  Hi  ", body: null });
    expect(r).toEqual({ ok: true, value: { title: "Hi", body: "", requesterName: "", requesterEmail: "", source: "web" } });
  });
  test.each([[{ title: "" }], [{ title: "   " }], [{}], [{ title: "x".repeat(201) }], [{ title: "x", requesterEmail: "bad" }], [{ title: "x", source: "fax" }], [{ title: "x", body: "y".repeat(10_001) }], [null], [[]]])("rejects %j", (input) => {
    expect(parseCreateTicket(input).ok).toBe(false);
  });
  test("ignores category/priority/status/needsHuman: automations own them", () => {
    const r = parseCreateTicket({ title: "x", category: "billing", status: "closed", needsHuman: true });
    expect(r.ok && Object.keys(r.value).sort()).toEqual(["body", "requesterEmail", "requesterName", "source", "title"]);
  });
});

describe("parseUpdateTicket", () => {
  test("rejects an empty patch and bad enums", () => {
    expect(parseUpdateTicket({}).ok).toBe(false);
    expect(parseUpdateTicket({ status: "archived" }).ok).toBe(false);
    expect(parseUpdateTicket({ category: "x" }).ok).toBe(false);
    expect(parseUpdateTicket({ needsHuman: "yes" }).ok).toBe(false);
  });
  test("body null clears to an empty string", () => {
    expect(parseUpdateTicket({ body: null })).toEqual({ ok: true, value: { body: "" } });
  });
});

describe("filters, replies, rules", () => {
  test("ticket filter parses and validates", () => {
    const ok = parseTicketFilter(new URLSearchParams("status=new&needsHuman=true&q=%20hi "));
    expect(ok.ok && ok.value).toMatchObject({ status: "new", needsHuman: true, autoHandled: null, query: "hi" });
    expect(parseTicketFilter(new URLSearchParams("status=zzz")).ok).toBe(false);
    expect(parseTicketFilter(new URLSearchParams("needsHuman=maybe")).ok).toBe(false);
  });
  test("reply needs a body and a valid author", () => {
    expect(parseReply({ body: "hi" })).toEqual({ ok: true, value: { author: "staff", body: "hi" } });
    expect(parseReply({ author: "automation", body: "hi" }).ok).toBe(false);
    expect(parseReply({ body: " " }).ok).toBe(false);
  });
  test("routing rule validates regex and requires matchType with pattern on patch", () => {
    expect(parseNewRoutingRule({ name: "n", pattern: "(", matchType: "regex" }).ok).toBe(false);
    expect(parseNewRoutingRule({ name: "n", pattern: "a, b", tags: "x, y" })).toMatchObject({ ok: true, value: { matchType: "keyword", tags: ["x", "y"] } });
    expect(parseRoutingRule({ pattern: "a" }, true).ok).toBe(false);
    expect(parseRoutingRule({ enabled: false }, true)).toEqual({ ok: true, value: { enabled: false } });
  });
  test("faq and flag rule thresholds", () => {
    expect(parseFaq({ question: "q", answer: "a", keywords: "k", minMatches: 0 }, false).ok).toBe(false);
    expect(parseFaq({ question: "q", answer: "a", keywords: "k" }, false)).toMatchObject({ ok: true, value: { minMatches: 2 } });
    expect(parseFlagRule({ name: "n", kind: "keyword", terms: "" }, false).ok).toBe(false);
    expect(parseFlagRule({ name: "n", kind: "sla", slaHours: 48 }, false)).toMatchObject({ ok: true, value: { slaHours: 48 } });
  });
});

describe("escapeLike / parseImport / format", () => {
  test("escapes LIKE metacharacters", () => {
    expect(escapeLike("50%_\\")).toBe("50\\%\\_\\\\");
  });
  test("import rejects malformed files whole", () => {
    expect(parseImport({}).ok).toBe(false);
    expect(parseImport([{ id: "x" }]).ok).toBe(false);
  });
  test("formatCreated / formatDuration", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(formatCreated("2026-11-30T11:55:00Z", now)).toBe("Created 5m ago");
    expect(formatCreated("garbage", now)).toBe("Created recently");
    expect(formatDuration(0)).toBe("n/a");
    expect(formatDuration(2310)).toBe("39m");
    expect(formatDuration(3 * 3600 + 20 * 60)).toBe("3h 20m");
  });
});
