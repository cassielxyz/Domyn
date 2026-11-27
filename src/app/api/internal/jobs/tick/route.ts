import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runWorkerTick } from "@/workers/job-runner";

function verifyBearerSecret(headerValue: string | null, expected: string): boolean {
  if (!headerValue || !headerValue.startsWith("Bearer ")) return false;
  const provided = headerValue.slice("Bearer ".length).trim();
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.CRON_SECRET ?? "";
  if (!expectedSecret || expectedSecret.length < 16) {
    return NextResponse.json(
      { error: "Cron worker secret is not configured." },
      { status: 503 },
    );
  }

  const authHeader = request.headers.get("authorization");
  if (!verifyBearerSecret(authHeader, expectedSecret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const runDrift = request.nextUrl.searchParams.get("drift") === "1";
  const result = await runWorkerTick({
    workerId: "cron-tick-http",
    limit: 20,
    runDriftScan: runDrift,
  });

  return NextResponse.json(result);
}
