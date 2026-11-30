import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth-guard";
import { badRequest, isUuid, notFound, readJson, serverError } from "@/lib/http";
import { updateFaqEntry } from "@/lib/issues";
import { parseFaq } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = requireStaff(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound("FAQ entry");
  const parsed = parseFaq(await readJson(req), true);
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const item = await updateFaqEntry(id, parsed.value);
    return item ? NextResponse.json({ entry: item }) : notFound("FAQ entry");
  } catch (err) {
    return serverError(err);
  }
}
