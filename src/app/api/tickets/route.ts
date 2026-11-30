import { NextResponse } from "next/server";
import { limitSubmissions, requireStaff } from "@/lib/auth-guard";
import { badRequest, readJson, serverError } from "@/lib/http";
import { createTicket, listTickets } from "@/lib/issues";
import { parseCreateTicket, parseTicketFilter } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = requireStaff(req);
  if (denied) return denied;
  const filter = parseTicketFilter(new URL(req.url).searchParams);
  if (!filter.ok) return badRequest(filter.error);
  try {
    return NextResponse.json({ tickets: await listTickets(filter.value) });
  } catch (err) {
    return serverError(err);
  }
}

/** Validates first: a rejected ticket runs no automations and creates nothing. */
export async function POST(req: Request) {
  const limited = limitSubmissions(req);
  if (limited) return limited;
  const parsed = parseCreateTicket(await readJson(req));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const { ticket, automation } = await createTicket(parsed.value);
    return NextResponse.json({ ticket, automation }, { status: 201 });
  } catch (err) {
    return serverError(err);
  }
}
