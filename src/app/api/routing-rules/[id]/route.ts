import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth-guard";
import { badRequest, isUuid, notFound, readJson, serverError } from "@/lib/http";
import { updateRoutingRule } from "@/lib/issues";
import { parseRoutingRule } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = requireStaff(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound("Routing rule");
  const parsed = parseRoutingRule(await readJson(req), true);
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const item = await updateRoutingRule(id, parsed.value);
    return item ? NextResponse.json({ rule: item }) : notFound("Routing rule");
  } catch (err) {
    return serverError(err);
  }
}
