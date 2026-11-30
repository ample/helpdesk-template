import { hasViewerPassFor, isStaffViewer } from "@/lib/auth-page";
import { TicketDetailView } from "../../ticket-detail";

export const dynamic = "force-dynamic";

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const staff = await isStaffViewer();
  // No ticket data is rendered or fetched for a visitor without a staff session or a viewer pass: they get the email step.
  return <TicketDetailView id={id} staff={staff} verified={staff || (await hasViewerPassFor(id))} />;
}
