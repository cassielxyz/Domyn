"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2Icon,
  LayersIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";
import type { SubdomainListItem } from "@/lib/automation/workflows/subdomain-provision";
import type { WorkspaceVercelProjectItem } from "@/lib/automation/workflows/vercel-attach";
import type { DomainListItem } from "@/lib/sync/discovery";
import { StatusBadge, statusToneFromValue } from "@/components/shared/status-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const PRESET_LABELS = ["app", "portfolio", "api", "blog", "dashboard"] as const;

export function SubdomainsClient({
  initialSubdomains,
  domains,
  projects,
  initialDomainId,
  canManage,
}: {
  initialSubdomains: SubdomainListItem[];
  domains: DomainListItem[];
  projects: WorkspaceVercelProjectItem[];
  initialDomainId: string | null;
  canManage: boolean;
}) {
  const router = useRouter();
  const [subdomains, setSubdomains] = React.useState(initialSubdomains);
  const [search, setSearch] = React.useState("");
  const [filterDomainId, setFilterDomainId] = React.useState<string>(
    initialDomainId ?? "all",
  );

  // Create Dialog state
  const [createOpen, setCreateOpen] = React.useState(false);
  const [domainId, setDomainId] = React.useState<string>(
    initialDomainId ?? domains[0]?.id ?? "",
  );
  const [label, setLabel] = React.useState("");
  const [targetMode, setTargetMode] = React.useState<"vercel" | "custom">(
    projects.length > 0 ? "vercel" : "custom",
  );
  const [vercelProjectId, setVercelProjectId] = React.useState<string>(
    projects[0]?.id ?? "",
  );
  const [customType, setCustomType] = React.useState<"CNAME" | "A" | "AAAA">("CNAME");
  const [customValue, setCustomValue] = React.useState("");
  const [customProxied, setCustomProxied] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);

  // Edit / Reassign Dialog state
  const [editTarget, setEditTarget] = React.useState<SubdomainListItem | null>(
    null,
  );
  const [editMode, setEditMode] = React.useState<"vercel" | "custom">("vercel");
  const [editProjectId, setEditProjectId] = React.useState<string>("");
  const [editCustomType, setEditCustomType] = React.useState<"CNAME" | "A" | "AAAA">("CNAME");
  const [editCustomValue, setEditCustomValue] = React.useState("");
  const [editError, setEditError] = React.useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = React.useState(false);

  // Inspect DNS / Verify / Delete state
  const [inspectTarget, setInspectTarget] =
    React.useState<SubdomainListItem | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<SubdomainListItem | null>(null);
  const [verifyingId, setVerifyingId] = React.useState<string | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  async function refreshList() {
    const res = await fetch("/api/subdomains");
    if (res.ok) {
      const data = (await res.json()) as { subdomains: SubdomainListItem[] };
      setSubdomains(data.subdomains);
    }
    router.refresh();
  }

  function openCreateDialog() {
    setFormError(null);
    setLabel("");
    if (!domainId && domains[0]) setDomainId(domains[0].id);
    if (!vercelProjectId && projects[0]) setVercelProjectId(projects[0].id);
    setTargetMode(projects.length > 0 ? "vercel" : "custom");
    setCustomValue("");
    setCustomProxied(false);
    setCreateOpen(true);
  }

  function openEditDialog(item: SubdomainListItem) {
    setEditError(null);
    setEditTarget(item);
    const hasVercel = Boolean(item.vercelProjectId);
    setEditMode(hasVercel || projects.length > 0 ? "vercel" : "custom");
    setEditProjectId(item.vercelProjectId ?? projects[0]?.id ?? "");
    setEditCustomType(item.targetType);
    setEditCustomValue(item.targetValue);
  }

  async function handleCreateSubdomain(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!domainId) {
      setFormError("Select a root domain first.");
      return;
    }
    if (!label.trim()) {
      setFormError("Enter a subdomain label (e.g. app or api).");
      return;
    }
    if (targetMode === "vercel" && !vercelProjectId) {
      setFormError("Select a Vercel project or switch to Custom DNS Target.");
      return;
    }
    if (targetMode === "custom" && !customValue.trim()) {
      setFormError("Enter a valid DNS target hostname or IP address.");
      return;
    }

    setIsCreating(true);
    try {
      const res = await fetch("/api/subdomains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domainId,
          label: label.trim().toLowerCase(),
          vercelProjectId: targetMode === "vercel" ? vercelProjectId : null,
          vercelProjectName:
            targetMode === "vercel"
              ? (projects.find((p) => p.id === vercelProjectId)?.name ?? null)
              : null,
          targetType: targetMode === "custom" ? customType : undefined,
          targetValue: targetMode === "custom" ? customValue.trim() : undefined,
          proxied: targetMode === "custom" ? customProxied : false,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        subdomain?: SubdomainListItem;
        error?: string;
      };
      if (!res.ok || !data.subdomain) {
        setFormError(data.error ?? "Could not create subdomain.");
        return;
      }

      toast.success(
        `Created ${data.subdomain.fqdn} (${data.subdomain.status.replace(/_/g, " ")}).`,
      );
      setCreateOpen(false);
      await refreshList();
    } finally {
      setIsCreating(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);

    if (editMode === "vercel" && !editProjectId) {
      setEditError("Select a target Vercel project.");
      return;
    }
    if (editMode === "custom" && !editCustomValue.trim()) {
      setEditError("Enter a valid DNS target.");
      return;
    }

    setIsSavingEdit(true);
    try {
      const res = await fetch(
        `/api/subdomains/${encodeURIComponent(editTarget.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vercelProjectId: editMode === "vercel" ? editProjectId : null,
            vercelProjectName:
              editMode === "vercel"
                ? (projects.find((p) => p.id === editProjectId)?.name ?? null)
                : null,
            targetType: editMode === "custom" ? editCustomType : undefined,
            targetValue:
              editMode === "custom" ? editCustomValue.trim() : undefined,
          }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        subdomain?: SubdomainListItem;
        error?: string;
      };
      if (!res.ok || !data.subdomain) {
        setEditError(data.error ?? "Could not update subdomain mapping.");
        return;
      }

      toast.success(`Updated mapping for ${data.subdomain.fqdn}.`);
      setEditTarget(null);
      await refreshList();
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleVerify(item: SubdomainListItem) {
    setVerifyingId(item.id);
    try {
      const res = await fetch(
        `/api/subdomains/${encodeURIComponent(item.id)}/verify`,
        { method: "POST" },
      );
      const data = (await res.json().catch(() => ({}))) as {
        subdomain?: SubdomainListItem;
        error?: string;
      };
      if (!res.ok || !data.subdomain) {
        toast.error(data.error ?? "Verification failed.");
        return;
      }
      toast.success(
        `${data.subdomain.fqdn}: ${data.subdomain.status.replace(/_/g, " ")}`,
      );
      await refreshList();
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(
        `/api/subdomains/${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" },
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to remove subdomain.");
        return;
      }
      toast.success(`Removed ${deleteTarget.fqdn}.`);
      setDeleteTarget(null);
      await refreshList();
    } finally {
      setIsDeleting(false);
    }
  }

  const filtered = subdomains.filter((s) => {
    if (filterDomainId !== "all" && s.domainId !== filterDomainId) return false;
    if (search.trim() && !s.fqdn.includes(search.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  const selectedRoot = domains.find((d) => d.id === domainId);

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Subdomain Manager
            </h1>
            <Badge variant="outline" className="tabular-nums font-normal">
              {filtered.length} subdomain{filtered.length === 1 ? "" : "s"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Provision app, portfolio, api, blog, and dashboard subdomains with collision-safe Cloudflare DNS and Vercel verification.
          </p>
        </div>

        {canManage ? (
          <Button
            type="button"
            disabled={domains.length === 0}
            onClick={openCreateDialog}
          >
            <PlusIcon className="size-4" aria-hidden="true" />
            <span>Create Subdomain</span>
          </Button>
        ) : null}
      </div>

      {/* Filter Bar */}
      <Card className="border-border bg-card shadow-none">
        <CardContent className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-12">
          <div className="relative sm:col-span-7">
            <SearchIcon
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subdomains…"
              aria-label="Search subdomains"
              className="pl-9"
            />
          </div>
          <div className="sm:col-span-5">
            <Select value={filterDomainId} onValueChange={setFilterDomainId}>
              <SelectTrigger className="w-full" aria-label="Filter by root domain">
                <SelectValue placeholder="All root domains" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All root domains</SelectItem>
                  {domains.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.fqdn}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Empty State or Data Views */}
      {filtered.length === 0 ? (
        <Empty className="border border-dashed border-border bg-card py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayersIcon className="size-5" aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {domains.length === 0
                ? "Sync a root domain first"
                : "No subdomains configured"}
            </EmptyTitle>
            <EmptyDescription>
              {domains.length === 0
                ? "Discover or add at least one root domain before provisioning subdomains."
                : "Create a subdomain like app, portfolio, api, blog, or dashboard mapped to Vercel or a custom DNS target."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex flex-wrap items-center justify-center gap-2">
            {domains.length === 0 ? (
              <Button asChild variant="outline">
                <Link href="/domains">Go to Domains</Link>
              </Button>
            ) : canManage ? (
              <Button type="button" onClick={openCreateDialog}>
                <PlusIcon className="size-4" aria-hidden="true" />
                <span>Create Subdomain</span>
              </Button>
            ) : null}
          </EmptyContent>
        </Empty>
      ) : (
        <>
          {/* Desktop / Tablet Table */}
          <Card className="hidden border-border bg-card shadow-none md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subdomain</TableHead>
                  <TableHead>Vercel Project</TableHead>
                  <TableHead>DNS Target</TableHead>
                  <TableHead>SSL</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-mono text-sm font-medium text-foreground">
                          {item.fqdn}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          Root: {item.rootDomainFqdn}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-foreground">
                      {item.vercelProjectName ? (
                        <div className="flex flex-col">
                          <span className="font-medium">
                            {item.vercelProjectName}
                          </span>
                          {item.teamName ? (
                            <span className="text-xs text-muted-foreground">
                              {item.teamName}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Custom DNS</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-52 font-mono text-xs text-muted-foreground">
                      <span className="truncate block">
                        {item.targetType} → {item.targetValue}
                      </span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={statusToneFromValue(item.sslStatus)}
                        label={item.sslStatus}
                      />
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={statusToneFromValue(item.status)}
                        label={item.status.replace(/_/g, " ")}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setInspectTarget(item)}
                        >
                          DNS
                        </Button>
                        {canManage ? (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={verifyingId === item.id}
                              onClick={() => void handleVerify(item)}
                            >
                              {verifyingId === item.id ? "Checking…" : "Verify"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditDialog(item)}
                            >
                              Reassign
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              onClick={() => setDeleteTarget(item)}
                            >
                              Remove
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile Stacked Cards */}
          <div className="flex flex-col gap-3 md:hidden">
            {filtered.map((item) => (
              <Card
                key={item.id}
                className="border-border bg-card shadow-none min-w-0"
              >
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                    <CardTitle className="font-mono text-base font-semibold break-all">
                      {item.fqdn}
                    </CardTitle>
                    <StatusBadge
                      tone={statusToneFromValue(item.status)}
                      label={item.status.replace(/_/g, " ")}
                      className="max-w-full whitespace-normal text-left"
                    />
                  </div>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-2 pb-3 text-xs">
                  <div className="flex flex-col min-w-0">
                    <span className="text-muted-foreground">Project</span>
                    <span className="font-medium text-foreground truncate">
                      {item.vercelProjectName ?? "Custom DNS"}
                    </span>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-muted-foreground">SSL</span>
                    <div>
                      <StatusBadge
                        tone={statusToneFromValue(item.sslStatus)}
                        label={item.sslStatus}
                      />
                    </div>
                  </div>
                  <div className="col-span-2 flex flex-col min-w-0">
                    <span className="text-muted-foreground">Target Record</span>
                    <span className="font-mono text-foreground break-all">
                      {item.targetType} → {item.targetValue}
                    </span>
                  </div>
                </CardContent>
                {canManage ? (
                  <CardFooter className="grid grid-cols-3 gap-2 border-t border-border pt-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={verifyingId === item.id}
                      onClick={() => void handleVerify(item)}
                    >
                      <RefreshCwIcon className="size-3.5" aria-hidden="true" />
                      <span>Verify</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openEditDialog(item)}
                    >
                      <PencilIcon className="size-3.5" aria-hidden="true" />
                      <span>Reassign</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleteTarget(item)}
                    >
                      <Trash2Icon className="size-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </Button>
                  </CardFooter>
                ) : null}
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Create Subdomain Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Subdomain</DialogTitle>
            <DialogDescription>
              Provision a subdomain and configure Cloudflare DNS records without conflicting with existing entries.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleCreateSubdomain(e)} noValidate>
            <FieldGroup className="gap-4 py-2">
              <Field>
                <FieldLabel htmlFor="sub-root-domain">Root Domain</FieldLabel>
                <Select value={domainId} onValueChange={setDomainId}>
                  <SelectTrigger id="sub-root-domain" className="w-full">
                    <SelectValue placeholder="Choose root domain" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {domains.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.fqdn}
                          {d.cloudflareStatus === "active"
                            ? " (Cloudflare Active)"
                            : ""}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field data-invalid={formError ? true : undefined}>
                <FieldLabel htmlFor="sub-label-input">Subdomain Label</FieldLabel>
                <Input
                  id="sub-label-input"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="app"
                  autoComplete="off"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {PRESET_LABELS.map((preset) => (
                    <Button
                      key={preset}
                      type="button"
                      size="xs"
                      variant={label === preset ? "default" : "outline"}
                      onClick={() => setLabel(preset)}
                    >
                      {preset}
                    </Button>
                  ))}
                </div>
                {selectedRoot ? (
                  <FieldDescription className="font-mono text-xs">
                    Resulting host:{" "}
                    {(label.trim().toLowerCase() || "<subdomain>")}.
                    {selectedRoot.fqdn}
                  </FieldDescription>
                ) : null}
              </Field>

              <Field>
                <FieldLabel htmlFor="sub-target-mode">Target Destination</FieldLabel>
                <Select
                  value={targetMode}
                  onValueChange={(v) => setTargetMode(v as "vercel" | "custom")}
                >
                  <SelectTrigger id="sub-target-mode" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="vercel" disabled={projects.length === 0}>
                        Vercel Project (Automated DNS & SSL)
                      </SelectItem>
                      <SelectItem value="custom">Custom DNS Record</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              {targetMode === "vercel" ? (
                <Field>
                  <FieldLabel htmlFor="sub-vercel-proj">Vercel Project</FieldLabel>
                  <Select
                    value={vercelProjectId}
                    onValueChange={setVercelProjectId}
                  >
                    <SelectTrigger id="sub-vercel-proj" className="w-full">
                      <SelectValue placeholder="Choose project…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {projects.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                            {p.teamName ? ` (${p.teamName})` : " (Personal)"}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <Field>
                      <FieldLabel htmlFor="sub-custom-type">Type</FieldLabel>
                      <Select
                        value={customType}
                        onValueChange={(v) =>
                          setCustomType(v as "CNAME" | "A" | "AAAA")
                        }
                      >
                        <SelectTrigger id="sub-custom-type" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="CNAME">CNAME</SelectItem>
                            <SelectItem value="A">A</SelectItem>
                            <SelectItem value="AAAA">AAAA</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field className="col-span-2">
                      <FieldLabel htmlFor="sub-custom-val">Target Value</FieldLabel>
                      <Input
                        id="sub-custom-val"
                        value={customValue}
                        onChange={(e) => setCustomValue(e.target.value)}
                        placeholder={
                          customType === "CNAME"
                            ? "edge.target.example.com"
                            : "203.0.113.10"
                        }
                      />
                    </Field>
                  </div>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox
                      checked={customProxied}
                      onCheckedChange={(v) => setCustomProxied(v === true)}
                    />
                    <span>Enable Cloudflare Orange-Cloud Proxy</span>
                  </label>
                </>
              )}

              {formError ? <FieldError>{formError}</FieldError> : null}
            </FieldGroup>

            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isCreating}>
                {isCreating ? (
                  <>
                    <Spinner className="size-4" />
                    <span>Provisioning…</span>
                  </>
                ) : (
                  <span>Create & Verify Subdomain</span>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit / Reassign Subdomain Dialog */}
      <Dialog
        open={Boolean(editTarget)}
        onOpenChange={(o) => {
          if (!o) setEditTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-mono text-base">
              Reassign {editTarget?.fqdn}
            </DialogTitle>
            <DialogDescription>
              Connect this subdomain to another Vercel project or update its DNS target.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveEdit(e)} noValidate>
            <FieldGroup className="gap-4 py-2">
              <Field>
                <FieldLabel htmlFor="edit-sub-mode">Mapping Mode</FieldLabel>
                <Select
                  value={editMode}
                  onValueChange={(v) => setEditMode(v as "vercel" | "custom")}
                >
                  <SelectTrigger id="edit-sub-mode" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="vercel" disabled={projects.length === 0}>
                        Vercel Project
                      </SelectItem>
                      <SelectItem value="custom">Custom DNS Record</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              {editMode === "vercel" ? (
                <Field>
                  <FieldLabel htmlFor="edit-sub-proj">Target Vercel Project</FieldLabel>
                  <Select value={editProjectId} onValueChange={setEditProjectId}>
                    <SelectTrigger id="edit-sub-proj" className="w-full">
                      <SelectValue placeholder="Choose project…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {projects.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                            {p.teamName ? ` (${p.teamName})` : ""}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              ) : (
                <Field>
                  <FieldLabel htmlFor="edit-sub-target">Custom DNS Target</FieldLabel>
                  <Input
                    id="edit-sub-target"
                    value={editCustomValue}
                    onChange={(e) => setEditCustomValue(e.target.value)}
                  />
                </Field>
              )}

              {editError ? <FieldError>{editError}</FieldError> : null}
            </FieldGroup>
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingEdit}>
                {isSavingEdit ? "Updating…" : "Save Mapping"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Inspect DNS Dialog */}
      <Dialog
        open={Boolean(inspectTarget)}
        onOpenChange={(o) => {
          if (!o) setInspectTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-mono text-base">
              {inspectTarget?.fqdn}
            </DialogTitle>
            <DialogDescription>
              Authoritative Cloudflare DNS & SSL mapping details.
            </DialogDescription>
          </DialogHeader>
          {inspectTarget ? (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Record Type</span>
                <span className="font-mono font-semibold">
                  {inspectTarget.targetType}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Target</span>
                <span className="font-mono break-all text-right">
                  {inspectTarget.targetValue}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Cloudflare Proxy</span>
                <span>{inspectTarget.proxied ? "Proxied" : "DNS only"}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">DNS Verified</span>
                <span className="flex items-center gap-1">
                  <CheckCircle2Icon className="size-3.5" aria-hidden="true" />
                  {inspectTarget.dnsVerified ? "Verified" : "Pending"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">SSL Status</span>
                <span className="capitalize">{inspectTarget.sslStatus}</span>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation AlertDialog */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Subdomain Mapping?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes <span className="font-mono">{deleteTarget?.fqdn}</span>,
              detaches it from Vercel, and deletes only the Domyn-managed DNS record created for this subdomain. Existing MX and TXT records are untouched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting ? "Removing…" : "Remove Subdomain"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
