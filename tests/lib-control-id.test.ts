import assert from "node:assert/strict";
import { test } from "node:test";

const cid: typeof import("../src/components/control-id") = await import(
  new URL("../src/components/control-id.ts", import.meta.url).href
);

test("normaliseControlId pads numeric ids and preserves named ids", () => {
  assert.equal(cid.normaliseControlId("42"), "ISM-0042");
  assert.equal(cid.normaliseControlId("ism-974"), "ISM-0974");
  assert.equal(cid.normaliseControlId(" ISM-1234 "), "ISM-1234");
  assert.equal(cid.normaliseControlId("ism-principle-gov-01"), "ISM-PRINCIPLE-GOV-01");
  assert.equal(cid.normaliseControlId("not a control"), null);
  assert.equal(cid.normaliseControlId(""), null);
});

test("controlIdFromQuery extracts numeric queries only", () => {
  assert.equal(cid.controlIdFromQuery("974"), "ISM-0974");
  assert.equal(cid.controlIdFromQuery(" ism-0042 "), "ISM-0042");
  assert.equal(cid.controlIdFromQuery("software security"), null);
});

test("display helpers format titles, classifications and releases", () => {
  assert.equal(cid.controlDisplayTitle({ controlId: "ISM-0001", title: "ISM-0001", topic: "Topic A" }), "Topic A");
  assert.equal(cid.controlDisplayTitle({ controlId: "ISM-0001", title: "Explicit Title", topic: "Topic A" }), "Explicit Title");
  assert.equal(cid.displayClassification("Non-classified"), "OFFICIAL");
  assert.equal(cid.displayClassification("PROTECTED"), "PROTECTED");
  assert.equal(cid.displayRelease("v2026.09.4"), "2026.09.4");
  assert.equal(cid.controlHref("ISM-0974"), "/controls/ISM-0974");
});
