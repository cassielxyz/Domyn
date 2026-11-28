import { redirect } from "next/navigation";

export default function HomeRedirectPage() {
  // Uncompleted workspaces are intercepted by DashboardLayout to render only the 5-step login wizard;
  // completed workspaces land straight on Unified Domain Manager while Account/Overview lives under /settings.
  redirect("/domains");
}
