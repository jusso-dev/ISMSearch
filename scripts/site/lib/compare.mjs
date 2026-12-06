// Browser-compatible release comparison core. Copied to assets/compare-core.js
// during the static site build and unit-tested directly under Node.

export const CLASS_CODES = ["NC", "OS", "P", "S", "TS"];
export const CLASS_LABELS = {
  NC: "OFFICIAL",
  OS: "OFFICIAL: Sensitive",
  P: "PROTECTED",
  S: "SECRET",
  TS: "TOP SECRET",
  ALL: "All classifications",
  O: "OFFICIAL (legacy)",
};

export const COMPARE_FIELDS = [
  "title",
  "statement",
  "chapter",
  "section",
  "topic",
  "revision",
  "updated",
  "applicability",
  "e8",
];

export const FIELD_LABELS = {
  title: "Title",
  statement: "Statement",
  chapter: "Chapter",
  section: "Section",
  topic: "Topic",
  revision: "Revision",
  updated: "Updated",
  applicability: "Applicability",
  e8: "Essential Eight",
};

function comparableApplicability(codes = []) {
  if (codes.includes("ALL")) return CLASS_CODES.join(",");
  const order = ["NC", "O", "OS", "P", "S", "TS"];
  return [...codes]
    .sort((x, y) => (order.indexOf(x) === -1 ? 99 : order.indexOf(x)) - (order.indexOf(y) === -1 ? 99 : order.indexOf(y)) || x.localeCompare(y))
    .join(",");
}

function comparableField(control, field) {
  const value = control?.[field];
  if (field === "applicability") return comparableApplicability(Array.isArray(value) ? value : []);
  if (Array.isArray(value)) return [...value].sort().join(",");
  return value ?? "";
}

function compareIds(a, b) {
  const na = /^ISM-(\d+)$/.exec(a);
  const nb = /^ISM-(\d+)$/.exec(b);
  if (na && nb) return Number(na[1]) - Number(nb[1]) || a.localeCompare(b);
  if (na) return 1;
  if (nb) return -1;
  return a.localeCompare(b);
}

/**
 * Compare two slim release payloads ({ version, controls: slimControl[] }).
 * Returns summary counts plus added/changed/removed items sorted by control ID.
 */
export function compareSlimReleases(fromRelease, toRelease) {
  const fromById = new Map((fromRelease?.controls ?? []).map((c) => [c.id, c]));
  const toById = new Map((toRelease?.controls ?? []).map((c) => [c.id, c]));
  const ids = [...new Set([...fromById.keys(), ...toById.keys()])].sort(compareIds);

  const counts = { added: 0, changed: 0, removed: 0, unchanged: 0 };
  const changes = [];

  for (const id of ids) {
    const from = fromById.get(id) ?? null;
    const to = toById.get(id) ?? null;
    if (!from && to) {
      counts.added += 1;
      changes.push({ id, status: "added", from: null, to, fields: ["control"], fieldChanges: {} });
      continue;
    }
    if (from && !to) {
      counts.removed += 1;
      changes.push({ id, status: "removed", from, to: null, fields: ["control"], fieldChanges: {} });
      continue;
    }
    const fields = COMPARE_FIELDS.filter((field) => comparableField(from, field) !== comparableField(to, field));
    if (!fields.length) {
      counts.unchanged += 1;
      continue;
    }
    counts.changed += 1;
    const fieldChanges = {};
    for (const field of fields) {
      fieldChanges[field] = { before: from[field] ?? null, after: to[field] ?? null };
    }
    changes.push({ id, status: "changed", from, to, fields, fieldChanges });
  }

  return {
    from: fromRelease?.version ?? "",
    to: toRelease?.version ?? "",
    counts,
    changes,
  };
}

export function filterComparison(changes, { status = "all", chapter = "", q = "" } = {}) {
  const needle = String(q ?? "").trim().toLowerCase();
  const numeric = /^(?:ism[-_ ]?)?(\d{1,4})$/i.exec(needle);
  const canonicalId = numeric ? `ism-${numeric[1].padStart(4, "0")}` : null;

  return changes.filter((item) => {
    if (status && status !== "all" && item.status !== status) return false;
    if (chapter) {
      const matchesChapter = item.to?.chapter === chapter || item.from?.chapter === chapter;
      if (!matchesChapter) return false;
    }
    if (!needle) return true;
    if (canonicalId && item.id.toLowerCase() === canonicalId) return true;
    const haystack = [
      item.id,
      item.to?.title,
      item.from?.title,
      item.to?.chapter,
      item.from?.chapter,
      item.to?.section,
      item.from?.section,
      item.to?.topic,
      item.from?.topic,
      item.to?.statement,
      item.from?.statement,
      ...item.fields.map((f) => FIELD_LABELS[f] ?? f),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function formatClassList(codes = []) {
  return (codes ?? []).map((code) => CLASS_LABELS[code] ?? code).join("; ");
}

export function buildDiffCsv(result) {
  const header = [
    "From Version",
    "To Version",
    "Status",
    "Control ID",
    "Changed Fields",
    "From Title",
    "To Title",
    "From Chapter",
    "To Chapter",
    "From Section",
    "To Section",
    "From Statement",
    "To Statement",
    "From Revision",
    "To Revision",
    "From Updated",
    "To Updated",
    "From Applicability",
    "To Applicability",
    "From Essential Eight",
    "To Essential Eight",
  ];
  const rows = result.changes.map((item) => [
    result.from,
    result.to,
    item.status,
    item.id,
    item.fields.map((f) => FIELD_LABELS[f] ?? f).join("; "),
    item.from?.title ?? "",
    item.to?.title ?? "",
    item.from?.chapter ?? "",
    item.to?.chapter ?? "",
    item.from?.section ?? "",
    item.to?.section ?? "",
    item.from?.statement ?? "",
    item.to?.statement ?? "",
    item.from?.revision ?? "",
    item.to?.revision ?? "",
    formatClassList(item.from?.applicability),
    formatClassList(item.to?.applicability),
    (item.from?.e8 ?? []).join("; "),
    (item.to?.e8 ?? []).join("; "),
  ]);
  return { header, rows };
}
