import { requireStaffPage } from "@/lib/auth-page";
import { StatsView } from "../stats-view";

export const dynamic = "force-dynamic";

export default async function StatsPage() {
  await requireStaffPage();
  return (
    <main className="page page-wide">
      <h1 className="page-title">Stats</h1>
      <StatsView />
    </main>
  );
}
