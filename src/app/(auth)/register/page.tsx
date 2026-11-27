import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/auth/session";
import { AuthForm } from "@/components/auth/auth-form";

export default async function RegisterPage() {
  const ctx = await getAuthenticatedContext();
  if (ctx) {
    redirect("/");
  }
  return <AuthForm mode="register" />;
}
