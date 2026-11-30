import { redirect } from "next/navigation";
import { gateState } from "@/lib/auth";
import { isStaffViewer } from "@/lib/auth-page";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const state = gateState();
  if (state === "off" || (await isStaffViewer())) redirect("/");
  if (state === "misconfigured") {
    return (
      <main className="page">
        <h1 className="page-title">Staff sign in</h1>
        <p role="alert" className="error-banner">
          STAFF_PASSWORD is not configured. Staff areas stay locked until it is set. In Netlify: Site configuration &rarr; Environment
          variables, add STAFF_PASSWORD (and SESSION_SECRET), then redeploy. Customers can still submit tickets.
        </p>
      </main>
    );
  }
  return (
    <main className="page">
      <h1 className="page-title">Staff sign in</h1>
      <LoginForm />
    </main>
  );
}
