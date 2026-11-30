import Link from "next/link";
import { gateState } from "@/lib/auth";
import { isStaffViewer } from "@/lib/auth-page";
import { LogoutButton } from "./logout-button";

const STAFF_LINKS = [
  { href: "/", label: "Queue" },
  { href: "/automations", label: "Automations" },
  { href: "/stats", label: "Stats" },
];

export async function Nav() {
  const staff = await isStaffViewer();
  const gated = gateState() !== "off";
  return (
    <nav className="nav" aria-label="Main">
      <span className="nav-brand">Helpdesk</span>
      {staff ? STAFF_LINKS.slice(0, 1).map((l) => <Link key={l.href} href={l.href} className="nav-link">{l.label}</Link>) : null}
      <Link href="/tickets/new" className="nav-link">Submit a ticket</Link>
      {staff ? STAFF_LINKS.slice(1).map((l) => <Link key={l.href} href={l.href} className="nav-link">{l.label}</Link>) : null}
      {gated ? (staff ? <LogoutButton /> : <Link href="/login" className="nav-link">Staff sign in</Link>) : null}
    </nav>
  );
}
