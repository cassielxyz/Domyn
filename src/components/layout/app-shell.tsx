"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ActivityIcon,
  FileClockIcon,
  GlobeIcon,
  LayoutDashboardIcon,
  LayersIcon,
  LogOutIcon,
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlugIcon,
  SettingsIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { AuthenticatedContext } from "@/lib/auth/session";
import { authClient } from "@/lib/auth/auth-client";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { WorkspaceSwitcher } from "./workspace-switcher";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  mobilePrimary?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboardIcon, mobilePrimary: true },
  { href: "/domains", label: "Domains", icon: GlobeIcon, mobilePrimary: true },
  { href: "/subdomains", label: "Subdomains", icon: LayersIcon, mobilePrimary: true },
  { href: "/providers", label: "Providers", icon: PlugIcon, mobilePrimary: true },
  { href: "/automation", label: "Automation", icon: ActivityIcon },
  { href: "/audit", label: "Audit Log", icon: FileClockIcon },
  { href: "/settings", label: "Settings", icon: SettingsIcon },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || "DM";
}

export function AppShell({
  context,
  children,
}: {
  context: AuthenticatedContext;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  const isRouteActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  async function handleSignOut() {
    await authClient.signOut();
    toast.success("Signed out.");
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground">
      {/* Desktop / Laptop Expandable Sidebar */}
      <aside
        aria-label="Primary navigation"
        className={cn(
          "hidden shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 lg:flex",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-border px-3">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-foreground"
          >
            <GlobeIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
            {!collapsed ? (
              <span className="truncate text-sm font-semibold tracking-tight">
                Domyn
              </span>
            ) : null}
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            {collapsed ? (
              <PanelLeftOpenIcon aria-hidden="true" className="size-4" />
            ) : (
              <PanelLeftCloseIcon aria-hidden="true" className="size-4" />
            )}
          </Button>
        </div>

        <div className="p-3">
          <WorkspaceSwitcher
            activeWorkspace={context.workspace}
            workspaces={context.workspaces}
            collapsed={collapsed}
          />
        </div>

        <Separator />

        <nav className="flex flex-1 flex-col gap-1 p-2">
          {NAV_ITEMS.map((item) => {
            const active = isRouteActive(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  collapsed && "justify-center px-0",
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {!collapsed ? <span className="truncate">{item.label}</span> : null}
              </Link>
            );
          })}
        </nav>

        <Separator />

        <div className="p-3">
          <div
            className={cn(
              "flex items-center gap-2.5",
              collapsed && "justify-center",
            )}
          >
            <Avatar className="size-8 shrink-0 border border-border">
              <AvatarFallback className="bg-muted text-xs font-medium text-foreground">
                {getInitials(context.user.name)}
              </AvatarFallback>
            </Avatar>
            {!collapsed ? (
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-xs font-medium text-foreground">
                  {context.user.name}
                </span>
                <span className="truncate text-[11px] text-muted-foreground capitalize">
                  {context.role}
                </span>
              </div>
            ) : null}
            {!collapsed ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Sign out"
                onClick={handleSignOut}
              >
                <LogOutIcon aria-hidden="true" className="size-4" />
              </Button>
            ) : null}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border bg-card px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* Tablet / Mobile Drawer Nav */}
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Open navigation menu"
                  className="min-h-11 min-w-11 lg:hidden"
                >
                  <MenuIcon aria-hidden="true" className="size-4" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 p-0">
                <SheetHeader className="border-b border-border px-4 py-3.5 text-left">
                  <SheetTitle className="flex items-center gap-2 text-base">
                    <GlobeIcon aria-hidden="true" className="size-4 text-primary" />
                    <span>Domyn</span>
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    Workspace navigation menu
                  </SheetDescription>
                </SheetHeader>
                <div className="flex flex-col gap-4 p-4">
                  <WorkspaceSwitcher
                    activeWorkspace={context.workspace}
                    workspaces={context.workspaces}
                  />
                  <nav className="flex flex-col gap-1">
                    {NAV_ITEMS.map((item) => {
                      const active = isRouteActive(item.href);
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMobileMenuOpen(false)}
                          className={cn(
                            "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium",
                            active
                              ? "bg-accent text-accent-foreground"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground",
                          )}
                        >
                          <Icon aria-hidden="true" className="size-4 shrink-0" />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </nav>
                </div>
              </SheetContent>
            </Sheet>

            <Link href="/" className="flex items-center gap-2 lg:hidden">
              <GlobeIcon aria-hidden="true" className="size-4 text-primary" />
              <span className="text-sm font-semibold tracking-tight">Domyn</span>
            </Link>

            <div className="hidden items-center gap-2 lg:flex">
              <span className="text-xs text-muted-foreground">Workspace</span>
              <span aria-hidden="true" className="text-border">/</span>
              <span className="text-sm font-medium text-foreground">
                {context.workspace.name}
              </span>
              <Badge variant="outline" className="capitalize">
                {context.role}
              </Badge>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className="hidden text-xs font-normal text-muted-foreground sm:inline-flex"
            >
              {process.env.NEXT_PUBLIC_PROVIDER_MODE === "live"
                ? "Live APIs"
                : "Verified Sandbox"}
            </Badge>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Account menu"
                  className="min-h-10 gap-2 px-2"
                >
                  <Avatar className="size-7 border border-border">
                    <AvatarFallback className="bg-muted text-[11px] font-medium text-foreground">
                      {getInitials(context.user.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-32 truncate text-xs font-medium sm:inline">
                    {context.user.name}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="flex flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">
                    {context.user.name}
                  </span>
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {context.user.email}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem asChild>
                    <Link href="/settings">Workspace & Security</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/audit">Audit Log</Link>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={handleSignOut}>
                    <LogOutIcon aria-hidden="true" className="size-4" />
                    <span>Sign Out</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main
          id="main-content"
          className="flex-1 px-4 pt-5 pb-24 lg:px-8 lg:py-6"
        >
          <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
            {children}
          </div>
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Mobile quick navigation"
          className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t border-border bg-card px-1 pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          {NAV_ITEMS.filter((item) => item.mobilePrimary).map((item) => {
            const active = isRouteActive(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-12 min-w-14 flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-[11px] font-medium",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <Icon aria-hidden="true" className="size-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex min-h-12 min-w-14 flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-[11px] font-medium text-muted-foreground"
          >
            <MenuIcon aria-hidden="true" className="size-4" />
            <span>More</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
