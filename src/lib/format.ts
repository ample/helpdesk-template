// COPY from apps/tracker (blueprint v1.2 starter). formatCreated() is verbatim copy-as-is. ADAPT ONLY the Status import and STATUS_LABELS/statusLabel() to the app's statuses (CV-13).
import type { Category, Priority, Status } from "./types";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const STATUS_LABELS: Readonly<Record<Status, string>> = {
  new: "New",
  in_progress: "In progress",
  answered: "Answered",
  closed: "Closed",
};

const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  billing: "Billing",
  bug: "Bug",
  "how-to": "How-to",
  account: "Account",
  refund: "Refund",
  other: "Other",
};

const PRIORITY_LABELS: Readonly<Record<Priority, string>> = { low: "Low", normal: "Normal", high: "High" };

export const categoryLabel = (c: Category): string => CATEGORY_LABELS[c];
export const priorityLabel = (p: Priority): string => PRIORITY_LABELS[p];

/** "45s", "12m", "3h 20m", "2d 4h" for a duration in seconds; "n/a" when there is no data. */
export function formatDuration(seconds: number): string {
  if (!(seconds > 0)) return "n/a";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** Plain timestamp for thread/activity entries: "Nov 29, 2:05 PM". */
export function formatStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "recently";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function statusLabel(status: Status): string {
  return STATUS_LABELS[status];
}

/** Friendly, relative-ish creation time: "Created 5m ago", "Created Nov 29". `now` is injectable for tests. */
/** Short relative time for queue rows: "2m ago", "1h ago", "3d ago". */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "recently";
  const age = now.getTime() - d.getTime();
  if (age < MINUTE_MS) return "just now";
  if (age < HOUR_MS) return `${Math.floor(age / MINUTE_MS)}m ago`;
  if (age < DAY_MS) return `${Math.floor(age / HOUR_MS)}h ago`;
  return `${Math.floor(age / DAY_MS)}d ago`;
}

/** Display-only ticket ID: HD-<first 4 hex chars>. No DB change. */
export function displayId(id: string): string {
  return `HD-${id.slice(0, 4)}`;
}

export function formatCreated(iso: string, now: Date = new Date()): string {
  const created = new Date(iso);
  if (Number.isNaN(created.getTime())) return "Created recently";

  const age = now.getTime() - created.getTime();
  if (age < MINUTE_MS) return "Created just now";
  if (age < HOUR_MS) return `Created ${Math.floor(age / MINUTE_MS)}m ago`;
  if (age < DAY_MS) return `Created ${Math.floor(age / HOUR_MS)}h ago`;

  const sameYear = created.getFullYear() === now.getFullYear();
  const date = created.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `Created ${date}`;
}
