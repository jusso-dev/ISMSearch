import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { fetchText, parseRetryAfterMs } from "../scripts/lib/http.mjs";

test("parseRetryAfterMs handles delta-seconds, HTTP dates, clamping and invalid headers", () => {
  assert.equal(parseRetryAfterMs("5"), 5_000);
  assert.equal(parseRetryAfterMs("120", { maxMs: 30_000 }), 30_000);
  const now = Date.parse("2026-11-29T00:00:00Z");
  assert.equal(parseRetryAfterMs("Sun, 29 Nov 2026 00:00:10 GMT", { now }), 10_000);
  assert.equal(parseRetryAfterMs("Sun, 29 Nov 2026 00:00:00 GMT", { now }), 0);
  assert.equal(parseRetryAfterMs("not-a-date", { now }), null);
  assert.equal(parseRetryAfterMs(null), null);
});

test("fetchText retries on 429 and honours Retry-After header", async () => {
  let hits = 0;
  const server = http.createServer((_req, res) => {
    hits += 1;
    if (hits === 1) {
      res.writeHead(429, { "retry-after": "0" });
      res.end("slow down");
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok-after-retry");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const text = await fetchText(`http://127.0.0.1:${port}/test`, { retries: 1, retryDelayMs: 5_000 });
    assert.equal(text, "ok-after-retry");
    assert.equal(hits, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
