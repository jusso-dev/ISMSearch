import assert from "node:assert/strict";
import { test } from "node:test";

const { readXlsxSheets } = (await import(new URL("../scripts/lib/xlsx-read.mjs", import.meta.url).href)) as {
  readXlsxSheets: (buffer: Buffer) => Map<string, string[][]>;
};
const { buildWorkbenchSspAnnexXlsx }: typeof import("../src/lib/ssp-annex") = await import(
  new URL("../src/lib/ssp-annex.ts", import.meta.url).href
);

test("buildWorkbenchSspAnnexXlsx creates a valid multi-sheet ASD SSP Annex workbook", () => {
  const bytes = buildWorkbenchSspAnnexXlsx({
    boundary: "PROTECTED cloud web application",
    version: "v2026.12.2",
    generatedAt: "2026-12-06T00:00:00.000Z",
    mode: "baseline",
    rows: [
      {
        systemBoundary: "PROTECTED cloud web application",
        ismVersion: "v2026.12.2",
        controlId: "ISM-PRINCIPLE-GOV-01",
        controlTitle: "Executive accountability",
        controlStatement: "The board is accountable.",
        ismSection: "The cyber security principles / Govern cyber security principles",
        chapter: "Cyber security principles",
        topic: "Govern cyber security principles",
        applicability: ["NC", "OS", "P", "S", "TS"],
        essentialEight: [],
        classificationApplicability: "OFFICIAL; OFFICIAL: Sensitive; PROTECTED; SECRET; TOP SECRET",
        implementationStatus: "Not assessed",
        implementationDescription: "",
        evidenceRequired: "Document governance.",
        owner: "CISO",
        notes: "Baseline",
      },
      {
        systemBoundary: "PROTECTED cloud web application",
        ismVersion: "v2026.12.2",
        controlId: "ISM-0974",
        controlTitle: "Multi-factor authentication",
        controlStatement: "MFA is used for all users.",
        ismSection: "Authentication / Multi-factor authentication",
        chapter: "Guidelines for system access",
        topic: "Multi-factor authentication",
        revision: "5",
        updated: "Dec-26",
        applicability: ["NC", "OS", "P", "S", "TS"],
        essentialEight: ["ML1", "ML2", "ML3"],
        classificationApplicability: "OFFICIAL; OFFICIAL: Sensitive; PROTECTED; SECRET; TOP SECRET",
        implementationStatus: "Not assessed",
        implementationDescription: "",
        evidenceRequired: "Document MFA.",
        owner: "",
        notes: "Baseline",
      },
    ],
  });

  const sheets = readXlsxSheets(Buffer.from(bytes));
  assert.deepEqual([...sheets.keys()], ["Info", "Principles - 2026.12.2", "Controls - 2026.12.2"]);
  const controls = sheets.get("Controls - 2026.12.2");
  assert.ok(controls);
  assert.equal(controls.length, 2);
  assert.equal(controls[1][0], "Guidelines for system access");
  assert.equal(controls[1][1], "Authentication");
  assert.equal(controls[1][2], "Multi-factor authentication");
  assert.equal(controls[1][3], "ISM-0974");
  assert.equal(controls[1][11], "ML1; ML2; ML3");
});
