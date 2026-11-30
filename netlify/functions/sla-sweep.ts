// Netlify Scheduled Function: every 15 minutes, flags tickets with no staff reply past the SLA window.
// It calls the same sweepSla() the app runs lazily on reads, so the rule cannot drift. sweepSla only flips
// needs_human false -> true (and logs once on that transition), so repeated or concurrent runs add nothing.
import { sweepSla } from "../../src/lib/issues";

export const config = { schedule: "*/15 * * * *" };

/** Runs one sweep through the approved data module (it owns the pooled connection). */
export async function runSweep(): Promise<void> {
  await sweepSla();
}

export default async function handler(): Promise<Response> {
  try {
    await runSweep();
    console.log("[sla-sweep] done");
    return new Response("ok");
  } catch (err) {
    console.error("[sla-sweep] failed:", err instanceof Error ? err.message : err);
    return new Response("sweep failed", { status: 500 });
  }
}
