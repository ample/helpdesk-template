import { requireStaff } from "@/lib/auth-guard";
import { serverError } from "@/lib/http";
import { exportTickets } from "@/lib/issues";

export const dynamic = "force-dynamic";

/** Bare JSON array of every ticket (with its replies), oldest first. */
export async function GET(req: Request) {
  const denied = requireStaff(req);
  if (denied) return denied;
  try {
    const tickets = await exportTickets();
    return new Response(JSON.stringify(tickets, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": 'attachment; filename="tickets-export.json"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return serverError(err);
  }
}
