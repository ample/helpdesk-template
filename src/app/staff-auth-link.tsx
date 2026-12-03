"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function StaffAuthLink() {
  const pathname = usePathname();
  if (pathname === "/login") return null;
  return <Link href="/login" className="hd-signin">Staff sign in</Link>;
}
