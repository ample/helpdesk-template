import { describe, expect, test } from "vitest";
import {
  applyRequesterFollowUp, evaluateAutomation, evaluateFaq, evaluateFlags, evaluateRouting, splitTerms, termMatches, type AutomationRules,
} from "../src/lib/automation";
import type { FaqEntry, FlagRule, RoutingRule } from "../src/lib/types";

const route = (o: Partial<RoutingRule>): RoutingRule => ({
  id: "r1", name: "Rule", matchType: "keyword", pattern: "refund", category: "refund", priority: "high", tags: ["money"], position: 10, enabled: true, hits: 0, ...o,
});
const faq = (o: Partial<FaqEntry>): FaqEntry => ({
  id: "f1", question: "How do I export?", answer: "Settings > Export", keywords: "export, my data", minMatches: 2, enabled: true, hits: 0, ...o,
});
const flag = (o: Partial<FlagRule>): FlagRule => ({ id: "g1", name: "Money", kind: "keyword", terms: "refund", slaHours: 24, enabled: true, hits: 0, ...o });

describe("term matching", () => {
  test("splits on commas and OR, lowercases and de-duplicates", () => {
    expect(splitTerms("Refund, charge back OR chargeback, refund")).toEqual(["refund", "charge back", "chargeback"]);
  });
  test("matches at a word start only", () => {
    expect(termMatches("please refund me", "refund")).toBe(true);
    expect(termMatches("my refunds", "refund")).toBe(true);
    expect(termMatches("a quick guide", "ui")).toBe(false);
  });
  test("treats regex metacharacters in a keyword literally", () => {
    expect(termMatches("is it a.b?", "a.b?")).toBe(true);
    expect(termMatches("axb", "a.b")).toBe(false);
  });
});

describe("routing", () => {
  test("first match sets category, highest priority wins, tags merge", () => {
    const rules = [route({ id: "a", name: "A", pattern: "invoice", category: "billing", priority: "normal", tags: ["money"], position: 20 }),
      route({ id: "b", name: "B", pattern: "refund", category: "refund", priority: "high", tags: ["vip", "money"], position: 10 })];
    const out = evaluateRouting("refund for my invoice", rules);
    expect(out.category).toBe("refund");
    expect(out.priority).toBe("high");
    expect(out.tags).toEqual(["money", "vip"]);
    expect(out.ruleIds).toEqual(["b", "a"]);
  });
  test("regex rules match case-insensitively; disabled rules never match", () => {
    expect(evaluateRouting("SITE IS DOWN", [route({ matchType: "regex", pattern: "site is down", category: "bug" })]).category).toBe("bug");
    expect(evaluateRouting("refund", [route({ enabled: false })]).category).toBeNull();
  });
  test("no match leaves everything null", () => {
    expect(evaluateRouting("hello", [route({})])).toEqual({ ruleIds: [], ruleNames: [], category: null, priority: null, tags: [] });
  });
});

describe("faq", () => {
  test("needs the keyword threshold", () => {
    expect(evaluateFaq("how do i export", [faq({})])).toBeNull();
    expect(evaluateFaq("export my data please", [faq({})])?.matched).toEqual(["export", "my data"]);
  });
  test("a lower threshold matches on one keyword", () => {
    expect(evaluateFaq("export", [faq({ minMatches: 1 })])).not.toBeNull();
  });
  test("the entry with most matches wins; ties go to the earlier entry", () => {
    const a = faq({ id: "a", keywords: "export, data", minMatches: 1 });
    const b = faq({ id: "b", keywords: "export, data, backup", minMatches: 1 });
    expect(evaluateFaq("export data backup", [a, b])?.entryId).toBe("b");
    expect(evaluateFaq("export data", [a, b])?.entryId).toBe("a");
  });
  test("disabled entries are ignored", () => {
    expect(evaluateFaq("export my data", [faq({ enabled: false })])).toBeNull();
  });
});

describe("flags", () => {
  test("keyword and sentiment rules flag with a reason; SLA rules never flag at create time", () => {
    const out = evaluateFlags("this is unacceptable, refund now", [flag({}), flag({ id: "g2", name: "Mood", kind: "sentiment", terms: "unacceptable" }), flag({ id: "g3", kind: "sla", terms: "refund" })]);
    expect(out.ruleIds).toEqual(["g1", "g2"]);
    expect(out.reasons[1]).toContain("unacceptable");
  });
});

describe("determinism", () => {
  const rules: AutomationRules = { routing: [route({})], faq: [faq({})], flags: [flag({})] };
  test("the same input always produces the same outcome", () => {
    const first = evaluateAutomation("Refund and export my data", "please", rules);
    for (let i = 0; i < 5; i++) expect(evaluateAutomation("Refund and export my data", "please", rules)).toEqual(first);
    expect(first.routing.category).toBe("refund");
    expect(first.faq?.entryId).toBe("f1");
    expect(first.flag.ruleIds).toEqual(["g1"]);
  });
});

describe("requester follow-up", () => {
  test("reopens an auto-handled, answered ticket as needsHuman", () => {
    expect(applyRequesterFollowUp({ status: "answered", needsHuman: false, autoHandled: true })).toEqual({ status: "new", needsHuman: true, reopened: true });
  });
  test("reopens a closed ticket", () => {
    expect(applyRequesterFollowUp({ status: "closed", needsHuman: false, autoHandled: false }).status).toBe("new");
  });
  test("an open ticket keeps its status; auto-handled still flags", () => {
    expect(applyRequesterFollowUp({ status: "in_progress", needsHuman: false, autoHandled: false })).toEqual({ status: "in_progress", needsHuman: false, reopened: false });
    expect(applyRequesterFollowUp({ status: "in_progress", needsHuman: false, autoHandled: true }).needsHuman).toBe(true);
  });
});
