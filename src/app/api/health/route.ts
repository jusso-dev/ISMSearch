import { NextRequest, NextResponse } from "next/server";
import { runCoreHealthChecks, runFullHealthChecks } from "@/lib/health";
import { checkRateLimit, clientIp, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * GET /api/health
 * Machine-readable health endpoint for Docker healthchecks, probes and uptime monitors.
 * - Default: fast local-only readiness check (ISM + ACSC snapshots, never makes outbound HTTP calls).
 * - `?full=true`: full operational diagnostics including Ollama, Meilisearch, Redis and cached upstream checks.
 * Returns HTTP 200 when the core ISM snapshot is ready, or 503 when not.
 */
export async function GET(request: NextRequest) {
  const full = request.nextUrl.searchParams.get("full") === "true" || request.nextUrl.searchParams.get("full") === "1";

  if (full) {
    const rateLimit = checkRateLimit(`health-full:${clientIp(request)}`, 20, 60_000);
    if (!rateLimit.allowed) return rateLimitResponse(rateLimit.resetAt);
  }

  const report = full ? await runFullHealthChecks() : await runCoreHealthChecks();
  const okCount = report.checks.filter((check) => check.status === "ok").length;

  return NextResponse.json(
    {
      status: report.status,
      ready: report.ready,
      mode: full ? "full" : "core",
      checkedAt: new Date().toISOString(),
      summary: {
        ok: okCount,
        total: report.checks.length,
      },
      checks: report.checks,
    },
    {
      status: report.ready ? 200 : 503,
      headers: NO_STORE,
    },
  );
}
