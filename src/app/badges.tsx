import { categoryLabel, priorityLabel, statusLabel } from "@/lib/format";
import type { Priority, Ticket } from "@/lib/types";

/** Status/category/priority pills plus the two automation flags. Raw values are never shown as text (CV-13). */
export function TicketBadges({ ticket }: { ticket: Ticket }) {
  return (
    <span className="badges">
      <em className={`badge badge-${ticket.status}`}>{statusLabel(ticket.status)}</em>
      <em className="badge badge-cat">{categoryLabel(ticket.category)}</em>
      {ticket.priority === "high" ? <em className="badge badge-high">{priorityLabel(ticket.priority)} priority</em> : null}
      {ticket.needsHuman ? <em className="badge badge-human">Needs a person</em> : null}
      {ticket.autoHandled ? <em className="badge badge-auto">Auto-handled</em> : null}
      {ticket.tags.map((t) => (
        <em key={t} className="badge badge-tag">
          {t}
        </em>
      ))}
    </span>
  );
}

export function PriorityDot({ priority }: { priority: Priority }) {
  const cls = priority === "high" ? "dot dot-high" : priority === "normal" ? "dot dot-normal" : "dot dot-low";
  return <span className="pri-label"><span className={cls} />{priorityLabel(priority)}</span>;
}
