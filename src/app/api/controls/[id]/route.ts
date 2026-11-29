import { NextRequest, NextResponse } from "next/server";
import { getControlHistory, normalizeControlId } from "@/lib/ism/repository";
import { checkRateLimit, clientIp, rateLimitResponse } from "@/lib/rate-limit";
import { CONTROL_ID_PATTERN } from "@/lib/validation";

const CACHE_HEADERS = { "cache-control": "public, max-age=60, stale-while-revalidate=300" } as const;

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const rateLimit = checkRateLimit(`controls:${clientIp(request)}`, 60, 60_000);
  if (!rateLimit.allowed) return rateLimitResponse(rateLimit.resetAt);

  const { id: rawId } = await context.params; // already URL-decoded by Next
  const id = normalizeControlId(rawId);
  if (!CONTROL_ID_PATTERN.test(id)) {
    return NextResponse.json({ error: "Invalid control id" }, { status: 400 });
  }

  const history = await getControlHistory(id);
  if (!history) {
    return NextResponse.json({ error: "Control not found" }, { status: 404 });
  }
  return NextResponse.json(history, { headers: CACHE_HEADERS });
}
