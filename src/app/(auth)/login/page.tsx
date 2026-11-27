import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/auth/session";
import { AuthForm } from "@/components/auth/auth-form";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ twoFactor?: string }>;
}) {
  const ctx = await getAuthenticatedContext();
  if (ctx) {
    redirect("/");
  }
  const params = await searchParams;
  return <AuthForm mode="login" initialTwoFactor={params.twoFactor === "1"} />;
}
