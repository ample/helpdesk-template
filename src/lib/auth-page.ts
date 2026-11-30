// Server-component helpers: page gates redirect to /login. Convenience only; the API routes enforce.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, gateState, verifySession } from "./auth";

/** Staff controls are shown when the gate is off (local) or the viewer holds a valid session. */
export async function isStaffViewer(): Promise<boolean> {
  const state = gateState();
  if (state === "off") return true;
  if (state === "misconfigured") return false;
  return verifySession((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function requireStaffPage(): Promise<void> {
  if (await isStaffViewer()) return;
  redirect(gateState() === "misconfigured" ? "/login?configure=1" : "/login");
}
