import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth-guard";
import { badRequest, isUuid, notFound, readJson, serverError } from "@/lib/http";
import { getTicketDetail, updateTicket } from "@/lib/issues";
import { parseUpdateTicket } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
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
