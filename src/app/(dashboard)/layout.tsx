import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/auth/session";
import { AppShell } from "@/components/layout/app-shell";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await getAuthenticatedContext();
  if (!context) {
    redirect("/login");
  }

  return <AppShell context={context}>{children}</AppShell>;
}
