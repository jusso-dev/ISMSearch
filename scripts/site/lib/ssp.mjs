// Browser- and Node-compatible SSP Annex builder aligned with ASD's official
// System Security Plan Annex Template (Info + Principles + Controls).
import { buildXlsxWorkbook } from "./xlsx-write.mjs";

export const CLASS_CODES = ["NC", "OS", "P", "S", "TS"];
export const CLASS_LABELS = {
  NC: "OFFICIAL (NC)",
  OS: "OFFICIAL: Sensitive (OS)",
  P: "PROTECTED (P)",
  S: "SECRET (S)",
  TS: "TOP SECRET (TS)",
};

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have", "in", "is",
  "it", "its", "of", "on", "or", "that", "the", "this", "to", "with", "using", "hosted", "system",
]);

export function isPrincipleControl(control) {
  return String(control?.id ?? control?.controlId ?? "").toUpperCase().startsWith("ISM-PRINCIPLE-");
}

export function principleIdentifier(control) {
  return String(control?.id ?? control?.controlId ?? "")
    .toUpperCase()
    .replace(/^ISM-PRINCIPLE-/, "");
}

export function principleFunction(control) {
  const topic = String(control?.topic ?? control?.section ?? "");
  const match = /\b(govern|identify|protect|detect|respond|recover)\b/i.exec(topic);
  if (match) return match[1].toUpperCase();
  const id = principleIdentifier(control);
  if (id.startsWith("GOV")) return "GOVERN";
  if (id.startsWith("ID")) return "IDENTIFY";
  if (id.startsWith("PR")) return "PROTECT";
  if (id.startsWith("DE")) return "DETECT";
  if (id.startsWith("RS")) return "RESPOND";
  if (id.startsWith("RC")) return "RECOVER";
  return "GOVERN";
}

export function annexSectionName(control) {
  const section = String(control?.section ?? "").trim();
  const topic = String(control?.topic ?? "").trim();
  if (!section) return "";
  if (topic && section.endsWith(` / ${topic}`)) {
    return section.slice(0, -(topic.length + 3)).trim();
  }
  return section;
}

export function annexTopicName(control) {
  const topic = String(control?.topic ?? "").trim();
  if (topic) return topic;
  const title = String(control?.title ?? "").trim();
  const id = String(control?.id ?? control?.controlId ?? "").trim();
  return title && title.toUpperCase() !== id.toUpperCase() ? title : "";
}

function hasApplicability(control, code) {
  const list = control?.applicability ?? [];
  return list.includes("ALL") || list.includes(code);
}

/** Extract concise keyword terms from a longer system boundary paragraph. */
export function boundaryKeywords(boundary) {
  const words = String(boundary ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  const unique = [];
  for (const word of words) {
    if (!unique.includes(word)) unique.push(word);
    if (unique.length >= 16) break;
  }
  return unique.join(" ");
}

function relevanceScore(control, terms) {
  const id = String(control.id ?? control.controlId ?? "").toLowerCase();
  const title = String(control.title ?? "").toLowerCase();
  const topic = String(control.topic ?? "").toLowerCase();
  const section = String(control.section ?? "").toLowerCase();
  const chapter = String(control.chapter ?? "").toLowerCase();
  const statement = String(control.statement ?? "").toLowerCase();

  let matchedTerms = 0;
  let score = 0;
  for (const term of terms) {
    let termScore = 0;
    if (id === term) termScore += 100;
    else if (id.includes(term)) termScore += 30;
    if (title.includes(term) || topic.includes(term)) termScore += 16;
    if (section.includes(term) || chapter.includes(term)) termScore += 8;
    if (statement.includes(term)) termScore += 6;
    if (termScore > 0) {
      matchedTerms += 1;
      score += termScore;
    }
  }
  return matchedTerms > 0 ? score + matchedTerms * 10 : 0;
}

/**
 * Filter a release's slim controls for an SSP Annex.
 * Supports "baseline" (all controls matching filters) and "relevant" (controls ranked
 * against the system boundary description using term-overlap scoring).
 */
export function selectSspControls(
  controls,
  {
    mode = "baseline",
    boundary = "",
    classes = [],
    e8 = [],
    chapter = "",
    includePrinciples = true,
    relevantLimit = 50,
  } = {},
) {
  const filtered = controls.filter((control) => {
    if (!includePrinciples && isPrincipleControl(control)) return false;
    if (classes.length && !classes.some((code) => hasApplicability(control, code))) return false;
    if (e8.length && !e8.some((level) => (control.e8 ?? control.essentialEight ?? []).includes(level))) return false;
    if (chapter && control.chapter !== chapter) return false;
    return true;
  });

  let matched = filtered;
  if (mode === "relevant" && String(boundary ?? "").trim()) {
    const terms = boundaryKeywords(boundary).split(/\s+/).filter(Boolean);
    if (terms.length > 0) {
      const scored = [];
      for (const control of filtered) {
        const score = relevanceScore(control, terms);
        if (score > 0) scored.push({ control, score });
      }
      scored.sort((a, b) => b.score - a.score || String(a.control.id).localeCompare(String(b.control.id)));
      const limit = Math.max(1, Math.min(500, Number(relevantLimit) || 50));
      matched = scored.slice(0, limit).map((entry) => entry.control);
    }
  }

  const principles = [];
  const securityControls = [];
  for (const item of matched) {
    if (isPrincipleControl(item)) principles.push(item);
    else securityControls.push(item);
  }
  return { all: matched, principles, controls: securityControls };
}

export const SSP_CONTROLS_HEADER = [
  "Guideline",
  "Section",
  "Topic",
  "Identifier",
  "Revision",
  "Updated",
  "NC",
  "OS",
  "P",
  "S",
  "TS",
  "Essential Eight",
  "Description",
  "Responsibility",
  "Implementation Status",
  "Implementation Source",
  "Assessment Outcome",
  "Assessment Comments",
];

export const SSP_PRINCIPLES_HEADER = [
  "Function",
  "Identifier",
  "Topic",
  "Description",
  "Responsibility",
  "Implementation Status",
  "Implementation Source",
  "Assessment Outcome",
  "Assessment Comments",
];

function controlToAnnexRow(control, { responsibility = "Not Determined" } = {}) {
  const id = control.id ?? control.controlId ?? "";
  const e8 = control.e8 ?? control.essentialEight ?? [];
  return [
    control.chapter ?? "",
    annexSectionName(control),
    annexTopicName(control),
    id,
    control.revision ?? "",
    control.updated ?? "",
    hasApplicability(control, "NC") ? "Yes" : "No",
    hasApplicability(control, "OS") ? "Yes" : "No",
    hasApplicability(control, "P") ? "Yes" : "No",
    hasApplicability(control, "S") ? "Yes" : "No",
    hasApplicability(control, "TS") ? "Yes" : "No",
    e8.join("; "),
    control.statement ?? "",
    responsibility || "Not Determined",
    "Not Determined",
    "Not Determined",
    "Not Assessed",
    "",
  ];
}

function principleToAnnexRow(control, { responsibility = "Not Determined" } = {}) {
  return [
    principleFunction(control),
    principleIdentifier(control),
    control.title ?? "",
    control.statement ?? "",
    responsibility || "Not Determined",
    "Not Determined",
    "Not Determined",
    "Not Assessed",
    "",
  ];
}

export function buildSspCsvData(selection, meta = {}) {
  const header = [...SSP_CONTROLS_HEADER, "System Name", "ISM Version"];
  const systemName = meta.systemName ?? "";
  const version = meta.version ?? "";
  const responsibility = meta.owner || "Not Determined";
  const rows = [
    ...selection.principles.map((p) => [
      "Cyber security principles",
      principleFunction(p),
      p.title ?? "",
      p.id ?? p.controlId ?? "",
      "",
      "",
      "Yes",
      "Yes",
      "Yes",
      "Yes",
      "Yes",
      "",
      p.statement ?? "",
      responsibility,
      "Not Determined",
      "Not Determined",
      "Not Assessed",
      "",
      systemName,
      version,
    ]),
    ...selection.controls.map((c) => [...controlToAnnexRow(c, { responsibility }), systemName, version]),
  ];
  return { header, rows };
}

/**
 * Build a multi-sheet ASD-format SSP Annex .xlsx workbook (Uint8Array):
 *   Sheet 1: Info (system metadata + ASD implementation/assessment definitions)
 *   Sheet 2: Principles - <release> (included when principles are selected)
 *   Sheet 3: Controls - <release>
 */
export function buildSspAnnexXlsx(selection, meta = {}) {
  const releaseLabel = String(meta.version ?? "").replace(/^v/, "") || "ISM";
  const responsibility = meta.owner || "Not Determined";
  const classesLabel = meta.classes?.length
    ? meta.classes.map((c) => CLASS_LABELS[c] ?? c).join(", ")
    : "All classifications";
  const e8Label = meta.e8?.length ? meta.e8.join(", ") : "All controls";

  const infoRows = [
    ["System Security Plan Annex", ""],
    ["Generated by", "ISM Search Portal (verify against official ASD ISM publications on cyber.gov.au)"],
    ["Generated at (UTC)", meta.generatedAt ?? new Date().toISOString()],
    ["ISM Release", meta.version ?? ""],
    ["System Name", meta.systemName || "(Not specified)"],
    ["Default Responsibility / Owner", responsibility],
    ["Selection Mode", meta.mode === "relevant" ? "Relevant to system boundary" : "Full baseline"],
    ["Classification Scope", classesLabel],
    ["Essential Eight Filter", e8Label],
    ["Chapter Filter", meta.chapter || "All chapters"],
    ["System Boundary / Scope", meta.boundary || "(Not specified)"],
    ["Included Security Controls", String(selection.controls.length)],
    ["Included Cyber Security Principles", String(selection.principles.length)],
    ["", ""],
    ["Implementation Status Values", "ASD Guidance"],
    ["Implemented", "The system owner has decided to implement the security control."],
    ["Not Implemented", "The system owner has decided not to implement the security control."],
    ["Alternative Measures", "The system owner is implementing alternative security control(s) meeting or exceeding the objective."],
    ["Not Applicable", "This security control does not apply to the system being assessed."],
    ["Not Determined", "Implementation status has not yet been determined."],
    ["", ""],
    ["Assessment Outcome Values", "ASD Guidance"],
    ["Effective", "The security control is implemented and operating as intended."],
    ["Alternate Control", "Alternative measures are implemented and operating as intended."],
    ["Ineffective", "The security control is not implemented or not operating as intended."],
    ["No Visibility", "Insufficient evidence was available to assess effectiveness."],
    ["Not Assessed", "The security control has not yet been assessed."],
  ];

  const sheets = [
    {
      name: "Info",
      rows: infoRows,
      widths: [34, 88],
      freezeHeader: true,
      autoFilter: false,
    },
  ];

  if (selection.principles.length > 0) {
    sheets.push({
      name: `Principles - ${releaseLabel}`,
      rows: [
        SSP_PRINCIPLES_HEADER,
        ...selection.principles.map((p) => principleToAnnexRow(p, { responsibility })),
      ],
      widths: [14, 14, 34, 72, 20, 22, 22, 20, 34],
      freezeHeader: true,
      autoFilter: true,
    });
  }

  sheets.push({
    name: `Controls - ${releaseLabel}`,
    rows: [
      SSP_CONTROLS_HEADER,
      ...selection.controls.map((c) => controlToAnnexRow(c, { responsibility })),
    ],
    widths: [30, 28, 28, 13, 10, 11, 6, 6, 6, 6, 6, 15, 72, 20, 22, 22, 20, 34],
    freezeHeader: true,
    autoFilter: true,
  });

  return buildXlsxWorkbook(sheets);
}
