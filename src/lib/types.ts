// Domain types. Client-safe (no DB imports).
export const STATUSES = ["new", "in_progress", "answered", "closed"] as const;
export type Status = (typeof STATUSES)[number];
export const CATEGORIES = ["billing", "bug", "how-to", "account", "refund", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export const PRIORITIES = ["low", "normal", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const SOURCES = ["web", "email", "api"] as const;
export type Source = (typeof SOURCES)[number];
export const REPLY_AUTHORS = ["automation", "staff", "requester"] as const;
export type ReplyAuthor = (typeof REPLY_AUTHORS)[number];
export const MATCH_TYPES = ["keyword", "regex"] as const;
export type MatchType = (typeof MATCH_TYPES)[number];
export const FLAG_KINDS = ["keyword", "sentiment", "sla"] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export interface Reply {
  readonly id: string;
  readonly ticketId: string;
  readonly author: ReplyAuthor;
  readonly body: string;
  readonly createdAt: string;
}

export interface Ticket {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly requesterName: string;
  readonly requesterEmail: string;
  readonly source: Source;
  readonly status: Status;
  readonly category: Category;
  readonly priority: Priority;
  readonly tags: readonly string[];
  readonly needsHuman: boolean;
  readonly autoHandled: boolean;
  /** Epoch milliseconds of the first staff reply, or "" when nobody has replied yet (never null). */
  readonly firstRespondedAt: number | "";
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly replies: readonly Reply[];
}

export interface ActivityEntry {
  readonly id: string;
  readonly kind: "automation" | "staff" | "requester" | "system";
  readonly message: string;
  readonly createdAt: string;
}

export interface TicketDetail {
  readonly ticket: Ticket;
  readonly activity: readonly ActivityEntry[];
}

/** What the automations did at create time; returned by POST /api/tickets. */
export interface AutomationReport {
  readonly fallback: boolean;
  readonly routing: { readonly matched: boolean; readonly ruleNames: readonly string[]; readonly category: Category; readonly priority: Priority; readonly tags: readonly string[] };
  readonly faq: { readonly answered: boolean; readonly question: string };
  readonly flag: { readonly flagged: boolean; readonly reasons: readonly string[] };
  readonly actions: readonly string[];
}

export interface RoutingRule {
  readonly id: string;
  readonly name: string;
  readonly matchType: MatchType;
  readonly pattern: string;
  readonly category: Category;
  readonly priority: Priority;
  readonly tags: readonly string[];
  readonly position: number;
  readonly enabled: boolean;
  readonly hits: number;
}

export interface FaqEntry {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
  readonly keywords: string;
  readonly minMatches: number;
  readonly enabled: boolean;
  readonly hits: number;
}

export interface FlagRule {
  readonly id: string;
  readonly name: string;
  readonly kind: FlagKind;
  readonly terms: string;
  readonly slaHours: number;
  readonly enabled: boolean;
  readonly hits: number;
}

export interface Stats {
  readonly totalTickets: number;
  readonly openTickets: number;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly autoHandledCount: number;
  readonly autoHandledPercent: number;
  readonly needsHumanCount: number;
  readonly respondedCount: number;
  /** Median seconds from creation to first staff reply; 0 when nobody has replied (see respondedCount). */
  readonly medianFirstResponseSeconds: number;
  readonly routingRules: readonly { readonly id: string; readonly name: string; readonly enabled: boolean; readonly hits: number }[];
  readonly faqEntries: readonly { readonly id: string; readonly name: string; readonly enabled: boolean; readonly hits: number }[];
  readonly flagRules: readonly { readonly id: string; readonly name: string; readonly enabled: boolean; readonly hits: number }[];
}
