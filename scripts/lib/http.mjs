export class HttpError extends Error {
  constructor(url, status, statusText, retryAfterMs = null) {
    super(`Failed to fetch ${url}: ${status} ${statusText}`.trim());
    this.name = "HttpError";
    this.url = url;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MAX_RETRY_AFTER_MS = 60_000;

/** Parses an HTTP Retry-After header (delta-seconds or HTTP-date) into ms, capped at maxMs. */
export function parseRetryAfterMs(header, { now = Date.now(), maxMs = MAX_RETRY_AFTER_MS } = {}) {
  if (!header) return null;
  const trimmed = String(header).trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    return Math.min(maxMs, Math.max(0, Number(trimmed) * 1000));
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return null;
  return Math.min(maxMs, Math.max(0, timestamp - now));
}

function isRetryable(error) {
  if (error instanceof HttpError) return error.status === 429 || error.status >= 500;
  return true; // network errors and timeouts
}

async function fetchWithRetry(
  url,
  { headers = {}, timeoutMs = 30_000, retries = 2, retryDelayMs = 1_500, maxRetryDelayMs = MAX_RETRY_AFTER_MS } = {},
  readBody,
) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get("retry-after"), { maxMs: maxRetryDelayMs });
        await response.body?.cancel().catch(() => undefined);
        throw new HttpError(url, response.status, response.statusText, retryAfterMs);
      }
      return await readBody(response);
    } catch (error) {
      lastError = error;
      if (attempt === retries || !isRetryable(error)) break;
      const delayMs =
        error instanceof HttpError && error.retryAfterMs !== null
          ? error.retryAfterMs
          : Math.min(maxRetryDelayMs, retryDelayMs * (attempt + 1));
      await sleep(delayMs);
    }
  }
  if (lastError?.name === "TimeoutError") {
    throw new Error(`Timed out fetching ${url} after ${timeoutMs}ms`);
  }
  throw lastError;
}

/**
 * fetch() wrapper with a per-attempt timeout and small retry budget for
 * transient failures (network errors, timeouts, 429 and 5xx). Respects
 * Retry-After headers when present (capped at maxRetryDelayMs).
 */
export async function fetchText(url, options = {}) {
  return fetchWithRetry(url, options, (response) => response.text());
}

/** Binary fetch with the same retry/timeout behaviour, also returning response metadata. */
export async function fetchBuffer(url, options = {}) {
  return fetchWithRetry(url, options, async (response) => ({
    buffer: Buffer.from(await response.arrayBuffer()),
    lastModified: response.headers?.get("last-modified") ?? null,
    contentType: response.headers?.get("content-type") ?? null,
    url: response.url || url,
  }));
}

export { sleep };
