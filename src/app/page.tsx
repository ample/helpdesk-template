import { requireStaffPage } from "@/lib/auth-page";
import { Dashboard } from "./dashboard";

export const dynamic = "force-dynamic";

export default async function Home() {
  await requireStaffPage();
  return <Dashboard />;
}
