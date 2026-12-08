"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LIVE_LINK = { href: "/live", label: "Live" };

const STAFF_LINKS = [
  { href: "/", label: "Queue" },
  { href: "/tickets/new", label: "Submit" },
  { href: "/automations", label: "Automations" },
  { href: "/stats", label: "Stats" },
  LIVE_LINK,
];

export function NavLinks({ staff }: { staff: boolean }) {
  const pathname = usePathname();
  if (pathname === "/login") return null;
  const links = staff ? STAFF_LINKS : [{ href: "/tickets/new", label: "Submit" }, LIVE_LINK];
  return (
    <nav className="hd-nav">
      {links.map((l) => (
        <Link key={l.href} href={l.href} className={pathname === l.href ? "active" : ""}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
