import { getLatestAdvisories } from "@/lib/acsc/advisories";
import {
  errorDetail,
  formatAge,
  overallHealthStatus,
  redactUrl,
  type HealthCheck,
  type HealthStatus,
} from "@/lib/health-utils";
import { getControls, getManifest } from "@/lib/ism/repository";
import { getJobsSnapshot } from "@/lib/jobs/queues";

export type { HealthCheck, HealthStatus };
export { overallHealthStatus };

export const CYBER_OSCAL_PAGE =
  "https://www.cyber.gov.au/business-government/asds-cyber-security-frameworks/ism/ism-oscal-releases";
export const ACSC_ALERTS_RSS_URL = "https://www.cyber.gov.au/rss/alerts";
export const GITHUB_TAGS_URL =
  "https://api.github.com/repos/AustralianCyberSecurityCentre/ism-oscal/tags?per_page=1";

const OLLAMA_HOST = process.env.OLLAMA_HOST ?? "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "llama3.2:3b";
const MEILI_HOST = process.env.MEILI_HOST ?? "http://localhost:7700";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const ADVISORY_STALE_DAYS = 14;
const EXTERNAL_CHECK_TTL_MS = 60_000;

async function timedFetch(url: string, init?: RequestInit) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        "user-agent": "ISMSearch healthcheck",
        ...(init?.headers ?? {}),
      },
    });
    return { response, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkLocalSync(): Promise<HealthCheck> {
  const checkedAt = new Date().toISOString();
  const manifest = await getManifest();
  const latest = manifest.releases[0];
  const controls = latest ? await getControls(latest.version) : [];
  const generatedAt = manifest.generatedAt ? new Date(manifest.generatedAt) : null;
  const ageMs = generatedAt && !Number.isNaN(generatedAt.getTime()) ? Date.now() - generatedAt.getTime() : null;

  if (!latest || controls.length === 0) {
    return {
      name: "ISM local sync",
      status: "down",
      summary: "No usable local snapshot",
      detail: "Run pnpm sync:ism or docker compose up seed",
      checkedAt,
    };
  }

  // ISM releases are infrequent, so manifest age is reported but never flagged.
  return {
    name: "ISM local sync",
    status: "ok",
    summary: `${manifest.releases.length} releases, latest ${latest.release}`,
    detail: `${controls.length} controls in latest snapshot. Last sync ${generatedAt?.toLocaleString() ?? "unknown"}${ageMs == null ? "" : ` (${formatAge(ageMs)} ago)`}`,
    checkedAt,
  };
}

export async function checkAcscAdvisorySync(): Promise<HealthCheck> {
  const checkedAt = new Date().toISOString();
  try {
    const result = await getLatestAdvisories(1);
    if (!result) {
      return {
        name: "ACSC advisory sync",
        status: "down",
        summary: "No advisory snapshot",
        detail: "Run pnpm sync:acsc or trigger the ACSC advisories job.",
        checkedAt,
      };
    }
    const fetchedAt = new Date(result.fetchedAt);
    const ageMs = Number.isNaN(fetchedAt.getTime()) ? null : Date.now() - fetchedAt.getTime();
    const stale = ageMs == null || ageMs > ADVISORY_STALE_DAYS * 24 * 3_600_000;
    return {
      name: "ACSC advisory sync",
      status: result.total === 0 || stale ? "warn" : "ok",
      summary: stale
        ? `Snapshot is ${ageMs == null ? "undated" : `${formatAge(ageMs)} old`} (older than ${ADVISORY_STALE_DAYS} days)`
        : `${result.total} advisories in snapshot`,
      detail: `Last snapshot ${ageMs == null ? "unknown" : `${fetchedAt.toLocaleString()} (${formatAge(ageMs)} ago)`}. Source: ${result.sourceUrl}`,
      checkedAt,
    };
  } catch (error) {
    return {
      name: "ACSC advisory sync",
      status: "down",
      summary: "No advisory data available",
      detail: errorDetail(error, "Unable to read advisory snapshot"),
      checkedAt,
    };
  }
}

export async function checkOllama(): Promise<HealthCheck> {
  const checkedAt = new Date().toISOString();
  const host = redactUrl(OLLAMA_HOST);
  try {
    const { response, ms } = await timedFetch(`${OLLAMA_HOST}/api/tags`);
    if (!response.ok) {
      return { name: "Ollama", status: "down", summary: `HTTP ${response.status}`, detail: host, checkedAt };
    }
    const json = (await response.json()) as { models?: { name?: string; model?: string }[] };
    const models = json.models ?? [];
    const hasModel = models.some((model) => model.name === OLLAMA_MODEL || model.model === OLLAMA_MODEL);
    return {
      name: "Ollama",
      status: hasModel ? "ok" : "warn",
      summary: hasModel ? `${OLLAMA_MODEL} available` : `${models.length} model(s), ${OLLAMA_MODEL} missing`,
      detail: `${host} responded in ${ms} ms`,
      checkedAt,
    };
  } catch (error) {
    return {
      name: "Ollama",
      status: "down",
      summary: "Not reachable",
      detail: `${host}: ${errorDetail(error, "request failed")}`,
      checkedAt,
    };
  }
}

export async function checkMeilisearch(): Promise<HealthCheck> {
  const checkedAt = new Date().toISOString();
  const host = redactUrl(MEILI_HOST);
  try {
    const { response, ms } = await timedFetch(`${MEILI_HOST}/health`);
    if (!response.ok) {
      return { name: "Meilisearch", status: "down", summary: `HTTP ${response.status}`, detail: host, checkedAt };
    }
    const json = (await response.json()) as { status?: string };
    return {
      name: "Meilisearch",
      status: json.status === "available" ? "ok" : "warn",
      summary: json.status ?? "Responded",
      detail: `${host} responded in ${ms} ms`,
      checkedAt,
    };
  } catch (error) {
    return {
      name: "Meilisearch",
      status: "down",
      summary: "Not reachable",
      detail: `${host}: ${errorDetail(error, "request failed")}`,
      checkedAt,
    };
  }
}

export async function checkBullMq(): Promise<HealthCheck> {
  const checkedAt = new Date().toISOString();
  const redisUrl = redactUrl(REDIS_URL);
  try {
    // getJobsSnapshot fails fast (4 s timeout, no offline queue) when Redis is down.
    const queues = await getJobsSnapshot();
    const active = queues.reduce((sum, queue) => sum + (queue.counts.active ?? 0), 0);
    const failed = queues.reduce((sum, queue) => sum + (queue.counts.failed ?? 0), 0);
    return {
      name: "BullMQ jobs",
      status: failed > 0 ? "warn" : "ok",
      summary: `${queues.length} queues, ${active} active`,
      detail: `${redisUrl}. Failed jobs retained: ${failed}`,
      checkedAt,
    };
  } catch (error) {
    return {
      name: "BullMQ jobs",
      status: "down",
      summary: "Redis or BullMQ not reachable",
      detail: `${redisUrl}: ${errorDetail(error, "connection failed")}`,
      checkedAt,
    };
  }
}

// External source checks are cached per server process so reloading the page does not
// hammer cyber.gov.au or GitHub's unauthenticated API (60 requests/hour per IP).
const externalCheckCache = new Map<string, { expiresAt: number; result: Promise<HealthCheck> }>();

async function checkUrl(name: string, url: string): Promise<HealthCheck> {
  const checkedAt = new Date().toISOString();
  try {
    const { response, ms } = await timedFetch(url);
    await response.body?.cancel().catch(() => undefined);
    return {
      name,
      status: response.ok ? "ok" : "down",
      summary: response.ok ? "Reachable" : `HTTP ${response.status}`,
      detail: `${url} responded in ${ms} ms`,
      checkedAt,
    };
  } catch (error) {
    return {
      name,
      status: "down",
      summary: "Not reachable",
      detail: `${url}: ${errorDetail(error, "request failed")}`,
      checkedAt,
    };
  }
}

function checkUrlCached(name: string, url: string): Promise<HealthCheck> {
  const now = Date.now();
  const cached = externalCheckCache.get(url);
  if (cached && cached.expiresAt > now) return cached.result;
  const result = checkUrl(name, url);
  externalCheckCache.set(url, { expiresAt: now + EXTERNAL_CHECK_TTL_MS, result });
  return result;
}

/** Fast local-only readiness checks suitable for container/load-balancer health probes. */
export async function runCoreHealthChecks() {
  const [localSync, advisorySync] = await Promise.all([checkLocalSync(), checkAcscAdvisorySync()]);
  const checks = [localSync, advisorySync];
  // The app is ready to serve requests whenever the local ISM snapshot is usable;
  // missing/stale advisories degrade gracefully without taking the workbench down.
  const ready = localSync.status !== "down";
  return {
    ready,
    status: overallHealthStatus(checks),
    localSync,
    advisorySync,
    checks,
  };
}

/** Full operational health checks across local snapshots, backing services and upstream sources. */
export async function runFullHealthChecks() {
  const [localSync, advisorySync, ollama, meilisearch, bullMq, acscPage, acscRss, githubMirror] = await Promise.all([
    checkLocalSync(),
    checkAcscAdvisorySync(),
    checkOllama(),
    checkMeilisearch(),
    checkBullMq(),
    checkUrlCached("ACSC ISM OSCAL page", CYBER_OSCAL_PAGE),
    checkUrlCached("ACSC alerts RSS feed", ACSC_ALERTS_RSS_URL),
    checkUrlCached("ACSC GitHub OSCAL mirror", GITHUB_TAGS_URL),
  ]);

  const checks = [localSync, advisorySync, ollama, meilisearch, bullMq, acscPage, acscRss, githubMirror];
  return {
    ready: localSync.status !== "down",
    status: overallHealthStatus(checks),
    localSync,
    checks,
  };
}
