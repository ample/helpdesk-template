import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, clientIp, loginLimiter, passwordMatches, signSession } from "@/lib/auth";
import { tooManyRequests } from "@/lib/auth-guard";
import { badRequest, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

const isHttps = (req: Request) => new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https";

/** Shared staff passphrase. Failed attempts count toward 10 per 15 minutes per IP; the 11th gets 429 even with the right password. */
export async function POST(req: Request) {
  if (!process.env.STAFF_PASSWORD) return NextResponse.json({ error: "STAFF_PASSWORD is not configured" }, { status: 503 });

  const ip = clientIp(req.headers);
  const { blocked, retryAfterSeconds } = loginLimiter.check(ip);
  if (blocked) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    return tooManyRequests(`Too many failed sign-in attempts. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`, retryAfterSeconds);
  }

  const raw = await readJson(req);
  const password = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).password : undefined;
  if (typeof password !== "string" || password === "") return badRequest("Password is required.");

  if (!passwordMatches(password)) {
    loginLimiter.hit(ip);
    return NextResponse.json({ error: "Incorrect password." }, { status: 401 });
  }

  loginLimiter.reset(ip);
  const res = NextResponse.json({ ok: true });
  res.cookies.set({
    name: SESSION_COOKIE,
    value: signSession(),
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(req),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return res;
}
