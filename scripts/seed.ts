// Synthetic, idempotent seed: realistic automation config + ~11 sample tickets so the app demos immediately.
// Config goes in through the data module; sample tickets go through createTicket so the real automations run on them.
import { loadEnv } from "./db";
import { getPool } from "../src/lib/db";
import {
  addReply, createFaqEntry, createFlagRule, createRoutingRule, createTicket, listFaqEntries, listFlagRules, listRoutingRules, updateTicket,
} from "../src/lib/issues";

interface Sample {
  title: string; body: string; name: string; email: string; source: "web" | "email" | "api";
  ageMinutes: number;
  staffReply?: { text: string; afterMinutes: number };
  followUp?: string;
  finalStatus?: "closed" | "in_progress";
}

const SAMPLES: Sample[] = [
  { title: "Dashboard widgets are broken on mobile", body: "The usage widgets overlap and some are broken on my phone (iPhone 14, Safari).", name: "Priya Shah", email: "priya@brightfield.example", source: "web", ageMinutes: 60 * 8, staffReply: { text: "Thanks Priya, reproduced. A fix is in progress.", afterMinutes: 35 }, finalStatus: "in_progress" },
  { title: "How do I invite a teammate to our workspace?", body: "We just upgraded and I want to invite a teammate. Where do I add a user?", name: "Marcus Lee", email: "marcus@northwind.example", source: "web", ageMinutes: 60 * 48, finalStatus: "closed" },
  { title: "Please update the billing email on our invoice", body: "Our accountant has a new address. Can you update the billing email on future invoices?", name: "Dana Whitfield", email: "dana@whitfieldco.example", source: "email", ageMinutes: 60 * 10, staffReply: { text: "Done, the billing email is updated. Your next invoice goes to the new address.", afterMinutes: 42 } },
  { title: "What are your support hours on weekends?", body: "Do you offer phone support or have support hours on the weekend or holidays?", name: "Tomás Rivera", email: "tomas@riverasupply.example", source: "web", ageMinutes: 60 * 6 },
  { title: "Forgot my password and now locked out", body: "I forgot my password and the account is locked out after too many tries.", name: "Aiko Tanaka", email: "aiko@tanaka.example", source: "web", ageMinutes: 60 * 5, followUp: "I tried the reset link but it says it has expired. Can someone help?" },
  { title: "Charged twice for the March invoice", body: "I was charged twice for my March invoice (two identical charges on the same day). I would like a refund of the duplicate.", name: "Gwen Okafor", email: "gwen@okaforstudio.example", source: "email", ageMinutes: 60 * 3 },
  { title: "How do I export my data?", body: "I need a copy of all my data. How do I export my data to a file?", name: "Ben Carter", email: "ben@carterandsons.example", source: "web", ageMinutes: 60 * 2 },
  { title: "App crashes when I upload a CSV", body: "Every time I upload a CSV over 5 MB the app crashes and I lose my place.", name: "Lena Fischer", email: "lena@fischer.example", source: "web", ageMinutes: 60 },
  { title: "Is it possible to add single sign-on?", body: "We would like SSO for our team of 8. Is it on the roadmap?", name: "Omar Haddad", email: "omar@haddad.example", source: "api", ageMinutes: 60 * 26 },
  { title: "Login error after the latest update", body: "Since yesterday I get a login error (HTTP 500) when I sign in.", name: "Sofia Marin", email: "sofia@marin.example", source: "web", ageMinutes: 90 },
  { title: "This is unacceptable, your site is down for everyone", body: "Our whole office cannot reach the app. This is the worst outage we have had and I am furious. Site is down for everyone.", name: "Hugo Brandt", email: "hugo@brandt.example", source: "web", ageMinutes: 30 },
];

const ROUTING = [
  { name: "Refunds and chargebacks", matchType: "keyword" as const, pattern: "refund, charge back, chargeback, money back", category: "refund" as const, priority: "high" as const, tags: ["money"] },
  { name: "Outage / data loss (regex)", matchType: "regex" as const, pattern: "\\b(outage|data loss|site is down|down for everyone)\\b", category: "bug" as const, priority: "high" as const, tags: ["urgent"] },
  { name: "Billing and invoices", matchType: "keyword" as const, pattern: "invoice, billing, charged twice, payment failed, credit card, subscription", category: "billing" as const, priority: "normal" as const, tags: ["money"] },
  { name: "Sign-in and account access", matchType: "keyword" as const, pattern: "password, log in, login, sign in, locked out, two-factor, 2fa, change email", category: "account" as const, priority: "normal" as const, tags: ["access"] },
  { name: "Bugs and errors", matchType: "keyword" as const, pattern: "error, crash, crashes, not working, broken, bug, doesn't load", category: "bug" as const, priority: "normal" as const, tags: ["bug"] },
  { name: "How-to questions", matchType: "keyword" as const, pattern: "how do i, how to, where can i, where do i, is it possible", category: "how-to" as const, priority: "low" as const, tags: ["question"] },
];

const FAQ = [
  { question: "How do I export my data?", keywords: "export, my data, download, backup, csv", minMatches: 2, answer: "You can export everything from Settings > Data > Export. We generate a JSON file of all your records and download it right away. Reply here if the export does not start and a person will help." },
  { question: "How do I reset my password?", keywords: "reset, password, forgot, locked out, can't log in", minMatches: 2, answer: "Use \"Forgot password\" on the sign-in page and we will email a reset link (valid for 1 hour). Check spam if you do not see it. If the link fails, reply here and a person will take over." },
  { question: "How do I cancel or change my subscription?", keywords: "cancel, subscription, change my plan, upgrade, downgrade", minMatches: 2, answer: "Go to Settings > Billing > Manage subscription to cancel or change plans. Changes apply at the end of the current billing period." },
  { question: "What are your support hours?", keywords: "support hours, business hours, weekend, holiday, phone support", minMatches: 2, answer: "Our team answers tickets Monday to Friday, 9:00 to 17:00 (US Eastern). Weekend and holiday tickets are answered the next business day. We do not offer phone support." },
  { question: "How do I invite a teammate?", keywords: "invite, teammate, team member, add a user, seat", minMatches: 2, answer: "Open Settings > Team > Invite, enter your teammate's email and pick a role. They get an invitation link that is valid for 7 days." },
];

const FLAGS = [
  { name: "Money matters need a person", kind: "keyword" as const, terms: "refund, chargeback, charge back, charged twice, double charged, dispute, billing error", slaHours: 24 },
  { name: "Negative sentiment", kind: "sentiment" as const, terms: "unacceptable, furious, terrible, worst, ridiculous, disgusted, fed up, scam, cancel my account", slaHours: 24 },
  { name: "Security and legal", kind: "keyword" as const, terms: "gdpr, delete my account, privacy, security issue, breach, lawyer, legal", slaHours: 24 },
  { name: "No reply within SLA", kind: "sla" as const, terms: "", slaHours: 24 },
];

async function seedConfig(): Promise<void> {
  if ((await listRoutingRules()).length === 0) for (const r of ROUTING) await createRoutingRule({ ...r, tags: [...r.tags] });
  if ((await listFaqEntries()).length === 0) for (const f of FAQ) await createFaqEntry(f);
  if ((await listFlagRules()).length === 0) for (const f of FLAGS) await createFlagRule(f);
}

/** Moves a ticket (and its replies/activity) back in time, then pins the staff response time. Seed-only SQL. */
async function backdate(ticketId: string, ageMinutes: number, respondedAfterMinutes: number | null): Promise<void> {
  const pool = getPool();
  const age = `${ageMinutes} minutes`;
  await pool.query("UPDATE tickets SET created_at = created_at - $2::interval, updated_at = updated_at - $2::interval, first_responded_at = first_responded_at - $2::interval WHERE id = $1", [ticketId, age]);
  await pool.query("UPDATE replies SET created_at = created_at - $2::interval WHERE ticket_id = $1", [ticketId, age]);
  await pool.query("UPDATE ticket_activity SET created_at = created_at - $2::interval WHERE ticket_id = $1", [ticketId, age]);
  if (respondedAfterMinutes !== null) {
    const after = `${respondedAfterMinutes} minutes`;
    await pool.query("UPDATE tickets SET first_responded_at = created_at + $2::interval WHERE id = $1", [ticketId, after]);
    await pool.query("UPDATE replies SET created_at = (SELECT created_at FROM tickets WHERE id = $1) + $2::interval WHERE ticket_id = $1 AND author = 'staff'", [ticketId, after]);
  }
}

async function seedTickets(): Promise<number> {
  const { rows } = await getPool().query<{ n: number }>("SELECT count(*)::int AS n FROM tickets");
  if (rows[0].n > 0) return 0;
  for (const s of SAMPLES) {
    const { ticket } = await createTicket({ title: s.title, body: s.body, requesterName: s.name, requesterEmail: s.email, source: s.source });
    if (s.staffReply) await addReply(ticket.id, { author: "staff", body: s.staffReply.text });
    if (s.followUp) await addReply(ticket.id, { author: "requester", body: s.followUp });
    if (s.finalStatus) await updateTicket(ticket.id, { status: s.finalStatus });
    await backdate(ticket.id, s.ageMinutes, s.staffReply?.afterMinutes ?? null);
  }
  return SAMPLES.length;
}

async function main(): Promise<void> {
  loadEnv();
  await seedConfig();
  const n = await seedTickets();
  console.log(n === 0 ? "seed skipped (tickets already exist)" : `seeded config + ${n} sample tickets`);
  await getPool().end();
}

main().catch((e) => { console.error("seed failed:", e.message); process.exit(1); });
