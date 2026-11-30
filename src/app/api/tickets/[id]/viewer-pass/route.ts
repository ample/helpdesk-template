import { NextResponse } from "next/server";
import { VIEWER_COOKIE, VIEWER_TTL_SECONDS, clientIp, emailsMatch, gateState, loginLimiter, signViewerPass } from "@/lib/auth";
import { VERIFY_EMAIL_MESSAGE, tooManyRequests } from "@/lib/auth-guard";
import { badRequest, isUuid, notFound, readJson, serverError } from "@/lib/http";
import { getTicketRequesterEmail } from "@/lib/issues";

export const dynamic = "force-dynamic";

const isHttps = (req: Request) => new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https";
const denied = () => NextResponse.json({ error: "That email does not match this ticket." }, { status: 401 });

/**
 * Exchange the ticket's requester email for an 8-hour, single-ticket viewer pass cookie. A pass only opens GET on that ticket
 * and authorizes requester follow-ups; it never enables PATCH, staff replies, or rule CRUD.
 * Wrong email (or unknown ticket, indistinguishably) -> 401 and counts toward the shared in-memory limiter: 10 per 15 min per IP.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  const state = gateState();
  if (state === "misconfigured") return NextResponse.json({ error: VERIFY_EMAIL_MESSAGE }, { status: 401 });

  const raw = await readJson(req);
  const posted = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).requesterEmail : undefined;
  if (typeof posted !== "string" || posted.trim() === "") return badRequest("requesterEmail is required.");
  if (state === "off") return NextResponse.json({ ok: true, gate: "off" }); // local/evaluator: detail is open, no pass needed

  const key = `viewer:${clientIp(req.headers)}`;
  const { blocked, retryAfterSeconds } = loginLimiter.check(key);
  if (blocked) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    return tooManyRequests(`Too many failed attempts. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`, retryAfterSeconds);
  }

  try {
    const onFile = await getTicketRequesterEmail(id);
    if (onFile === null || !emailsMatch(posted, onFile)) {
      loginLimiter.hit(key);
      return denied();
    }
  } catch (err) {
    return serverError(err);
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set({ name: VIEWER_COOKIE, value: signViewerPass(id), httpOnly: true, sameSite: "lax", secure: isHttps(req), path: "/", maxAge: VIEWER_TTL_SECONDS });
  return res;
}
