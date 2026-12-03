import { redirect } from "next/navigation";
import { gateState } from "@/lib/auth";
import { isStaffViewer } from "@/lib/auth-page";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const state = gateState();
  if (state === "off" || (await isStaffViewer())) redirect("/");
  return (
    <main className="login-page">
      <div className="card login-card">
        <h1 className="page-title login-title">Staff access</h1>
        {state === "misconfigured" ? (
          <p role="alert" className="error-banner">
            STAFF_PASSWORD is not configured. Staff areas stay locked until it is set. In Netlify: Site configuration &rarr; Environment
            variables, add STAFF_PASSWORD (and SESSION_SECRET), then redeploy. Customers can still submit tickets.
          </p>
        ) : (
          <LoginForm />
        )}
      </div>
    </main>
  );
}
