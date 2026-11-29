// Leaf module: pure health formatting, redaction, and status aggregation helpers.

export type HealthStatus = "ok" | "warn" | "down";

export type HealthCheck = {
  name: string;
  status: HealthStatus;
  summary: string;
  detail?: string;
  checkedAt: string;
};

/** Removes any username/password from a URL before it is displayed. */
export function redactUrl(value: string) {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    const text = url.toString();
    // URL normalisation adds a trailing slash to bare origins; keep the original shape.
    return !value.endsWith("/") && text.endsWith("/") && url.pathname === "/" ? text.slice(0, -1) : text;
  } catch {
    return value.replace(/\/\/[^/@\s]*@/g, "//");
  }
}

/** Redacts credentials in any URLs embedded in free text (e.g. error messages). */
export function redactText(value: string) {
  return value.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/gi, "$1");
}

export function errorDetail(error: unknown, fallback: string) {
  return redactText(error instanceof Error ? error.message : fallback);
}

export function formatAge(ms: number) {
  const safeMs = Math.max(0, ms);
  const hours = Math.round(safeMs / 360_000) / 10;
  return hours >= 48 ? `${Math.round(hours / 2.4) / 10} days` : `${hours}h`;
}

export function overallHealthStatus(checks: readonly Pick<HealthCheck, "status">[]): HealthStatus {
  if (checks.some((check) => check.status === "down")) return "down";
  if (checks.some((check) => check.status === "warn")) return "warn";
  return "ok";
}
