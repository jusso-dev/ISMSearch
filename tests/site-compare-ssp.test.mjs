import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readXlsxSheets } from "../scripts/lib/xlsx-read.mjs";
import { buildDiffCsv, compareSlimReleases, filterComparison } from "../scripts/site/lib/compare.mjs";
import { buildSspAnnexXlsx, buildSspCsvData, selectSspControls } from "../scripts/site/lib/ssp.mjs";

const RELEASE_A = {
  version: "v2026.09.4",
  controls: [
    {
      id: "ISM-PRINCIPLE-GOV-01",
      title: "Executive cyber security accountability",
      chapter: "Cyber security principles",
      section: "The cyber security principles / Govern cyber security principles",
      topic: "Govern cyber security principles",
      statement: "The board is accountable.",
      applicability: ["NC", "OS", "P", "S", "TS"],
      e8: [],
      revision: null,
      updated: null,
    },
    {
      id: "ISM-0001",
      title: "Strategy",
      chapter: "Guidelines for documentation",
      section: "Planning / Strategy",
      topic: "Strategy",
      statement: "Old strategy statement.",
      applicability: ["ALL"],
      e8: ["ML1"],
      revision: "1",
      updated: "Sep-26",
    },
    {
      id: "ISM-0002",
      title: "Removed control",
      chapter: "Guidelines for email",
      section: "Email / Filtering",
      topic: "Filtering",
      statement: "To be removed.",
      applicability: ["P", "S", "TS"],
      e8: [],
      revision: "1",
      updated: "Sep-26",
    },
  ],
};

const RELEASE_B = {
  version: "v2026.12.2",
  controls: [
    RELEASE_A.controls[0],
    {
      id: "ISM-0001",
      title: "Strategy",
      chapter: "Guidelines for documentation",
      section: "Planning / Strategy",
      topic: "Strategy",
      statement: "Updated strategy statement.",
      applicability: ["NC", "OS", "P", "S", "TS"],
      e8: ["ML1", "ML2"],
      revision: "2",
      updated: "Dec-26",
    },
    {
      id: "ISM-2169",
      title: "Artificial intelligence applications",
      chapter: "Guidelines for software development",
      section: "Application development / Artificial intelligence applications",
      topic: "Artificial intelligence applications",
      statement: "=HYPERLINK(\"http://evil\") AI governance is maintained.",
      applicability: ["NC", "OS", "P"],
      e8: ["ML2"],
      revision: "0",
      updated: "Dec-26",
    },
  ],
};

describe("static site version comparison", () => {
  it("computes added, changed, removed and unchanged counts without false ALL applicability diffs", () => {
    const result = compareSlimReleases(RELEASE_A, RELEASE_B);
    assert.deepEqual(result.counts, { added: 1, changed: 1, removed: 1, unchanged: 1 });
    const changed = result.changes.find((c) => c.id === "ISM-0001");
    assert.ok(changed);
    assert.deepEqual(changed.fields, ["statement", "revision", "updated", "e8"]);
    assert.ok(!changed.fields.includes("applicability"));
  });

  it("filters comparison results by status, chapter, numeric id and keyword", () => {
    const result = compareSlimReleases(RELEASE_A, RELEASE_B);
    assert.equal(filterComparison(result.changes, { status: "added" }).length, 1);
    assert.equal(filterComparison(result.changes, { chapter: "Guidelines for email" }).length, 1);
    assert.deepEqual(
      filterComparison(result.changes, { q: "2169" }).map((c) => c.id),
      ["ISM-2169"],
    );
    const { header, rows } = buildDiffCsv(result);
    assert.equal(header[0], "From Version");
    assert.equal(rows.length, 3);
  });
});

describe("static site SSP Annex builder", () => {
  it("filters baseline and relevant controls and separates principles from controls", () => {
    const baseline = selectSspControls(RELEASE_B.controls, {
      mode: "baseline",
      classes: ["P"],
      includePrinciples: true,
    });
    assert.equal(baseline.principles.length, 1);
    assert.equal(baseline.controls.length, 2);

    const noPrinciples = selectSspControls(RELEASE_B.controls, {
      mode: "baseline",
      e8: ["ML2"],
      includePrinciples: false,
    });
    assert.equal(noPrinciples.principles.length, 0);
    assert.deepEqual(
      noPrinciples.controls.map((c) => c.id),
      ["ISM-0001", "ISM-2169"],
    );

    const relevant = selectSspControls(RELEASE_B.controls, {
      mode: "relevant",
      boundary: "Artificial intelligence application platform",
      includePrinciples: false,
    });
    assert.equal(relevant.controls[0].id, "ISM-2169");
  });

  it("generates a valid multi-sheet ASD SSP Annex .xlsx workbook with formula protection", () => {
    const selection = selectSspControls(RELEASE_B.controls, { includePrinciples: true });
    const bytes = buildSspAnnexXlsx(selection, {
      version: "v2026.12.2",
      systemName: "Agency Portal",
      owner: "CISO",
      classes: ["P"],
      boundary: "PROTECTED cloud portal",
      generatedAt: "2026-12-06T00:00:00.000Z",
    });

    const sheets = readXlsxSheets(Buffer.from(bytes));
    assert.deepEqual([...sheets.keys()], ["Info", "Principles - 2026.12.2", "Controls - 2026.12.2"]);

    const controlsRows = sheets.get("Controls - 2026.12.2");
    assert.equal(controlsRows[0][0], "Guideline");
    assert.equal(controlsRows[0][3], "Identifier");
    assert.equal(controlsRows.length, 3); // header + 2 controls
    // Formula injection neutralised with leading apostrophe
    const aiRow = controlsRows.find((r) => r[3] === "ISM-2169");
    assert.ok(aiRow);
    assert.equal(aiRow[1], "Application development");
    assert.equal(aiRow[2], "Artificial intelligence applications");
    assert.equal(aiRow[6], "Yes"); // NC
    assert.equal(aiRow[9], "No"); // S
    assert.ok(aiRow[12].startsWith("'=HYPERLINK"));
    assert.equal(aiRow[13], "CISO");

    const csv = buildSspCsvData(selection, { version: "v2026.12.2", systemName: "Agency Portal", owner: "CISO" });
    assert.equal(csv.rows.length, 3);
  });
});
