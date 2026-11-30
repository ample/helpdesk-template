import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth-guard";
import { serverError } from "@/lib/http";
import { getStats } from "@/lib/issues";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = requireStaff(req);
  if (denied) return denied;
  try {
    return NextResponse.json({ stats: await getStats() });
  } catch (err) {
    return serverError(err);
  }
}
