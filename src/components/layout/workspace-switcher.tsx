"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Building2Icon, CheckIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import type { WorkspaceMembershipSummary } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

export function WorkspaceSwitcher({
  activeWorkspace,
  workspaces,
  collapsed = false,
}: {
  activeWorkspace: WorkspaceMembershipSummary;
  workspaces: WorkspaceMembershipSummary[];
  collapsed?: boolean;
}) {
  const router = useRouter();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [isPending, setIsPending] = React.useState(false);

  async function handleSwitch(workspaceId: string) {
    if (workspaceId === activeWorkspace.id) return;
    const res = await fetch("/api/workspaces", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId }),
    });
    if (!res.ok) {
      toast.error("Could not switch workspace.");
      return;
    }
    toast.success("Switched workspace.");
    router.refresh();
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) {
      setNameError("Workspace name must be at least 2 characters.");
      return;
    }
    setNameError(null);
    setIsPending(true);
    try {
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setNameError(data.error ?? "Failed to create workspace.");
        return;
      }
      setCreateOpen(false);
      setName("");
      toast.success("Workspace created.");
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Active workspace: ${activeWorkspace.name}`}
            className="min-h-10 w-full justify-between gap-2 border-border bg-card px-2.5 text-left font-normal"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Building2Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              {!collapsed ? (
                <span className="truncate text-sm font-medium text-foreground">
                  {activeWorkspace.name}
                </span>
              ) : null}
            </span>
            {!collapsed ? (
              <ChevronsUpDownIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            ) : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <DropdownMenuGroup>
            {workspaces.map((ws) => (
              <DropdownMenuItem
                key={ws.id}
                onSelect={() => handleSwitch(ws.id)}
                className="flex items-center justify-between gap-2"
              >
                <span className="min-w-0 truncate">{ws.name}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="capitalize">{ws.role}</span>
                  {ws.id === activeWorkspace.id ? (
                    <CheckIcon aria-hidden="true" className="size-3.5 text-primary" />
                  ) : null}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => setCreateOpen(true)}>
              <PlusIcon aria-hidden="true" className="size-4" />
              <span>New Workspace</span>
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Workspace</DialogTitle>
            <DialogDescription>
              Isolate provider credentials, domains, and automation workflows per workspace.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <FieldGroup>
              <Field data-invalid={Boolean(nameError)}>
                <FieldLabel htmlFor="ws-name">Workspace name</FieldLabel>
                <Input
                  id="ws-name"
                  name="workspaceName"
                  placeholder="Acme Production…"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={Boolean(nameError)}
                />
                <FieldError>{nameError}</FieldError>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? <Spinner data-icon="inline-start" /> : null}
                {isPending ? "Creating…" : "Create Workspace"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
