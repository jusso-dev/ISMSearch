// Pure browser- and Node-compatible IRAP assessment state, JSON import/export,
// progress calculation, filtering, bulk updates and ASD SSP Annex workbook export.
// Copied to assets/irap-core.js during static site build and unit-tested under Node.
import {
  CLASS_CODES,
  CLASS_LABELS,
  SSP_CONTROLS_HEADER,
  SSP_PRINCIPLES_HEADER,
  annexSectionName,
  annexTopicName,
  isPrincipleControl,
  principleFunction,
  principleIdentifier,
} from "./ssp.mjs";
import { buildXlsxWorkbook } from "./xlsx-write.mjs";

export const IRAP_SCHEMA = "ismsearch-irap-v1";
export const IRAP_SCHEMA_VERSION = 1;
export const IRAP_STORAGE_KEY = "ismsearch:irap:v1";

export const IMPLEMENTATION_STATUSES = [
  "Not Determined",
  "Implemented",
  "Not Implemented",
  "Alternative Measures",
  "Not Applicable",
];

export const IMPLEMENTATION_SOURCES = [
  "Not Determined",
  "System-Specific",
  "Inherited",
  "Hybrid",
  "Common / Organisational",
];

export const ASSESSMENT_OUTCOMES = [
  "Not Assessed",
  "Effective",
  "Alternate Control",
  "Ineffective",
  "No Visibility",
  "Not Applicable",
];

export const RISK_RATINGS = ["None", "Low", "Medium", "High", "Extreme"];

export const ASSESSMENT_STAGES = [
  "Stage 1 – Design & Documentation",
  "Stage 2 – Implementation & Effectiveness",
  "Self-Assessment / Gap Analysis",
  "Re-assessment",
];

export const DEFAULT_RESPONSIBILITIES = [
  "Not Determined",
  "System Owner",
  "CISO / Cyber Security Team",
  "Service Provider (Inherited)",
  "Shared Responsibility",
  "Consumer",
];

export const DEFAULT_ENTRY = Object.freeze({
  responsibility: "Not Determined",
  implementationStatus: "Not Determined",
  implementationSource: "Not Determined",
  assessmentOutcome: "Not Assessed",
  riskRating: "None",
  comments: "",
  updatedAt: null,
});

function cleanText(value, maxLen = 4000) {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").slice(0, maxLen);
}

function cleanEnum(value, allowed, fallback) {
  return typeof value === "string" && allowed.includes(value) ? value : fallback;
}

export function createEmptyState(defaultVersion = "") {
  return {
    meta: {
      systemName: "",
      systemOwner: "",
      assessor: "",
      stage: ASSESSMENT_STAGES[1],
      version: defaultVersion,
      classes: [],
      e8: [],
      includePrinciples: true,
      boundary: "",
    },
    assessments: {},
  };
}

export function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_ENTRY };
  const responsibility = cleanText(raw.responsibility, 160).trim() || DEFAULT_ENTRY.responsibility;
  const implementationSource = cleanText(raw.implementationSource, 160).trim() || DEFAULT_ENTRY.implementationSource;
  return {
    responsibility,
    implementationStatus: cleanEnum(raw.implementationStatus, IMPLEMENTATION_STATUSES, DEFAULT_ENTRY.implementationStatus),
    implementationSource,
    assessmentOutcome: cleanEnum(raw.assessmentOutcome, ASSESSMENT_OUTCOMES, DEFAULT_ENTRY.assessmentOutcome),
    riskRating: cleanEnum(raw.riskRating, RISK_RATINGS, DEFAULT_ENTRY.riskRating),
    comments: cleanText(raw.comments, 8000),
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt.length <= 40 ? raw.updatedAt : null,
  };
}

export function isDefaultEntry(entry) {
  if (!entry) return true;
  return (
    (entry.responsibility || DEFAULT_ENTRY.responsibility) === DEFAULT_ENTRY.responsibility &&
    (entry.implementationStatus || DEFAULT_ENTRY.implementationStatus) === DEFAULT_ENTRY.implementationStatus &&
    (entry.implementationSource || DEFAULT_ENTRY.implementationSource) === DEFAULT_ENTRY.implementationSource &&
    (entry.assessmentOutcome || DEFAULT_ENTRY.assessmentOutcome) === DEFAULT_ENTRY.assessmentOutcome &&
    (entry.riskRating || DEFAULT_ENTRY.riskRating) === DEFAULT_ENTRY.riskRating &&
    !(entry.comments || "").trim()
  );
}

export function getAssessment(state, controlId) {
  const existing = state?.assessments?.[controlId];
  return existing ? normalizeEntry(existing) : { ...DEFAULT_ENTRY };
}

/** Return a new state with one control's assessment updated (pruning default entries). */
export function setAssessment(state, controlId, patch, now = new Date().toISOString()) {
  const nextEntry = normalizeEntry({
    ...getAssessment(state, controlId),
    ...patch,
    updatedAt: now,
  });
  const nextAssessments = { ...(state?.assessments ?? {}) };
  if (isDefaultEntry(nextEntry)) {
    delete nextAssessments[controlId];
  } else {
    nextAssessments[controlId] = nextEntry;
  }
  return {
    ...state,
    assessments: nextAssessments,
  };
}

/** Apply a partial assessment patch to a list of control IDs (skipping blank/empty patch fields). */
export function applyBulkAssessment(state, controlIds, patch, now = new Date().toISOString()) {
  const cleanPatch = {};
  if (patch.responsibility) cleanPatch.responsibility = patch.responsibility;
  if (patch.implementationStatus) cleanPatch.implementationStatus = patch.implementationStatus;
  if (patch.implementationSource) cleanPatch.implementationSource = patch.implementationSource;
  if (patch.assessmentOutcome) cleanPatch.assessmentOutcome = patch.assessmentOutcome;
  if (patch.riskRating) cleanPatch.riskRating = patch.riskRating;
  if (typeof patch.comments === "string" && patch.comments !== "") cleanPatch.comments = patch.comments;

  if (!Object.keys(cleanPatch).length || !controlIds.length) return state;

  let next = state;
  for (const id of controlIds) {
    next = setAssessment(next, id, cleanPatch, now);
  }
  return next;
}

function hasApplicability(control, code) {
  const list = control?.applicability ?? [];
  return list.includes("ALL") || list.includes(code);
}

/** Return the controls in scope for the assessment's target classification, E8 and principles setting. */
export function scopedIrapControls(controls, meta = {}) {
  const classes = Array.isArray(meta.classes) ? meta.classes : [];
  const e8 = Array.isArray(meta.e8) ? meta.e8 : [];
  const includePrinciples = meta.includePrinciples !== false;

  return (controls ?? []).filter((control) => {
    if (!includePrinciples && isPrincipleControl(control)) return false;
    if (classes.length && !classes.some((code) => hasApplicability(control, code))) return false;
    if (e8.length && !e8.some((level) => (control.e8 ?? control.essentialEight ?? []).includes(level))) return false;
    return true;
  });
}

/** Filter scoped controls by UI workbench filters (chapter, outcome, status, risk, keyword, quick preset). */
export function filterIrapControls(
  scopedControls,
  state,
  { chapter = "", outcome = "", implStatus = "", risk = "", preset = "all", q = "" } = {},
) {
  const needle = String(q ?? "").trim().toLowerCase();
  const numeric = /^(?:ism[-_ ]?)?(\d{1,4})$/i.exec(needle);
  const canonicalId = numeric ? `ism-${numeric[1].padStart(4, "0")}` : null;

  return scopedControls.filter((control) => {
    if (chapter && control.chapter !== chapter) return false;
    const entry = getAssessment(state, control.id);
    if (outcome && entry.assessmentOutcome !== outcome) return false;
    if (implStatus && entry.implementationStatus !== implStatus) return false;
    if (risk && entry.riskRating !== risk) return false;
    if (preset === "unassessed" && entry.assessmentOutcome !== "Not Assessed") return false;
    if (preset === "assessed" && entry.assessmentOutcome === "Not Assessed") return false;
    if (
      preset === "findings" &&
      entry.assessmentOutcome !== "Ineffective" &&
      entry.assessmentOutcome !== "No Visibility" &&
      entry.riskRating === "None"
    ) {
      return false;
    }
    if (!needle) return true;
    if (canonicalId && control.id.toLowerCase() === canonicalId) return true;
    const haystack = [
      control.id,
      control.title,
      control.chapter,
      control.section,
      control.topic,
      control.statement,
      entry.responsibility,
      entry.comments,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

/** Compute live IRAP completion and outcome breakdown over the scoped controls. */
export function computeIrapSummary(scopedControls, state) {
  const outcomes = Object.fromEntries(ASSESSMENT_OUTCOMES.map((o) => [o, 0]));
  const implementation = Object.fromEntries(IMPLEMENTATION_STATUSES.map((s) => [s, 0]));
  const risks = Object.fromEntries(RISK_RATINGS.map((r) => [r, 0]));

  let assessed = 0;
  let findings = 0;
  const scopedIds = new Set();

  for (const control of scopedControls) {
    scopedIds.add(control.id);
    const entry = getAssessment(state, control.id);
    outcomes[entry.assessmentOutcome] = (outcomes[entry.assessmentOutcome] ?? 0) + 1;
    implementation[entry.implementationStatus] = (implementation[entry.implementationStatus] ?? 0) + 1;
    risks[entry.riskRating] = (risks[entry.riskRating] ?? 0) + 1;
    if (entry.assessmentOutcome !== "Not Assessed") assessed += 1;
    if (
      entry.assessmentOutcome === "Ineffective" ||
      entry.assessmentOutcome === "No Visibility" ||
      entry.riskRating !== "None"
    ) {
      findings += 1;
    }
  }

  const total = scopedControls.length;
  const percent = total > 0 ? Math.round((assessed / total) * 100) : 0;
  const outOfScopeIds = Object.keys(state?.assessments ?? {}).filter((id) => !scopedIds.has(id));

  return {
    total,
    assessed,
    remaining: total - assessed,
    percent,
    findings,
    outcomes,
    implementation,
    risks,
    outOfScopeCount: outOfScopeIds.length,
    outOfScopeIds,
  };
}

/** Serialise IRAP state into a clean, re-importable JSON payload. */
export function serializeIrapJson(state, exportedAt = new Date().toISOString()) {
  const compactAssessments = {};
  for (const id of Object.keys(state?.assessments ?? {}).sort()) {
    const entry = normalizeEntry(state.assessments[id]);
    if (!isDefaultEntry(entry)) {
      compactAssessments[id] = entry;
    }
  }

  const meta = state?.meta ?? {};
  return `${JSON.stringify(
    {
      schema: IRAP_SCHEMA,
      schemaVersion: IRAP_SCHEMA_VERSION,
      exportedAt,
      meta: {
        systemName: cleanText(meta.systemName, 160).trim(),
        systemOwner: cleanText(meta.systemOwner, 160).trim(),
        assessor: cleanText(meta.assessor, 160).trim(),
        stage: cleanEnum(meta.stage, ASSESSMENT_STAGES, ASSESSMENT_STAGES[1]),
        version: cleanText(meta.version, 40).trim(),
        classes: Array.isArray(meta.classes) ? meta.classes.filter((c) => CLASS_CODES.includes(c)) : [],
        e8: Array.isArray(meta.e8) ? meta.e8.filter((l) => ["ML1", "ML2", "ML3"].includes(l)) : [],
        includePrinciples: meta.includePrinciples !== false,
        boundary: cleanText(meta.boundary, 4000).trim(),
      },
      assessments: compactAssessments,
    },
    null,
    2,
  )}\n`;
}

const VALID_CONTROL_KEY = /^ISM-[A-Z0-9-]{1,50}$/;

/**
 * Parse and validate an exported IRAP JSON string.
 * Returns { state, exportedAt, importedCount } or throws an Error with a clear user message.
 */
export function parseIrapJson(jsonText, { validVersions = null, fallbackVersion = "" } = {}) {
  let raw;
  try {
    raw = JSON.parse(String(jsonText ?? ""));
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Expected a JSON object containing IRAP assessment data.");
  }
  if (raw.schema && raw.schema !== IRAP_SCHEMA) {
    throw new Error(`Unsupported IRAP file schema "${raw.schema}". Expected "${IRAP_SCHEMA}".`);
  }
  if (!raw.assessments || typeof raw.assessments !== "object" || Array.isArray(raw.assessments)) {
    throw new Error("Missing or invalid \"assessments\" object in IRAP JSON.");
  }

  const rawMeta = raw.meta && typeof raw.meta === "object" ? raw.meta : {};
  const requestedVersion = cleanText(rawMeta.version, 40).trim();
  const version =
    validVersions && requestedVersion && !validVersions.has(requestedVersion)
      ? fallbackVersion
      : requestedVersion || fallbackVersion;

  const assessments = {};
  let importedCount = 0;
  for (const [rawKey, rawValue] of Object.entries(raw.assessments)) {
    const key = String(rawKey).trim().toUpperCase();
    if (!VALID_CONTROL_KEY.test(key)) continue;
    const entry = normalizeEntry(rawValue);
    if (!isDefaultEntry(entry)) {
      assessments[key] = entry;
      importedCount += 1;
    }
  }

  return {
    state: {
      meta: {
        systemName: cleanText(rawMeta.systemName, 160).trim(),
        systemOwner: cleanText(rawMeta.systemOwner, 160).trim(),
        assessor: cleanText(rawMeta.assessor, 160).trim(),
        stage: cleanEnum(rawMeta.stage, ASSESSMENT_STAGES, ASSESSMENT_STAGES[1]),
        version,
        classes: Array.isArray(rawMeta.classes) ? rawMeta.classes.filter((c) => CLASS_CODES.includes(c)) : [],
        e8: Array.isArray(rawMeta.e8) ? rawMeta.e8.filter((l) => ["ML1", "ML2", "ML3"].includes(l)) : [],
        includePrinciples: rawMeta.includePrinciples !== false,
        boundary: cleanText(rawMeta.boundary, 4000).trim(),
      },
      assessments,
    },
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : null,
    requestedVersion,
    versionAdjusted: Boolean(requestedVersion && version && requestedVersion !== version),
    importedCount,
  };
}

/** Build CSV header & rows for the completed IRAP assessment. */
export function buildIrapCsvData(scopedControls, state) {
  const header = [...SSP_CONTROLS_HEADER, "Risk Rating", "Last Updated", "System Name", "ISM Version"];
  const meta = state?.meta ?? {};
  const rows = scopedControls.map((control) => {
    const entry = getAssessment(state, control.id);
    const e8 = control.e8 ?? control.essentialEight ?? [];
    if (isPrincipleControl(control)) {
      return [
        "Cyber security principles",
        principleFunction(control),
        control.title ?? "",
        control.id,
        "",
        "",
        "Yes",
        "Yes",
        "Yes",
        "Yes",
        "Yes",
        "",
        control.statement ?? "",
        entry.responsibility,
        entry.implementationStatus,
        entry.implementationSource,
        entry.assessmentOutcome,
        entry.comments,
        entry.riskRating,
        entry.updatedAt ?? "",
        meta.systemName ?? "",
        meta.version ?? "",
      ];
    }
    return [
      control.chapter ?? "",
      annexSectionName(control),
      annexTopicName(control),
      control.id,
      control.revision ?? "",
      control.updated ?? "",
      hasApplicability(control, "NC") ? "Yes" : "No",
      hasApplicability(control, "OS") ? "Yes" : "No",
      hasApplicability(control, "P") ? "Yes" : "No",
      hasApplicability(control, "S") ? "Yes" : "No",
      hasApplicability(control, "TS") ? "Yes" : "No",
      e8.join("; "),
      control.statement ?? "",
      entry.responsibility,
      entry.implementationStatus,
      entry.implementationSource,
      entry.assessmentOutcome,
      entry.comments,
      entry.riskRating,
      entry.updatedAt ?? "",
      meta.systemName ?? "",
      meta.version ?? "",
    ];
  });
  return { header, rows };
}

/**
 * Build a completed ASD-format SSP Annex + IRAP Findings multi-sheet .xlsx workbook:
 *   Sheet 1: Info (system/assessor metadata + live IRAP outcome summary)
 *   Sheet 2: IRAP Findings (all Ineffective / No Visibility / rated-risk controls)
 *   Sheet 3: Principles - <release> (if principles are in scope)
 *   Sheet 4: Controls - <release> (every scoped control with completed IRAP answers)
 */
export function buildIrapXlsx(scopedControls, state, exportedAt = new Date().toISOString()) {
  const meta = state?.meta ?? {};
  const releaseLabel = String(meta.version ?? "").replace(/^v/, "") || "ISM";
  const summary = computeIrapSummary(scopedControls, state);
  const principles = scopedControls.filter(isPrincipleControl);
  const controls = scopedControls.filter((c) => !isPrincipleControl(c));

  const classesLabel = meta.classes?.length
    ? meta.classes.map((c) => CLASS_LABELS[c] ?? c).join(", ")
    : "All classifications";
  const e8Label = meta.e8?.length ? meta.e8.join(", ") : "All controls";

  const infoRows = [
    ["IRAP Assessment & System Security Plan Annex", ""],
    ["Generated by", "ISM Search Portal (client-side IRAP workbench — verify against official ASD ISM publications)"],
    ["Exported at (UTC)", exportedAt],
    ["ISM Release", meta.version || ""],
    ["System Name", meta.systemName || "(Not specified)"],
    ["System Owner / Agency", meta.systemOwner || "(Not specified)"],
    ["IRAP Assessor", meta.assessor || "(Not specified)"],
    ["Assessment Stage", meta.stage || ""],
    ["Target Classification", classesLabel],
    ["Essential Eight Filter", e8Label],
    ["System Boundary / Scope", meta.boundary || "(Not specified)"],
    ["", ""],
    ["Assessment Progress Summary", "Count"],
    ["Total Scoped Controls & Principles", String(summary.total)],
    ["Assessed", `${summary.assessed} (${summary.percent}%)`],
    ["Remaining (Not Assessed)", String(summary.remaining)],
    ["Effective", String(summary.outcomes.Effective ?? 0)],
    ["Alternate Control", String(summary.outcomes["Alternate Control"] ?? 0)],
    ["Ineffective", String(summary.outcomes.Ineffective ?? 0)],
    ["No Visibility", String(summary.outcomes["No Visibility"] ?? 0)],
    ["Not Applicable", String(summary.outcomes["Not Applicable"] ?? 0)],
    ["Findings (Ineffective / No Visibility / Rated Risk)", String(summary.findings)],
  ];

  const findingItems = scopedControls.filter((control) => {
    const entry = getAssessment(state, control.id);
    return (
      entry.assessmentOutcome === "Ineffective" ||
      entry.assessmentOutcome === "No Visibility" ||
      entry.riskRating !== "None"
    );
  });

  const sheets = [
    {
      name: "Info",
      rows: infoRows,
      widths: [40, 80],
      freezeHeader: true,
      autoFilter: false,
    },
    {
      name: "IRAP Findings",
      rows: [
        [
          "Identifier",
          "Guideline",
          "Topic",
          "Assessment Outcome",
          "Implementation Status",
          "Risk Rating",
          "Responsibility",
          "Description",
          "Assessment Comments",
        ],
        ...findingItems.map((control) => {
          const entry = getAssessment(state, control.id);
          return [
            control.id,
            control.chapter ?? "",
            annexTopicName(control) || control.title || "",
            entry.assessmentOutcome,
            entry.implementationStatus,
            entry.riskRating,
            entry.responsibility,
            control.statement ?? "",
            entry.comments,
          ];
        }),
      ],
      widths: [16, 28, 28, 20, 22, 13, 22, 64, 48],
      freezeHeader: true,
      autoFilter: true,
    },
  ];

  if (principles.length > 0) {
    sheets.push({
      name: `Principles - ${releaseLabel}`,
      rows: [
        SSP_PRINCIPLES_HEADER,
        ...principles.map((p) => {
          const entry = getAssessment(state, p.id);
          return [
            principleFunction(p),
            principleIdentifier(p),
            p.title ?? "",
            p.statement ?? "",
            entry.responsibility,
            entry.implementationStatus,
            entry.implementationSource,
            entry.assessmentOutcome,
            entry.comments,
          ];
        }),
      ],
      widths: [14, 14, 34, 72, 22, 22, 22, 20, 42],
      freezeHeader: true,
      autoFilter: true,
    });
  }

  sheets.push({
    name: `Controls - ${releaseLabel}`,
    rows: [
      [...SSP_CONTROLS_HEADER, "Risk Rating"],
      ...controls.map((c) => {
        const entry = getAssessment(state, c.id);
        const e8 = c.e8 ?? c.essentialEight ?? [];
        return [
          c.chapter ?? "",
          annexSectionName(c),
          annexTopicName(c),
          c.id,
          c.revision ?? "",
          c.updated ?? "",
          hasApplicability(c, "NC") ? "Yes" : "No",
          hasApplicability(c, "OS") ? "Yes" : "No",
          hasApplicability(c, "P") ? "Yes" : "No",
          hasApplicability(c, "S") ? "Yes" : "No",
          hasApplicability(c, "TS") ? "Yes" : "No",
          e8.join("; "),
          c.statement ?? "",
          entry.responsibility,
          entry.implementationStatus,
          entry.implementationSource,
          entry.assessmentOutcome,
          entry.comments,
          entry.riskRating,
        ];
      }),
    ],
    widths: [30, 28, 28, 13, 10, 11, 6, 6, 6, 6, 6, 15, 72, 22, 22, 22, 20, 42, 13],
    freezeHeader: true,
    autoFilter: true,
  });

  return buildXlsxWorkbook(sheets);
}
