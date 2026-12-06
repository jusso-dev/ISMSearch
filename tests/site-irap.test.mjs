import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readXlsxSheets } from "../scripts/lib/xlsx-read.mjs";
import {
  IRAP_SCHEMA,
  applyBulkAssessment,
  buildIrapCsvData,
  buildIrapXlsx,
  computeIrapSummary,
  createEmptyState,
  filterIrapControls,
  getAssessment,
  parseIrapJson,
  scopedIrapControls,
  serializeIrapJson,
  setAssessment,
} from "../scripts/site/lib/irap.mjs";

const SAMPLE_CONTROLS = [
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
    id: "ISM-0974",
    title: "Multi-factor authentication",
    chapter: "Guidelines for system access",
    section: "Authentication / Multi-factor authentication",
    topic: "Multi-factor authentication",
    statement: "MFA is enforced for all users.",
    applicability: ["NC", "OS", "P", "S", "TS"],
    e8: ["ML1", "ML2", "ML3"],
    revision: "5",
    updated: "Dec-26",
  },
  {
    id: "ISM-0350",
    title: "Media destruction",
    chapter: "Guidelines for media",
    section: "Media disposal / Media destruction",
    topic: "Media destruction",
    statement: "Media is destroyed prior to disposal.",
    applicability: ["NC", "OS", "P", "S", "TS"],
    e8: [],
    revision: "2",
    updated: "Sep-25",
  },
  {
    id: "ISM-9999",
    title: "Top secret only",
    chapter: "Guidelines for physical security",
    section: "Facilities / Top secret",
    topic: "Top secret",
    statement: "Top secret facility control.",
    applicability: ["TS"],
    e8: [],
    revision: "1",
    updated: "Dec-26",
  },
];

describe("IRAP assessment workbench core", () => {
  it("tracks assessments, prunes default entries and computes summary stats", () => {
    let state = createEmptyState("v2026.12.2");
    state.meta.classes = ["P"];

    const scoped = scopedIrapControls(SAMPLE_CONTROLS, state.meta);
    assert.deepEqual(
      scoped.map((c) => c.id),
      ["ISM-PRINCIPLE-GOV-01", "ISM-0974", "ISM-0350"],
    );

    state = setAssessment(
      state,
      "ISM-0974",
      {
        responsibility: "System Owner",
        implementationStatus: "Implemented",
        implementationSource: "System-Specific",
        assessmentOutcome: "Effective",
        comments: "Verified Entra ID phishing-resistant MFA.",
      },
      "2026-12-06T01:00:00.000Z",
    );
    state = setAssessment(
      state,
      "ISM-0350",
      {
        implementationStatus: "Not Implemented",
        assessmentOutcome: "Ineffective",
        riskRating: "Medium",
        comments: "No destruction register maintained.",
      },
      "2026-12-06T01:05:00.000Z",
    );

    const summary = computeIrapSummary(scoped, state);
    assert.equal(summary.total, 3);
    assert.equal(summary.assessed, 2);
    assert.equal(summary.remaining, 1);
    assert.equal(summary.percent, 67);
    assert.equal(summary.outcomes.Effective, 1);
    assert.equal(summary.outcomes.Ineffective, 1);
    assert.equal(summary.findings, 1);

    // Resetting a control back to defaults prunes it from state.assessments
    const pruned = setAssessment(state, "ISM-0350", {
      responsibility: "Not Determined",
      implementationStatus: "Not Determined",
      implementationSource: "Not Determined",
      assessmentOutcome: "Not Assessed",
      riskRating: "None",
      comments: "",
    });
    assert.equal(Object.keys(pruned.assessments).length, 1);
  });

  it("round-trips exported IRAP JSON cleanly and rejects invalid payloads", () => {
    let state = createEmptyState("v2026.12.2");
    state.meta.systemName = "Agency Cloud Portal";
    state.meta.systemOwner = "CIO";
    state.meta.assessor = "Jane Smith (IRAP)";
    state.meta.classes = ["P"];
    state.meta.boundary = "AWS Sydney PROTECTED workload";
    state = setAssessment(
      state,
      "ISM-0974",
      {
        responsibility: "Shared Responsibility",
        implementationStatus: "Implemented",
        implementationSource: "Hybrid",
        assessmentOutcome: "Effective",
        comments: "FIDO2 hardware tokens confirmed.",
      },
      "2026-12-06T02:00:00.000Z",
    );

    const exported = serializeIrapJson(state, "2026-12-06T02:05:00.000Z");
    const parsedRaw = JSON.parse(exported);
    assert.equal(parsedRaw.schema, IRAP_SCHEMA);
    assert.equal(Object.keys(parsedRaw.assessments).length, 1);

    const reimported = parseIrapJson(exported, {
      validVersions: new Set(["v2026.12.2", "v2026.09.4"]),
      fallbackVersion: "v2026.12.2",
    });
    assert.equal(reimported.importedCount, 1);
    assert.equal(reimported.versionAdjusted, false);
    assert.equal(reimported.state.meta.systemName, "Agency Cloud Portal");
    assert.equal(reimported.state.meta.assessor, "Jane Smith (IRAP)");
    assert.deepEqual(reimported.state.meta.classes, ["P"]);
    assert.equal(getAssessment(reimported.state, "ISM-0974").assessmentOutcome, "Effective");
    assert.equal(getAssessment(reimported.state, "ISM-0974").comments, "FIDO2 hardware tokens confirmed.");

    // Handles unknown version gracefully by falling back while preserving assessments
    const fallback = parseIrapJson(exported, {
      validVersions: new Set(["v2026.09.4"]),
      fallbackVersion: "v2026.09.4",
    });
    assert.equal(fallback.versionAdjusted, true);
    assert.equal(fallback.state.meta.version, "v2026.09.4");
    assert.equal(fallback.importedCount, 1);

    // Rejects invalid JSON / bad schema / missing assessments
    assert.throws(() => parseIrapJson("{not-json"), /not valid JSON/i);
    assert.throws(() => parseIrapJson(JSON.stringify({ schema: "other-v9", assessments: {} })), /Unsupported IRAP/i);
    assert.throws(() => parseIrapJson(JSON.stringify({ schema: IRAP_SCHEMA })), /assessments/i);
  });

  it("supports bulk updates, filtering presets, and completed SSP Annex .xlsx / .csv export", () => {
    let state = createEmptyState("v2026.12.2");
    state.meta.systemName = "Cloud API";
    state.meta.assessor = "Alex Assessor";

    state = applyBulkAssessment(
      state,
      ["ISM-0350"],
      {
        implementationStatus: "Not Applicable",
        assessmentOutcome: "Not Applicable",
        comments: "Cloud-only system; no physical media.",
      },
      "2026-12-06T03:00:00.000Z",
    );
    state = setAssessment(state, "ISM-0974", {
      implementationStatus: "Not Implemented",
      assessmentOutcome: "Ineffective",
      riskRating: "High",
      comments: "=SUM(1,2) Legacy admin account lacks MFA.",
    });

    const scoped = scopedIrapControls(SAMPLE_CONTROLS, state.meta);
    assert.deepEqual(
      filterIrapControls(scoped, state, { preset: "findings" }).map((c) => c.id),
      ["ISM-0974"],
    );
    assert.deepEqual(
      filterIrapControls(scoped, state, { q: "physical media" }).map((c) => c.id),
      ["ISM-0350"],
    );

    const csv = buildIrapCsvData(scoped, state);
    assert.equal(csv.rows.length, 4);

    const xlsxBytes = buildIrapXlsx(scoped, state, "2026-12-06T03:10:00.000Z");
    const sheets = readXlsxSheets(Buffer.from(xlsxBytes));
    assert.deepEqual([...sheets.keys()], ["Info", "IRAP Findings", "Principles - 2026.12.2", "Controls - 2026.12.2"]);

    const findingsRows = sheets.get("IRAP Findings");
    assert.equal(findingsRows.length, 2); // header + ISM-0974
    assert.equal(findingsRows[1][0], "ISM-0974");
    assert.equal(findingsRows[1][3], "Ineffective");
    assert.equal(findingsRows[1][5], "High");
    assert.ok(findingsRows[1][8].startsWith("'=SUM(1,2)"));

    const controlRows = sheets.get("Controls - 2026.12.2");
    const mediaRow = controlRows.find((r) => r[3] === "ISM-0350");
    assert.ok(mediaRow);
    assert.equal(mediaRow[14], "Not Applicable");
    assert.equal(mediaRow[16], "Not Applicable");
  });
});
