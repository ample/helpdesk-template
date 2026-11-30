import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth-guard";
import { badRequest, readJson, serverError } from "@/lib/http";
import { listFlagRules, createFlagRule } from "@/lib/issues";
import { parseNewFlagRule } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = requireStaff(req);
  if (denied) return denied;
  try {
    return NextResponse.json({ rules: await listFlagRules() });
  } catch (err) {
    return serverError(err);
  }
}

export async function POST(req: Request) {
  const denied = requireStaff(req);
  if (denied) return denied;
  const parsed = parseNewFlagRule(await readJson(req));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    return NextResponse.json({ rule: await createFlagRule(parsed.value) }, { status: 201 });
  } catch (err) {
    return serverError(err);
  }
}
