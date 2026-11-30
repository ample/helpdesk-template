// The only place client code calls fetch(). Every failure becomes Error(message) so UI code has one error path.
import type { AutomationReport, FaqEntry, FlagRule, Reply, RoutingRule, Stats, Ticket, TicketDetail } from "@/lib/types";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw new Error("Cannot reach the server. Your existing data is untouched; please try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Request failed. Your existing data is untouched.");
  return body as T;
}

const json = (method: string, data?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: data === undefined ? undefined : JSON.stringify(data),
});

export interface TicketQuery {
  readonly status?: string;
  readonly category?: string;
  readonly needsHuman?: boolean;
  readonly autoHandled?: boolean;
  readonly q?: string;
}

function queryString(f: TicketQuery): string {
  const p = new URLSearchParams();
  if (f.status) p.set("status", f.status);
  if (f.category) p.set("category", f.category);
  if (f.needsHuman) p.set("needsHuman", "true");
  if (f.autoHandled) p.set("autoHandled", "true");
  if (f.q) p.set("q", f.q);
  return p.toString();
}

export type RuleKind = "routing-rules" | "faq-entries" | "flag-rules";
export type RuleBody = Readonly<Record<string, string | number | boolean | readonly string[]>>;

export const api = {
  list: (f: TicketQuery) => call<{ tickets: Ticket[] }>(`/api/tickets?${queryString(f)}`).then((r) => r.tickets),
  get: (id: string) => call<TicketDetail>(`/api/tickets/${id}`),
  create: (d: Readonly<Record<string, string>>) => call<{ ticket: Ticket; automation: AutomationReport }>("/api/tickets", json("POST", d)),
  verifyEmail: (id: string, requesterEmail: string) => call<{ ok: true }>(`/api/tickets/${id}/viewer-pass`, json("POST", { requesterEmail })),
  update: (id: string, d: Readonly<Record<string, unknown>>) => call<{ ticket: Ticket }>(`/api/tickets/${id}`, json("PATCH", d)),
  reply: (id: string, author: "staff" | "requester", body: string, requesterEmail?: string) =>
    call<{ reply: Reply; ticket: Ticket }>(`/api/tickets/${id}/replies`, json("POST", { author, body, ...(requesterEmail ? { requesterEmail } : {}) })),
  login: (password: string) => call<{ ok: true }>("/api/auth/login", json("POST", { password })),
  logout: () => call<{ ok: true }>("/api/auth/logout", json("POST")),
  stats: () => call<{ stats: Stats }>("/api/stats").then((r) => r.stats),
  rules: <T,>(kind: RuleKind, key: string) => call<Record<string, T[]>>(`/api/${kind}`).then((r) => r[key]),
  createRule: (kind: RuleKind, d: RuleBody) => call<unknown>(`/api/${kind}`, json("POST", d)),
  updateRule: (kind: RuleKind, id: string, d: RuleBody) => call<unknown>(`/api/${kind}/${id}`, json("PATCH", d)),
};

export type { FaqEntry, FlagRule, RoutingRule };
