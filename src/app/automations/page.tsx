import { requireStaffPage } from "@/lib/auth-page";
import { Automations } from "../automations";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  await requireStaffPage();
  return <Automations />;
}
