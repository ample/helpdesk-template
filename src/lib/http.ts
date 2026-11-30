// VERBATIM COPY-AS-IS from apps/tracker (blueprint v1.2 starter). The ONLY permitted edit: the noun in the notFound() message ("Issue not found." -> "<Entity> not found.").
import { NextResponse } from "next/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string): boolean => UUID_RE.test(s);

export const badRequest = (message: string) => NextResponse.json({ error: message }, { status: 400 });
export const notFound = (noun = "Ticket") => NextResponse.json({ error: `${noun} not found.` }, { status: 404 });

/** Maps unexpected failures to a clear, non-leaking message. Details are logged server-side only. */
export function serverError(err: unknown) {
  console.error("[api] error:", err);
  const code = (err as { code?: string } | null)?.code ?? "";
  const msg = err instanceof Error ? err.message : "";
  const dbDown =
    ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "57P01", "57P03", "08006", "08001"].includes(code) ||
    /timeout|terminat|connect|DATABASE_URL/i.test(msg);
  return NextResponse.json(
    {
      error: dbDown
        ? "The database is unavailable. Your existing data is untouched; please try again shortly."
        : "Something went wrong. Your existing data is untouched.",
    },
    { status: dbDown ? 503 : 500 },
  );
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}
