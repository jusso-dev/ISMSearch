import assert from "node:assert/strict";
import { test } from "node:test";

const { diffWords }: typeof import("../src/lib/word-diff") = await import(
  new URL("../src/lib/word-diff.ts", import.meta.url).href
);

test("diffWords handles equal and empty inputs", () => {
  assert.deepEqual(diffWords("", ""), []);
  assert.deepEqual(diffWords("same text", "same text"), [{ kind: "same", text: "same text" }]);
  assert.deepEqual(diffWords("", "added"), [{ kind: "add", text: "added" }]);
  assert.deepEqual(diffWords("removed", ""), [{ kind: "remove", text: "removed" }]);
});

test("diffWords identifies word-level edits and preserves reconstruction", () => {
  const ops = diffWords(
    "Organisations should enable multi-factor authentication for remote access.",
    "Organisations must enable phishing-resistant multi-factor authentication for remote access.",
  );
  assert.ok(ops.some((op) => op.kind === "remove" && op.text.includes("should")));
  assert.ok(ops.some((op) => op.kind === "add" && op.text.includes("must")));
  assert.ok(ops.some((op) => op.kind === "add" && op.text.includes("phishing-resistant")));
  const reconstructedBefore = ops.filter((op) => op.kind !== "add").map((op) => op.text).join("");
  const reconstructedAfter = ops.filter((op) => op.kind !== "remove").map((op) => op.text).join("");
  assert.equal(reconstructedBefore, "Organisations should enable multi-factor authentication for remote access.");
  assert.equal(reconstructedAfter, "Organisations must enable phishing-resistant multi-factor authentication for remote access.");
});

test("diffWords falls back cleanly when inputs exceed MAX_CELLS", () => {
  const before = Array.from({ length: 600 }, (_, i) => `word${i}`).join(" ");
  const after = Array.from({ length: 600 }, (_, i) => `term${i}`).join(" ");
  const ops = diffWords(before, after);
  assert.deepEqual(ops, [
    { kind: "remove", text: before },
    { kind: "add", text: after },
  ]);
});
