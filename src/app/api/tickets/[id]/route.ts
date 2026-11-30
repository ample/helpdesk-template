import { NextResponse } from "next/server";
import { requireStaff, requireTicketViewer } from "@/lib/auth-guard";
import { badRequest, isUuid, notFound, readJson, serverError } from "@/lib/http";
import { getTicketDetail, updateTicket } from "@/lib/issues";
import { parseUpdateTicket } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Staff session or a viewer pass for this ticket only; a bare UUID reveals nothing (401, never 404, so existence is not probeable). */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  const denied = requireTicketViewer(req, id);
  if (denied) return denied;
  try {
    const detail = await getTicketDetail(id);
    return detail ? NextResponse.json(detail) : notFound();
  } catch (err) {
    return serverError(err);
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  const denied = requireStaff(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  const parsed = parseUpdateTicket(await readJson(req));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const ticket = await updateTicket(id, parsed.value);
    return ticket ? NextResponse.json({ ticket }) : notFound();
  } catch (err) {
    return serverError(err);
  }
}
