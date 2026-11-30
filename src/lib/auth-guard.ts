// Request-level enforcement for route handlers (the API is the enforcement; page gates are convenience).
import { NextResponse } from "next/server";
import { SESSION_COOKIE, VIEWER_COOKIE, clientIp, gateState, parseCookie, submitLimiter, verifySession, verifyViewerPass } from "./auth";

const NOT_CONFIGURED = "STAFF_PASSWORD is not configured";

export const tooManyRequests = (message: string, retryAfterSeconds: number) =>
  NextResponse.json({ error: message, retryAfterSeconds }, { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } });

/** True when this request carries a valid staff session (always false while the gate is off or misconfigured). */
export function hasStaffSession(req: Request): boolean {
  return gateState() === "on" && verifySession(parseCookie(req.headers.get("cookie"), SESSION_COOKIE));
}

/** True when this request carries an unexpired viewer pass for exactly this ticket (only honoured when the gate is on). */
export function hasViewerPass(req: Request, ticketId: string): boolean {
  return gateState() === "on" && verifyViewerPass(parseCookie(req.headers.get("cookie"), VIEWER_COOKIE), ticketId);
}

export const VERIFY_EMAIL_MESSAGE = "Verify your email to view this ticket";

/** Ticket read access: gate off, staff session, or a viewer pass for this ticket. Otherwise 401 with no ticket data (also when deployed but unconfigured). */
export function requireTicketViewer(req: Request, ticketId: string): NextResponse | null {
  if (gateState() === "off" || hasStaffSession(req) || hasViewerPass(req, ticketId)) return null;
  return NextResponse.json({ error: VERIFY_EMAIL_MESSAGE }, { status: 401 });
}

/** Returns a response to send instead of handling the request, or null to proceed. */
export function requireStaff(req: Request): NextResponse | null {
  const state = gateState();
  if (state === "off") return null;
  if (state === "misconfigured") return NextResponse.json({ error: NOT_CONFIGURED }, { status: 503 });
  if (hasStaffSession(req)) return null;
  return NextResponse.json({ error: "Staff sign-in required. POST the staff password to /api/auth/login first." }, { status: 401 });
}

/** Public ticket submission: 30 per hour per IP. Only enforced when deployed (the local factory evaluator creates many tickets). */
export function limitSubmissions(req: Request): NextResponse | null {
  if (gateState() === "off") return null;
  const ip = clientIp(req.headers);
  const { blocked, retryAfterSeconds } = submitLimiter.check(ip);
  if (blocked) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    return tooManyRequests(`Too many tickets submitted from this address. Please try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`, retryAfterSeconds);
  }
  submitLimiter.hit(ip);
  return null;
}
