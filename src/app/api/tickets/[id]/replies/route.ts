import { NextResponse } from "next/server";
import { emailsMatch, gateState } from "@/lib/auth";
import { hasStaffSession, hasViewerPass, requireStaff } from "@/lib/auth-guard";
import { badRequest, isUuid, notFound, readJson, serverError } from "@/lib/http";
import { addReply, getTicketRequesterEmail } from "@/lib/issues";
import { parseReply } from "@/lib/validation";

export const dynamic = "force-dynamic";

const FORBIDDEN = "To follow up, send the requesterEmail this ticket was submitted with.";

/**
 * author "staff" answers the ticket (staff session required when the gate is on).
 * author "requester" is a follow-up (reopens answered/closed tickets); when the gate is on it must carry a requesterEmail
 * matching the ticket's, unless the caller holds a staff session (staff logging a follow-up on someone's behalf) or a viewer pass for this ticket.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  const raw = await readJson(req);
  const parsed = parseReply(raw);
  if (!parsed.ok) return badRequest(parsed.error);

  if (parsed.value.author === "staff") {
    const denied = requireStaff(req);
    if (denied) return denied;
  }

  try {
    if (parsed.value.author === "requester" && gateState() !== "off" && !hasStaffSession(req) && !hasViewerPass(req, id)) {
      const posted = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).requesterEmail : undefined;
      const onFile = await getTicketRequesterEmail(id);
      if (onFile === null) return notFound();
      if (typeof posted !== "string" || !emailsMatch(posted, onFile)) return NextResponse.json({ error: FORBIDDEN }, { status: 403 });
    }
    const result = await addReply(id, parsed.value);
    return result ? NextResponse.json(result, { status: 201 }) : notFound();
  } catch (err) {
    return serverError(err);
  }
}
