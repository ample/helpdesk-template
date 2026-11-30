import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth-guard";
import { badRequest, readJson, serverError } from "@/lib/http";
import { listFaqEntries, createFaqEntry } from "@/lib/issues";
import { parseNewFaq } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = requireStaff(req);
  if (denied) return denied;
  try {
    return NextResponse.json({ entries: await listFaqEntries() });
  } catch (err) {
    return serverError(err);
  }
}

export async function POST(req: Request) {
  const denied = requireStaff(req);
  if (denied) return denied;
  const parsed = parseNewFaq(await readJson(req));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    return NextResponse.json({ entry: await createFaqEntry(parsed.value) }, { status: 201 });
  } catch (err) {
    return serverError(err);
  }
}
