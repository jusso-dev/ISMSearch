import assert from "node:assert/strict";
import { test } from "node:test";

const health: typeof import("../src/lib/health-utils") = await import(
  new URL("../src/lib/health-utils.ts", import.meta.url).href
);

test("redactUrl and redactText strip embedded credentials", () => {
  assert.equal(health.redactUrl("redis://default:s3cr3t@redis:6379"), "redis://redis:6379");
  assert.equal(health.redactUrl("http://user:pass@localhost:7700/health"), "http://localhost:7700/health");
  assert.equal(health.redactUrl("http://localhost:11434"), "http://localhost:11434");
  assert.equal(
    health.redactText("connect ECONNREFUSED redis://admin:secret@10.0.0.5:6379 failed"),
    "connect ECONNREFUSED redis://10.0.0.5:6379 failed",
  );
});

test("formatAge formats hours and days cleanly", () => {
  assert.equal(health.formatAge(3_600_000), "1h");
  assert.equal(health.formatAge(36 * 3_600_000), "36h");
  assert.equal(health.formatAge(72 * 3_600_000), "3 days");
  assert.equal(health.formatAge(-5000), "0h");
});

test("overallHealthStatus prioritizes down over warn over ok", () => {
  assert.equal(health.overallHealthStatus([{ status: "ok" }, { status: "ok" }]), "ok");
  assert.equal(health.overallHealthStatus([{ status: "ok" }, { status: "warn" }]), "warn");
  assert.equal(health.overallHealthStatus([{ status: "warn" }, { status: "down" }]), "down");
});
