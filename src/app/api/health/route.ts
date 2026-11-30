import { NextResponse } from "next/server";
import { pingDb } from "@/lib/issues";
import pkg from "../../../../package.json";

export const dynamic = "force-dynamic";

/** Liveness + DB reachability. Never includes connection details or error text. */
export async function GET() {
  try {
    await pingDb();
    return NextResponse.json({ ok: true, db: true, version: pkg.version });
  } catch (err) {
    console.error("[health] database check failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, db: false, version: pkg.version }, { status: 503 });
  }
}
