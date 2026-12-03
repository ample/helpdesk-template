"use client";

import { useRouter } from "next/navigation";
import { api } from "./api-client";

export function LogoutButton() {
  const router = useRouter();
  async function logout() {
    await api.logout().catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }
  return <button type="button" className="hd-signout" onClick={() => void logout()}>Sign out</button>;
}
