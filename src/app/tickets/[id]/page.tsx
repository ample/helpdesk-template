import { isStaffViewer } from "@/lib/auth-page";
import { TicketDetailView } from "../../ticket-detail";

export const dynamic = "force-dynamic";

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TicketDetailView id={id} staff={await isStaffViewer()} />;
}
