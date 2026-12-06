// Pure helpers for the ISM OSCAL sync. No top-level side effects.

export const GITHUB_REPO = "AustralianCyberSecurityCentre/ism-oscal";
export const GITHUB_RAW = `https://raw.githubusercontent.com/${GITHUB_REPO}`;
export const CYBER_ORIGIN = "https://www.cyber.gov.au";
export const CYBER_ISM_PAGE = `${CYBER_ORIGIN}/ism`;
export const CYBER_OSCAL_PAGE = `${CYBER_ORIGIN}/ism/oscal`;
export const MANIFEST_SOURCE = GITHUB_REPO;
export const SOURCE_TYPE_CYBER_SSP_ANNEX = "cyber-ssp-annex";
export const MIN_CONTROLS = 500;

/** Tag names published by the ACSC look like v2026.09.4 or v2025.03.31. */
export const VERSION_PATTERN = /^v\d{4}\.\d{2}\.\d{1,2}$/;

const ALL_CLASSIFICATION_CODES = ["NC", "OS", "P", "S", "TS"];

const APPLICABILITY_LABELS = {
  NC: "OFFICIAL",
  OS: "OFFICIAL: Sensitive",
  P: "PROTECTED",
  S: "SECRET",
  TS: "TOP SECRET",
};

export function isVersion(value) {
  return typeof value === "string" && VERSION_PATTERN.test(value);
}

/** Numeric comparison of dotted versions (ascending). "v2026.09.04" equals "v2026.09.4". */
export function compareVersions(a, b) {
  const left = a.replace(/^v/, "").split(".").map(Number);
  const right = b.replace(/^v/, "").split(".").map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

export function sortVersionsDesc(versions) {
  return [...versions].sort((a, b) => compareVersions(b, a));
}

export function sourceUrlFor(version) {
  return `${GITHUB_RAW}/${version}/ISM_catalog.json`;
}

export function cyberOscalCatalogUrlFor(version) {
  return `${CYBER_ORIGIN}/ism/oscal/${encodeURIComponent(version)}/artifacts/ISM_catalog.json`;
}

/** Extract "YYYY.MM" from a release version such as "v2026.12.2". */
export function yearMonthOf(version) {
  const match = /^v?(\d{4})\.(\d{2})(?:\.\d{1,2})?$/.exec(String(version ?? ""));
  return match ? `${match[1]}.${match[2]}` : null;
}

/** Monthly ISM release pages linked from cyber.gov.au/ism (e.g. /ism/2026-12), newest first. */
export function extractMonthlyReleasesFromCyberIsmPage(html) {
  const seen = new Map();
  for (const match of String(html).matchAll(/href="(?:https:\/\/www\.cyber\.gov\.au)?(\/ism\/(\d{4})-(\d{2}))(?:\/|"|\?)/gi)) {
    const yearMonth = `${match[2]}.${match[3]}`;
    if (!seen.has(yearMonth)) {
      seen.set(yearMonth, { yearMonth, path: match[1], url: `${CYBER_ORIGIN}${match[1]}` });
    }
  }
  return [...seen.values()].sort((a, b) => compareVersions(`v${b.yearMonth}.0`, `v${a.yearMonth}.0`));
}

/** Extract the official System Security Plan Annex .xlsx download URL from a /ism/YYYY-MM page. */
export function extractSspAnnexUrlFromReleasePage(html, baseUrl = CYBER_ORIGIN) {
  const matches = [...String(html).matchAll(/<a\b[^>]*href="([^"]+\.xlsx(?:\?[^"]*)?)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const preferred =
    matches.find(([, href, text]) => /annex|system(?:%20|\s)+security(?:%20|\s)+plan/i.test(`${href} ${text}`)) ??
    matches[0];
  if (!preferred) return null;
  const href = preferred[1].replace(/&amp;/g, "&");
  try {
    const resolved = new URL(href, baseUrl);
    if (resolved.protocol !== "https:") return null;
    if (resolved.hostname !== "cyber.gov.au" && !resolved.hostname.endsWith(".cyber.gov.au")) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

/**
 * Turn a cyber.gov.au monthly release ("2026.12") and HTTP Last-Modified header into a
 * valid VERSION_PATTERN tag ("v2026.12.2"). Uses the Last-Modified UTC day when it falls
 * in the same year and month; otherwise defaults to day 1.
 */
export function versionForCyberMonthlyRelease(yearMonth, lastModifiedHeader = null) {
  const match = /^(\d{4})\.(\d{2})$/.exec(String(yearMonth ?? ""));
  if (!match) throw new Error(`Invalid ISM yearMonth: ${yearMonth}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  let day = 1;
  if (lastModifiedHeader) {
    const parsed = new Date(lastModifiedHeader);
    if (!Number.isNaN(parsed.getTime()) && parsed.getUTCFullYear() === year && parsed.getUTCMonth() + 1 === month) {
      day = parsed.getUTCDate();
    }
  }
  return `v${match[1]}.${match[2]}.${day}`;
}

export function isProvisionalRelease(summary) {
  return summary?.sourceType === SOURCE_TYPE_CYBER_SSP_ANNEX;
}

/**
 * Return provisional release versions that should be removed because either:
 *  - an official OSCAL release exists for the same YYYY.MM month, or
 *  - a newer provisional release exists for the same YYYY.MM month.
 */
export function findSupersededProvisionalVersions(summaries) {
  const list = [...summaries];
  const officialMonths = new Set();
  const bestProvisionalByMonth = new Map();

  for (const summary of list) {
    const ym = yearMonthOf(summary.version);
    if (!ym) continue;
    if (!isProvisionalRelease(summary)) {
      officialMonths.add(ym);
    } else {
      const current = bestProvisionalByMonth.get(ym);
      if (!current || compareVersions(summary.version, current.version) > 0) {
        bestProvisionalByMonth.set(ym, summary);
      }
    }
  }

  const superseded = [];
  for (const summary of list) {
    if (!isProvisionalRelease(summary)) continue;
    const ym = yearMonthOf(summary.version);
    if (!ym) continue;
    if (officialMonths.has(ym) || bestProvisionalByMonth.get(ym)?.version !== summary.version) {
      superseded.push(summary.version);
    }
  }
  return sortVersionsDesc(superseded);
}

/** Tag names from a GitHub `GET /repos/:repo/tags` response page. */
export function parseGithubTags(json) {
  if (!Array.isArray(json)) return [];
  return json.map((tag) => tag?.name).filter(isVersion);
}

/** Versions listed as "ISM OSCAL vYYYY.MM.D" on the cyber.gov.au OSCAL releases page. */
export function extractVersionsFromCyberPage(html) {
  return [...String(html).matchAll(/ISM OSCAL v?(\d{4}\.\d{2}\.\d{1,2})\b/g)].map((match) => `v${match[1]}`);
}

/**
 * Versions mentioned alongside the standalone word "ISM" in an RSS feed.
 * Requires a word boundary so words such as "mechanism" do not match.
 */
export function extractVersionsFromRss(xml) {
  return [...String(xml).matchAll(/\bISM\b[^<]*?\bv?(\d{4}\.\d{2}\.\d{1,2})\b/g)].map((match) => `v${match[1]}`);
}

/**
 * Map a scraped version onto a known tag name. Exact matches win; otherwise a tag
 * that is numerically identical (e.g. v2026.09.04 -> v2026.09.4) is used.
 */
export function resolveVersion(candidate, knownTags) {
  const tags = [...knownTags];
  if (tags.includes(candidate)) return candidate;
  return tags.find((tag) => compareVersions(tag, candidate) === 0) ?? candidate;
}

/**
 * Merge discovered versions into a de-duplicated, newest-first candidate list.
 * Versions confirmed by GitHub tags are marked `confirmed: true`; versions only
 * seen on cyber.gov.au are kept but marked unconfirmed.
 */
export function buildCandidates({ tags = [], scraped = [] }) {
  const confirmed = new Set(tags.filter(isVersion));
  const all = new Map();
  for (const tag of confirmed) all.set(tag, { version: tag, confirmed: true });
  for (const raw of scraped) {
    const version = resolveVersion(raw, confirmed);
    if (!isVersion(version) || all.has(version)) continue;
    // Skip scraped spellings that are numerically equal to something already queued.
    if ([...all.keys()].some((known) => compareVersions(known, version) === 0)) continue;
    all.set(version, { version, confirmed: false });
  }
  return [...all.values()].sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * Decide which candidates need downloading. Existing release files are immutable
 * snapshots of git tags and are skipped unless `force` is set. `limit` caps the
 * number of downloads (newest first); null/Infinity means no cap.
 */
export function planDownloads(candidates, existingVersions, { force = false, limit = null } = {}) {
  const existing = new Set(existingVersions);
  const pending = candidates.filter((candidate) => force || !existing.has(candidate.version));
  return Number.isFinite(limit) && limit >= 0 ? pending.slice(0, limit) : pending;
}

/** Parse ISM_RELEASE_COUNT: "all"/empty -> null (no cap), positive integer -> number. */
export function parseReleaseLimit(value) {
  if (value == null || value === "" || String(value).toLowerCase() === "all") return null;
  const count = Number(value);
  return Number.isInteger(count) && count > 0 ? count : null;
}

function propValues(node, name) {
  return (node.props ?? []).filter((prop) => prop.name === name).map((prop) => prop.value);
}

function firstProp(node, name) {
  return propValues(node, name)[0] ?? null;
}

function flattenParts(parts = []) {
  return parts.flatMap((part) => [{ name: part.name, prose: part.prose ?? "" }, ...flattenParts(part.parts ?? [])]);
}

function cleanControlTitle(control) {
  const controlId = control.id.toUpperCase();
  if (!control.title || /^Control:\s*ism-\d+/i.test(control.title)) {
    return controlId;
  }
  return control.title;
}

function documentId(version, controlId) {
  return `${version}_${controlId}`.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function normalizeControl(control, pathParts, version) {
  const proseParts = flattenParts(control.parts ?? []);
  const statement = proseParts.find((part) => part.name === "statement")?.prose ?? "";
  const body = proseParts
    .map((part) => part.prose)
    .filter(Boolean)
    .join("\n\n");
  const applicability = propValues(control, "applicability");
  const essentialEight = propValues(control, "essential-eight-applicability");
  const controlId = control.id.toUpperCase();
  const title = cleanControlTitle(control);

  return {
    objectID: documentId(version, control.id),
    id: control.id,
    controlId,
    version,
    release: version.replace(/^v/, ""),
    title,
    chapter: pathParts[0] ?? "ISM",
    section: pathParts.slice(1).join(" / ") || pathParts[0] || "ISM",
    topic: pathParts.at(-1) ?? "ISM",
    path: pathParts,
    statement,
    body,
    text: [controlId, title, pathParts.join(" "), body].filter(Boolean).join("\n"),
    revision: firstProp(control, "revision"),
    updated: firstProp(control, "updated"),
    applicability,
    applicabilityLabels: applicability.map((value) => APPLICABILITY_LABELS[value] ?? value),
    essentialEight,
    sortId: firstProp(control, "sort-id"),
  };
}

/** Flatten an OSCAL catalog into the release snapshot stored in data/ism/releases. */
export function normalizeCatalog(version, rawCatalog, { syncedAt = new Date().toISOString() } = {}) {
  if (!rawCatalog || typeof rawCatalog !== "object" || !rawCatalog.catalog) {
    throw new Error(`${version}: catalog JSON has no "catalog" root`);
  }
  const controls = [];

  function walk(node, pathParts = []) {
    const nextPath = node.title ? [...pathParts, node.title] : pathParts;
    for (const control of node.controls ?? []) {
      if (typeof control?.id !== "string" || !control.id) {
        throw new Error(`${version}: control without an id under "${nextPath.join(" / ")}"`);
      }
      controls.push(normalizeControl(control, nextPath, version));
    }
    for (const group of node.groups ?? []) {
      walk(group, nextPath);
    }
  }

  walk(rawCatalog.catalog);

  return {
    version,
    release: version.replace(/^v/, ""),
    title: rawCatalog.catalog?.metadata?.title ?? "Information security manual",
    sourceUrl: sourceUrlFor(version),
    syncedAt,
    count: controls.length,
    controls,
  };
}

function cleanCell(value) {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
}

/**
 * Convert Excel Unicode bullet lists ("\n• item") into the Markdown format used by
 * ASD's OSCAL catalog ("\n\n- item\n- item") so diffs against OSCAL stay noise-free.
 */
function normalizeAnnexProse(value) {
  const text = cleanCell(value);
  if (!text.includes("\n•")) return text;
  const lines = text.split("\n");
  const out = [];
  let inList = false;
  for (const rawLine of lines) {
    const bullet = /^\s*•\s*(.*)$/.exec(rawLine);
    if (bullet) {
      if (!inList && out.length > 0 && out[out.length - 1] !== "") out.push("");
      out.push(`- ${bullet[1]}`);
      inList = true;
    } else {
      if (inList && rawLine.trim() !== "" && out[out.length - 1] !== "") out.push("");
      out.push(rawLine);
      inList = false;
    }
  }
  return out.join("\n").trim();
}

function headerMap(headerRow) {
  const map = new Map();
  headerRow.forEach((cell, idx) => {
    const key = cleanCell(cell).toLowerCase();
    if (key && !map.has(key)) map.set(key, idx);
  });
  return map;
}

function principleTopicForFunction(fnName) {
  const clean = cleanCell(fnName);
  if (!clean) return "Cyber security principles";
  const titled = clean[0].toUpperCase() + clean.slice(1).toLowerCase();
  return `${titled} cyber security principles`;
}

/**
 * Normalise an official ASD System Security Plan Annex Template (.xlsx) workbook
 * (as returned by readXlsxSheets) into the same release snapshot schema as OSCAL.
 */
export function normalizeSspAnnexWorkbook(
  version,
  sheets,
  { sourceUrl, syncedAt = new Date().toISOString(), essentialEightByControlId = null } = {},
) {
  if (!isVersion(version)) throw new Error(`Invalid ISM version ${JSON.stringify(version)}`);
  const entries = sheets instanceof Map ? [...sheets.entries()] : Object.entries(sheets ?? {});

  const principlesEntry = entries.find(
    ([name, rows]) => /^principles\b/i.test(name) || (Array.isArray(rows?.[0]) && cleanCell(rows[0][0]).toLowerCase() === "function"),
  );
  const controlsEntry = entries.find(
    ([name, rows]) =>
      /^controls\b/i.test(name) ||
      (Array.isArray(rows?.[0]) && rows[0].some((cell) => cleanCell(cell).toLowerCase() === "guideline")),
  );
  if (!controlsEntry) {
    throw new Error(`${version}: SSP annex workbook has no Controls worksheet`);
  }

  const controls = [];
  let sortCounter = 0;

  if (principlesEntry) {
    const [, rows] = principlesEntry;
    const cols = headerMap(rows[0] ?? []);
    const fnCol = cols.get("function");
    const idCol = cols.get("identifier");
    const topicCol = cols.get("topic");
    const descCol = cols.get("description");
    if (fnCol !== undefined && idCol !== undefined && descCol !== undefined) {
      for (const row of rows.slice(1)) {
        const rawId = cleanCell(row[idCol]);
        const description = normalizeAnnexProse(row[descCol]);
        if (!rawId || !description) continue;
        const id = rawId.toLowerCase().startsWith("ism-principle-")
          ? rawId.toLowerCase()
          : `ism-principle-${rawId.toLowerCase()}`;
        const controlId = id.toUpperCase();
        const title = cleanCell(row[topicCol]) || controlId;
        const topicName = principleTopicForFunction(row[fnCol]);
        const pathParts = ["Cyber security principles", "The cyber security principles", topicName];
        sortCounter += 1;
        controls.push({
          objectID: documentId(version, id),
          id,
          controlId,
          version,
          release: version.replace(/^v/, ""),
          title,
          chapter: pathParts[0],
          section: pathParts.slice(1).join(" / "),
          topic: topicName,
          path: pathParts,
          statement: description,
          body: description,
          text: [controlId, title, pathParts.join(" "), description].filter(Boolean).join("\n"),
          revision: null,
          updated: null,
          applicability: [...ALL_CLASSIFICATION_CODES],
          applicabilityLabels: ALL_CLASSIFICATION_CODES.map((code) => APPLICABILITY_LABELS[code]),
          essentialEight: [...(essentialEightByControlId?.get(controlId) ?? [])],
          sortId: `annex.principle.${String(sortCounter).padStart(4, "0")}`,
        });
      }
    }
  }

  const [, controlRows] = controlsEntry;
  const cols = headerMap(controlRows[0] ?? []);
  const guidelineCol = cols.get("guideline");
  const sectionCol = cols.get("section");
  const topicCol = cols.get("topic");
  const idCol = cols.get("identifier");
  const revisionCol = cols.get("revision");
  const updatedCol = cols.get("updated");
  const descCol = cols.get("description");
  if (idCol === undefined || descCol === undefined || guidelineCol === undefined) {
    throw new Error(`${version}: Controls worksheet missing required columns`);
  }

  for (const row of controlRows.slice(1)) {
    const rawId = cleanCell(row[idCol]);
    const statement = normalizeAnnexProse(row[descCol]);
    if (!rawId || !statement) continue;
    const controlId = rawId.toUpperCase();
    const id = controlId.toLowerCase();
    const guideline = cleanCell(row[guidelineCol]) || "ISM";
    const sectionPart = sectionCol !== undefined ? cleanCell(row[sectionCol]) : "";
    const topicPart = topicCol !== undefined ? cleanCell(row[topicCol]) : "";
    const pathParts = [guideline, sectionPart, topicPart].filter(Boolean);
    const applicability = ALL_CLASSIFICATION_CODES.filter((code) => {
      const idx = cols.get(code.toLowerCase());
      return idx !== undefined && /^yes$/i.test(cleanCell(row[idx]));
    });
    const revision = revisionCol !== undefined ? cleanCell(row[revisionCol]) || null : null;
    const updated = updatedCol !== undefined ? cleanCell(row[updatedCol]) || null : null;
    const essentialEight = [...(essentialEightByControlId?.get(controlId) ?? [])];
    sortCounter += 1;

    controls.push({
      objectID: documentId(version, id),
      id,
      controlId,
      version,
      release: version.replace(/^v/, ""),
      title: controlId,
      chapter: pathParts[0] ?? "ISM",
      section: pathParts.slice(1).join(" / ") || pathParts[0] || "ISM",
      topic: pathParts.at(-1) ?? "ISM",
      path: pathParts,
      statement,
      body: statement,
      text: [controlId, controlId, pathParts.join(" "), statement].filter(Boolean).join("\n"),
      revision,
      updated,
      applicability,
      applicabilityLabels: applicability.map((code) => APPLICABILITY_LABELS[code] ?? code),
      essentialEight,
      sortId: `annex.control.${String(sortCounter).padStart(4, "0")}`,
    });
  }

  return {
    version,
    release: version.replace(/^v/, ""),
    title: "Information security manual",
    sourceUrl: sourceUrl ?? CYBER_ISM_PAGE,
    sourceType: SOURCE_TYPE_CYBER_SSP_ANNEX,
    syncedAt,
    count: controls.length,
    controls,
  };
}

/** Returns a list of problems; an empty list means the snapshot is acceptable. */
export function validateRelease(snapshot, { minControls = MIN_CONTROLS } = {}) {
  const problems = [];
  if (!snapshot || typeof snapshot !== "object") return ["snapshot is not an object"];
  if (!isVersion(snapshot.version)) problems.push(`invalid version ${JSON.stringify(snapshot.version)}`);
  const controls = Array.isArray(snapshot.controls) ? snapshot.controls : [];
  if (!Array.isArray(snapshot.controls)) problems.push("controls is not an array");
  if (snapshot.count !== controls.length) problems.push(`count ${snapshot.count} != controls.length ${controls.length}`);
  if (controls.length < minControls) problems.push(`only ${controls.length} controls (expected >= ${minControls})`);
  const missing = controls.filter((control) => !control?.controlId || !control?.version).length;
  if (missing > 0) problems.push(`${missing} controls missing controlId or version`);
  return problems;
}

/** A release file already on disk counts as usable when it parses and has controls. */
export function isUsableReleaseFile(snapshot) {
  return Boolean(
    snapshot &&
      isVersion(snapshot.version) &&
      Number.isInteger(snapshot.count) &&
      snapshot.count > 0 &&
      Array.isArray(snapshot.controls),
  );
}

export function releaseSummary({ version, release, title, sourceUrl, sourceType, count, syncedAt }) {
  const summary = { version, release, title, sourceUrl, count, syncedAt };
  if (sourceType) summary.sourceType = sourceType;
  return summary;
}

/**
 * Build the manifest from release summaries (normally every usable release file on
 * disk). Duplicates are collapsed and the list is ordered newest first.
 */
export function buildManifest(summaries, { generatedAt, rssFeed }) {
  const byVersion = new Map();
  for (const summary of summaries) byVersion.set(summary.version, releaseSummary(summary));
  const releases = [...byVersion.values()].sort((a, b) => compareVersions(b.version, a.version));
  return { generatedAt, source: MANIFEST_SOURCE, rssFeed, releases };
}

function withoutGeneratedAt(manifest) {
  if (!manifest || typeof manifest !== "object") return manifest;
  const { generatedAt: _ignored, ...rest } = manifest;
  return rest;
}

/** True when two manifests differ only (if at all) in generatedAt. */
export function manifestsEquivalent(a, b) {
  return JSON.stringify(withoutGeneratedAt(a)) === JSON.stringify(withoutGeneratedAt(b));
}

/**
 * Return the manifest that should be on disk: the previous one (unchanged, keeping its
 * generatedAt) when content is identical, otherwise `next`.
 */
export function chooseManifest(previous, next) {
  if (previous && manifestsEquivalent(previous, next)) {
    return { manifest: { ...next, generatedAt: previous.generatedAt }, changed: false };
  }
  return { manifest: next, changed: true };
}
