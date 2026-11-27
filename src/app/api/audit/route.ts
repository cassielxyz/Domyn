import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { listWorkspaceAuditEvents } from "@/lib/automation/workflows/bulk-sync";
import { redactSecrets } from "@/lib/security/redact";

function escapeCsvCell(raw: string): string {
  // Mitigate spreadsheet CSV formula injection (CWE-1236)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("audit:read", request.headers);
    const { searchParams } = request.nextUrl;
    const action = searchParams.get("action") ?? undefined;
    const outcome = searchParams.get("outcome") ?? undefined;
    const q = searchParams.get("q") ?? undefined;
    const format = searchParams.get("format") ?? "json";

    const events = await listWorkspaceAuditEvents(ctx.workspace.id, {
      action,
      outcome,
      q,
      limit: 500,
    });

    const sanitizedEvents = events.map((e) => ({
      ...e,
      metadata: redactSecrets(e.metadata),
    }));

    if (format === "csv") {
      const header = [
        "timestamp",
        "action",
        "resource_type",
        "resource_id",
        "outcome",
        "actor_user_id",
        "ip_address",
        "metadata",
      ].join(",");

      const rows = sanitizedEvents.map((e) =>
        [
          escapeCsvCell(e.createdAt),
          escapeCsvCell(e.action),
          escapeCsvCell(e.resourceType),
          escapeCsvCell(e.resourceId ?? ""),
          escapeCsvCell(e.outcome),
          escapeCsvCell(e.actorUserId ?? "system"),
          escapeCsvCell(e.ipAddress ?? ""),
          escapeCsvCell(JSON.stringify(e.metadata)),
        ].join(","),
      );

      return new NextResponse([header, ...rows].join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="domyn-audit-${ctx.workspace.slug}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (searchParams.get("download") === "1") {
      return new NextResponse(
        JSON.stringify({ workspace: ctx.workspace.slug, events: sanitizedEvents }, null, 2),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="domyn-audit-${ctx.workspace.slug}.json"`,
            "Cache-Control": "no-store",
          },
        },
      );
    }

    return NextResponse.json({ events: sanitizedEvents });
  } catch (error) {
    return handleApiError(error);
  }
}
