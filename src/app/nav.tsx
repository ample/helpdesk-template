import Link from "next/link";
import { gateState } from "@/lib/auth";
import { isStaffViewer } from "@/lib/auth-page";
import { LogoutButton } from "./logout-button";
import { NavLinks } from "./nav-links";
import { StaffAuthLink } from "./staff-auth-link";

export async function Nav() {
  const staff = await isStaffViewer();
  const gated = gateState() !== "off";
  return (
    <header className="hd" aria-label="Main">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v11H9l-5 4V5z" /><path d="M8 9h8M8 12h5" /></svg>
        </span>
        <span className="brand-name">Helpdesk</span>
      </div>
      <NavLinks staff={staff} />
      <div className="hd-right">
        {staff ? (
          <button type="button" className="cmdk" data-cmdk-trigger aria-label="Search or jump to">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <span className="cmdk-text">Search or jump to…</span>
            <kbd className="kbd">⌘K</kbd>
          </button>
        ) : null}
        {staff ? (
          <span className="icon-btn bell" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M10 20h4" /></svg>
          </span>
        ) : null}
        {gated ? (staff ? <LogoutButton /> : <StaffAuthLink />) : null}
        {staff ? <span className="avatar" aria-hidden="true">S</span> : null}
      </div>
    </header>
  );
}
