// Client-side IRAP Assessment Workbench for /irap/.
// 100% browser-side: auto-saves to localStorage, exports/imports clean JSON,
// and exports completed ASD-format SSP Annex (.xlsx / .csv) spreadsheets.
import { toCsv } from "./csv.js";
import {
  ASSESSMENT_OUTCOMES,
  IMPLEMENTATION_STATUSES,
  IRAP_STORAGE_KEY,
  RISK_RATINGS,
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
} from "./irap-core.js";
import { CLASS_LABELS, annexSectionName, annexTopicName, isPrincipleControl } from "./ssp-core.js";

const PAGE_SIZE = 30;
const app = document.getElementById("irap-app");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function outcomeClass(outcome) {
  switch (outcome) {
    case "Effective":
      return "outcome-effective";
    case "Alternate Control":
      return "outcome-alternate";
    case "Ineffective":
      return "outcome-ineffective";
    case "No Visibility":
      return "outcome-novisibility";
    case "Not Applicable":
      return "outcome-na";
    default:
      return "outcome-pending";
  }
}

function buildSelect(options, value, ariaLabel) {
  const select = el("select", "irap-select");
  select.setAttribute("aria-label", ariaLabel);
  for (const optVal of options) {
    const opt = el("option", "", optVal);
    opt.value = optVal;
    if (optVal === value) opt.selected = true;
    select.append(opt);
  }
  return select;
}

async function init() {
  app.hidden = false;

  // Profile & scope inputs
  const versionSelect = document.getElementById("irap-version");
  const systemInput = document.getElementById("irap-system");
  const ownerInput = document.getElementById("irap-owner");
  const assessorInput = document.getElementById("irap-assessor");
  const stageSelect = document.getElementById("irap-stage");
  const boundaryInput = document.getElementById("irap-boundary");
  const principlesBox = document.getElementById("irap-principles");
  const classBoxes = [...app.querySelectorAll('input[name="irap-class"]')];
  const e8Boxes = [...app.querySelectorAll('input[name="irap-e8"]')];

  // Action bar buttons & import input
  const exportJsonBtn = document.getElementById("irap-export-json");
  const importJsonBtn = document.getElementById("irap-import-json");
  const importFileInput = document.getElementById("irap-import-file");
  const exportXlsxBtn = document.getElementById("irap-export-xlsx");
  const exportCsvBtn = document.getElementById("irap-export-csv");
  const clearBtn = document.getElementById("irap-clear");
  const saveStatusEl = document.getElementById("irap-save-status");
  const noticeEl = document.getElementById("irap-notice");
  const dropZoneEl = document.getElementById("irap-dropzone");

  // Progress & stats
  const progressBar = document.getElementById("irap-progress-bar");
  const progressLabel = document.getElementById("irap-progress-label");
  const statEffective = document.getElementById("irap-stat-effective");
  const statAlternate = document.getElementById("irap-stat-alternate");
  const statIneffective = document.getElementById("irap-stat-ineffective");
  const statNoVis = document.getElementById("irap-stat-novis");
  const statNa = document.getElementById("irap-stat-na");
  const statRemaining = document.getElementById("irap-stat-remaining");

  // Filter controls
  const presetButtons = [...app.querySelectorAll("[data-preset]")];
  const chapterFilter = document.getElementById("irap-filter-chapter");
  const outcomeFilter = document.getElementById("irap-filter-outcome");
  const implFilter = document.getElementById("irap-filter-impl");
  const riskFilter = document.getElementById("irap-filter-risk");
  const queryFilter = document.getElementById("irap-filter-q");
  const resetFiltersBtn = document.getElementById("irap-filter-reset");

  // Bulk update controls
  const bulkCountEl = document.getElementById("irap-bulk-count");
  const bulkImpl = document.getElementById("irap-bulk-impl");
  const bulkOutcome = document.getElementById("irap-bulk-outcome");
  const bulkResp = document.getElementById("irap-bulk-resp");
  const bulkSource = document.getElementById("irap-bulk-source");
  const bulkRisk = document.getElementById("irap-bulk-risk");
  const bulkComment = document.getElementById("irap-bulk-comment");
  const bulkApplyBtn = document.getElementById("irap-bulk-apply");

  // Results list
  const listStatusEl = document.getElementById("irap-list-status");
  const listEl = document.getElementById("irap-results");
  const showMoreBtn = document.getElementById("irap-show-more");

  const validVersions = new Set([...versionSelect.options].map((o) => o.value));
  const defaultVersion = versionSelect.value;
  const releaseCache = new Map();

  let state = createEmptyState(defaultVersion);
  let currentRelease = null;
  let scoped = [];
  let filtered = [];
  let shown = 0;
  let activePreset = "all";
  let loadToken = 0;

  function showNotice(text, tone = "info") {
    noticeEl.textContent = text;
    noticeEl.className = tone === "warn" ? "notice notice-warn" : "notice";
    noticeEl.hidden = !text;
  }

  function persistLocal() {
    try {
      window.localStorage.setItem(IRAP_STORAGE_KEY, serializeIrapJson(state));
      const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      saveStatusEl.textContent = `Saved locally in browser · ${now}`;
    } catch {
      saveStatusEl.textContent = "Local browser storage unavailable — use Export JSON to save.";
    }
  }

  function restoreLocal() {
    try {
      const saved = window.localStorage.getItem(IRAP_STORAGE_KEY);
      if (!saved) return false;
      const parsed = parseIrapJson(saved, { validVersions, fallbackVersion: defaultVersion });
      state = parsed.state;
      saveStatusEl.textContent =
        parsed.importedCount > 0
          ? `Restored ${parsed.importedCount.toLocaleString()} saved assessment${parsed.importedCount === 1 ? "" : "s"} from this browser.`
          : "Draft metadata restored from this browser.";
      return true;
    } catch {
      return false;
    }
  }

  function applyUrlDefaultsIfEmpty() {
    const params = new URLSearchParams(window.location.search);
    if (!params.toString()) return;
    if (Object.keys(state.assessments).length > 0 || state.meta.systemName) return;
    const v = params.get("version");
    if (v && validVersions.has(v)) state.meta.version = v;
    if (params.get("system")) state.meta.systemName = params.get("system").slice(0, 160);
    if (params.get("owner")) state.meta.systemOwner = params.get("owner").slice(0, 160);
    if (params.get("boundary")) state.meta.boundary = params.get("boundary").slice(0, 4000);
    const cls = params.getAll("class").filter((c) => ["NC", "OS", "P", "S", "TS"].includes(c));
    if (cls.length) state.meta.classes = cls;
    const e8 = params.getAll("e8").filter((l) => ["ML1", "ML2", "ML3"].includes(l));
    if (e8.length) state.meta.e8 = e8;
    if (params.get("principles") === "0") state.meta.includePrinciples = false;
  }

  function writeProfileInputs() {
    versionSelect.value = validVersions.has(state.meta.version) ? state.meta.version : defaultVersion;
    state.meta.version = versionSelect.value;
    systemInput.value = state.meta.systemName;
    ownerInput.value = state.meta.systemOwner;
    assessorInput.value = state.meta.assessor;
    stageSelect.value = state.meta.stage;
    boundaryInput.value = state.meta.boundary;
    principlesBox.checked = state.meta.includePrinciples !== false;
    for (const box of classBoxes) box.checked = state.meta.classes.includes(box.value);
    for (const box of e8Boxes) box.checked = state.meta.e8.includes(box.value);
  }

  function readProfileInputs() {
    state = {
      ...state,
      meta: {
        ...state.meta,
        version: versionSelect.value,
        systemName: systemInput.value.slice(0, 160),
        systemOwner: ownerInput.value.slice(0, 160),
        assessor: assessorInput.value.slice(0, 160),
        stage: stageSelect.value,
        boundary: boundaryInput.value.slice(0, 4000),
        includePrinciples: principlesBox.checked,
        classes: classBoxes.filter((b) => b.checked).map((b) => b.value),
        e8: e8Boxes.filter((b) => b.checked).map((b) => b.value),
      },
    };
  }

  async function loadRelease(version) {
    if (!releaseCache.has(version)) {
      const url = new URL(`../data/releases/${encodeURIComponent(version)}.json`, document.baseURI);
      const promise = fetch(url, { credentials: "same-origin" }).then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      });
      releaseCache.set(version, promise);
      promise.catch(() => releaseCache.delete(version));
    }
    return releaseCache.get(version);
  }

  function populateChapterFilter(controls) {
    const chapters = [];
    const seen = new Set();
    for (const c of controls) {
      if (c.chapter && !seen.has(c.chapter)) {
        seen.add(c.chapter);
        chapters.push(c.chapter);
      }
    }
    const previous = chapterFilter.value;
    chapterFilter.replaceChildren(el("option", "", "All chapters"));
    chapterFilter.options[0].value = "";
    for (const ch of chapters) {
      const opt = el("option", "", ch);
      opt.value = ch;
      chapterFilter.append(opt);
    }
    chapterFilter.value = seen.has(previous) ? previous : "";
  }

  function updateSummaryUI() {
    const summary = computeIrapSummary(scoped, state);
    progressBar.value = summary.percent;
    progressLabel.textContent = `${summary.assessed.toLocaleString()} of ${summary.total.toLocaleString()} controls assessed (${summary.percent}%)`;
    statEffective.textContent = (summary.outcomes.Effective ?? 0).toLocaleString();
    statAlternate.textContent = (summary.outcomes["Alternate Control"] ?? 0).toLocaleString();
    statIneffective.textContent = (summary.outcomes.Ineffective ?? 0).toLocaleString();
    statNoVis.textContent = (summary.outcomes["No Visibility"] ?? 0).toLocaleString();
    statNa.textContent = (summary.outcomes["Not Applicable"] ?? 0).toLocaleString();
    statRemaining.textContent = summary.remaining.toLocaleString();

    const hasScope = summary.total > 0;
    exportXlsxBtn.disabled = !hasScope;
    exportCsvBtn.disabled = !hasScope;

    const allPreset = presetButtons.find((b) => b.dataset.preset === "all");
    const unassessedPreset = presetButtons.find((b) => b.dataset.preset === "unassessed");
    const assessedPreset = presetButtons.find((b) => b.dataset.preset === "assessed");
    const findingsPreset = presetButtons.find((b) => b.dataset.preset === "findings");
    if (allPreset) allPreset.textContent = `All (${summary.total.toLocaleString()})`;
    if (unassessedPreset) unassessedPreset.textContent = `Unassessed (${summary.remaining.toLocaleString()})`;
    if (assessedPreset) assessedPreset.textContent = `Assessed (${summary.assessed.toLocaleString()})`;
    if (findingsPreset) findingsPreset.textContent = `Findings (${summary.findings.toLocaleString()})`;

    if (summary.outOfScopeCount > 0 && noticeEl.hidden) {
      showNotice(
        `${summary.outOfScopeCount.toLocaleString()} saved assessment${summary.outOfScopeCount === 1 ? " is" : "s are"} outside the current ISM version or classification scope (preserved in Export JSON).`,
      );
    }
  }

  function renderControlCard(control) {
    const entry = getAssessment(state, control.id);
    const li = el("li", `irap-card ${outcomeClass(entry.assessmentOutcome)}`);
    li.dataset.controlId = control.id;

    const header = el("div", "irap-card-head");
    const titleWrap = el("div");
    const headLine = el("p", "control-head");
    const link = el("a", "control-id", control.id);
    link.href = `../controls/${encodeURIComponent(control.id)}/`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    headLine.append(link, " ", el("span", "control-title", annexTopicName(control) || control.title || control.id));
    if (isPrincipleControl(control)) headLine.append(" ", el("span", "badge badge-introduced", "Principle"));
    titleWrap.append(headLine);

    const sec = annexSectionName(control);
    titleWrap.append(el("p", "muted small", sec ? `${control.chapter} › ${sec}` : control.chapter));

    const outcomeBadge = el("span", `badge irap-outcome-badge ${outcomeClass(entry.assessmentOutcome)}`, entry.assessmentOutcome);
    header.append(titleWrap, outcomeBadge);
    li.append(header);

    li.append(el("p", "statement", control.statement));

    const chips = el("div", "chip-row");
    if (control.applicability?.length) {
      const ul = el("ul", "chips");
      ul.setAttribute("aria-label", "Classification applicability");
      for (const code of control.applicability) {
        ul.append(el("li", "chip chip-class", CLASS_LABELS[code] ?? code));
      }
      chips.append(ul);
    }
    if (control.e8?.length) {
      const ul = el("ul", "chips");
      ul.setAttribute("aria-label", "Essential Eight maturity levels");
      for (const level of control.e8) {
        ul.append(el("li", "chip chip-e8", `Essential Eight ${level}`));
      }
      chips.append(ul);
    }
    if (control.revision || control.updated) {
      const metaText = [control.revision ? `Rev ${control.revision}` : null, control.updated ? `Updated ${control.updated}` : null]
        .filter(Boolean)
        .join(" · ");
      chips.append(el("span", "muted small", metaText));
    }
    li.append(chips);

    // Inline assessment controls
    const grid = el("div", "irap-fields");

    const implSelect = buildSelect(IMPLEMENTATION_STATUSES, entry.implementationStatus, `${control.id} implementation status`);
    const outcomeSelect = buildSelect(ASSESSMENT_OUTCOMES, entry.assessmentOutcome, `${control.id} assessment outcome`);
    const riskSelect = buildSelect(RISK_RATINGS, entry.riskRating, `${control.id} risk rating`);

    const respInput = el("input", "irap-input");
    respInput.type = "text";
    respInput.maxLength = 160;
    respInput.value = entry.responsibility;
    respInput.setAttribute("list", "irap-resp-list");
    respInput.setAttribute("aria-label", `${control.id} responsibility`);

    const srcInput = el("input", "irap-input");
    srcInput.type = "text";
    srcInput.maxLength = 160;
    srcInput.value = entry.implementationSource;
    srcInput.setAttribute("list", "irap-src-list");
    srcInput.setAttribute("aria-label", `${control.id} implementation source`);

    const commentBox = el("textarea", "irap-textarea");
    commentBox.rows = 2;
    commentBox.maxLength = 8000;
    commentBox.placeholder = "Implementation notes, evidence references, or IRAP findings…";
    commentBox.value = entry.comments;
    commentBox.setAttribute("aria-label", `${control.id} assessment comments`);

    const wrapField = (labelText, inputNode, wide = false) => {
      const box = el("label", wide ? "irap-field irap-field-wide" : "irap-field");
      box.append(el("span", "irap-field-label", labelText), inputNode);
      return box;
    };

    grid.append(
      wrapField("Implementation status", implSelect),
      wrapField("Assessment outcome", outcomeSelect),
      wrapField("Risk rating", riskSelect),
      wrapField("Responsibility", respInput),
      wrapField("Implementation source", srcInput),
      wrapField("Assessment comments & evidence", commentBox, true),
    );
    li.append(grid);

    const commitPatch = (patch) => {
      state = setAssessment(state, control.id, patch);
      const updated = getAssessment(state, control.id);
      li.className = `irap-card ${outcomeClass(updated.assessmentOutcome)}`;
      outcomeBadge.className = `badge irap-outcome-badge ${outcomeClass(updated.assessmentOutcome)}`;
      outcomeBadge.textContent = updated.assessmentOutcome;
      persistLocal();
      updateSummaryUI();
    };

    implSelect.addEventListener("change", () => {
      const patch = { implementationStatus: implSelect.value };
      // Convenience: marking Not Applicable while Not Assessed aligns the outcome too.
      if (implSelect.value === "Not Applicable" && outcomeSelect.value === "Not Assessed") {
        outcomeSelect.value = "Not Applicable";
        patch.assessmentOutcome = "Not Applicable";
      }
      commitPatch(patch);
    });
    outcomeSelect.addEventListener("change", () => {
      const patch = { assessmentOutcome: outcomeSelect.value };
      if (outcomeSelect.value === "Not Applicable" && implSelect.value === "Not Determined") {
        implSelect.value = "Not Applicable";
        patch.implementationStatus = "Not Applicable";
      }
      commitPatch(patch);
    });
    riskSelect.addEventListener("change", () => commitPatch({ riskRating: riskSelect.value }));

    let textTimer = 0;
    const scheduleTextSave = () => {
      window.clearTimeout(textTimer);
      textTimer = window.setTimeout(() => {
        commitPatch({
          responsibility: respInput.value,
          implementationSource: srcInput.value,
          comments: commentBox.value,
        });
      }, 200);
    };
    respInput.addEventListener("input", scheduleTextSave);
    respInput.addEventListener("change", () => commitPatch({ responsibility: respInput.value }));
    srcInput.addEventListener("input", scheduleTextSave);
    srcInput.addEventListener("change", () => commitPatch({ implementationSource: srcInput.value }));
    commentBox.addEventListener("input", scheduleTextSave);

    return li;
  }

  function appendPage() {
    const frag = document.createDocumentFragment();
    for (const control of filtered.slice(shown, shown + PAGE_SIZE)) {
      frag.append(renderControlCard(control));
    }
    listEl.append(frag);
    shown = Math.min(filtered.length, shown + PAGE_SIZE);
    showMoreBtn.hidden = shown >= filtered.length;
    if (!showMoreBtn.hidden) {
      showMoreBtn.textContent = `Show more (${(filtered.length - shown).toLocaleString()} remaining)`;
    }
  }

  function renderList() {
    for (const btn of presetButtons) {
      btn.setAttribute("aria-pressed", btn.dataset.preset === activePreset ? "true" : "false");
    }
    filtered = filterIrapControls(scoped, state, {
      chapter: chapterFilter.value,
      outcome: outcomeFilter.value,
      implStatus: implFilter.value,
      risk: riskFilter.value,
      preset: activePreset,
      q: queryFilter.value,
    });
    shown = 0;
    listEl.replaceChildren();
    appendPage();

    bulkCountEl.textContent = filtered.length.toLocaleString();
    bulkApplyBtn.disabled = filtered.length === 0;
    listStatusEl.textContent =
      filtered.length === scoped.length
        ? `Showing ${scoped.length.toLocaleString()} controls in scope (${state.meta.version}).`
        : `Showing ${filtered.length.toLocaleString()} of ${scoped.length.toLocaleString()} scoped controls (${state.meta.version}).`;
  }

  function refreshScopeAndRender() {
    if (!currentRelease) return;
    scoped = scopedIrapControls(currentRelease.controls ?? [], state.meta);
    populateChapterFilter(scoped);
    updateSummaryUI();
    renderList();
  }

  async function loadCurrentVersion() {
    const token = ++loadToken;
    const version = state.meta.version || defaultVersion;
    listStatusEl.textContent = `Loading ISM ${version} controls…`;
    try {
      const release = await loadRelease(version);
      if (token !== loadToken) return;
      currentRelease = release;
      refreshScopeAndRender();
    } catch {
      if (token !== loadToken) return;
      listStatusEl.textContent = `Could not load ISM ${version} control data.`;
      listEl.replaceChildren();
    }
  }

  function filenamePrefix() {
    const sys = slugify(state.meta.systemName);
    const ver = (state.meta.version || defaultVersion).replace(/^v/, "");
    const date = new Date().toISOString().slice(0, 10);
    return sys ? `irap-${sys}-ism-${ver}-${date}` : `irap-ism-${ver}-${date}`;
  }

  async function handleImportFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseIrapJson(text, { validVersions, fallbackVersion: defaultVersion });
      state = parsed.state;
      writeProfileInputs();
      persistLocal();
      const parts = [
        `Imported ${parsed.importedCount.toLocaleString()} control assessment${parsed.importedCount === 1 ? "" : "s"}`,
      ];
      if (state.meta.systemName) parts.push(`for "${state.meta.systemName}"`);
      if (parsed.versionAdjusted) {
        parts.push(`(original version ${parsed.requestedVersion} not in archive; switched to ${state.meta.version})`);
      } else {
        parts.push(`(${state.meta.version})`);
      }
      showNotice(`${parts.join(" ")}.`);
      await loadCurrentVersion();
    } catch (error) {
      showNotice(`Import failed: ${error?.message ?? "Could not read IRAP JSON file."}`, "warn");
    } finally {
      importFileInput.value = "";
    }
  }

  // Event wiring: profile & scope
  versionSelect.addEventListener("change", () => {
    readProfileInputs();
    persistLocal();
    showNotice("");
    void loadCurrentVersion();
  });
  for (const box of [...classBoxes, ...e8Boxes, principlesBox]) {
    box.addEventListener("change", () => {
      readProfileInputs();
      persistLocal();
      showNotice("");
      refreshScopeAndRender();
    });
  }
  stageSelect.addEventListener("change", () => {
    readProfileInputs();
    persistLocal();
  });
  let metaTimer = 0;
  for (const input of [systemInput, ownerInput, assessorInput, boundaryInput]) {
    input.addEventListener("input", () => {
      window.clearTimeout(metaTimer);
      metaTimer = window.setTimeout(() => {
        readProfileInputs();
        persistLocal();
      }, 200);
    });
  }

  // Event wiring: filters
  for (const btn of presetButtons) {
    btn.addEventListener("click", () => {
      activePreset = btn.dataset.preset;
      renderList();
    });
  }
  for (const select of [chapterFilter, outcomeFilter, implFilter, riskFilter]) {
    select.addEventListener("change", renderList);
  }
  let qTimer = 0;
  queryFilter.addEventListener("input", () => {
    window.clearTimeout(qTimer);
    qTimer = window.setTimeout(renderList, 150);
  });
  resetFiltersBtn.addEventListener("click", () => {
    activePreset = "all";
    chapterFilter.value = "";
    outcomeFilter.value = "";
    implFilter.value = "";
    riskFilter.value = "";
    queryFilter.value = "";
    renderList();
  });

  // Bulk apply
  bulkApplyBtn.addEventListener("click", () => {
    if (!filtered.length) return;
    const patch = {
      implementationStatus: bulkImpl.value,
      assessmentOutcome: bulkOutcome.value,
      responsibility: bulkResp.value.trim(),
      implementationSource: bulkSource.value.trim(),
      riskRating: bulkRisk.value,
      comments: bulkComment.value.trim(),
    };
    const hasChanges = Object.values(patch).some(Boolean);
    if (!hasChanges) {
      showNotice("Choose at least one field in the bulk update bar before applying.", "warn");
      return;
    }
    if (
      filtered.length > 20 &&
      !window.confirm(`Apply these fields to all ${filtered.length.toLocaleString()} currently filtered controls?`)
    ) {
      return;
    }
    state = applyBulkAssessment(
      state,
      filtered.map((c) => c.id),
      patch,
    );
    persistLocal();
    updateSummaryUI();
    renderList();
    showNotice(`Updated ${filtered.length.toLocaleString()} filtered control${filtered.length === 1 ? "" : "s"}.`);
  });

  // Exports & import
  exportJsonBtn.addEventListener("click", () => {
    readProfileInputs();
    const jsonText = serializeIrapJson(state);
    downloadBlob(`${filenamePrefix()}.json`, new Blob([jsonText], { type: "application/json;charset=utf-8" }));
    showNotice("Exported IRAP assessment JSON. You can re-import this file anytime to resume.");
  });
  importJsonBtn.addEventListener("click", () => importFileInput.click());
  importFileInput.addEventListener("change", () => void handleImportFile(importFileInput.files?.[0]));

  // Drag & drop JSON import on the toolbar
  dropZoneEl.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropZoneEl.classList.add("is-dragover");
  });
  dropZoneEl.addEventListener("dragleave", () => dropZoneEl.classList.remove("is-dragover"));
  dropZoneEl.addEventListener("drop", (event) => {
    event.preventDefault();
    dropZoneEl.classList.remove("is-dragover");
    const file = event.dataTransfer?.files?.[0];
    if (file) void handleImportFile(file);
  });

  exportXlsxBtn.addEventListener("click", () => {
    if (!scoped.length) return;
    readProfileInputs();
    const bytes = buildIrapXlsx(scoped, state);
    downloadBlob(
      `${filenamePrefix()}-ssp-annex.xlsx`,
      new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    );
  });
  exportCsvBtn.addEventListener("click", () => {
    if (!scoped.length) return;
    readProfileInputs();
    const { header, rows } = buildIrapCsvData(scoped, state);
    downloadBlob(`${filenamePrefix()}.csv`, new Blob([toCsv(header, rows)], { type: "text/csv;charset=utf-8" }));
  });
  clearBtn.addEventListener("click", () => {
    const count = Object.keys(state.assessments).length;
    const msg = count
      ? `Clear all ${count.toLocaleString()} saved control assessments and start a new IRAP? Export JSON first if you want a backup.`
      : "Reset assessment details and start fresh?";
    if (!window.confirm(msg)) return;
    state = createEmptyState(defaultVersion);
    try {
      window.localStorage.removeItem(IRAP_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    writeProfileInputs();
    saveStatusEl.textContent = "Started new assessment (browser storage cleared).";
    showNotice("");
    void loadCurrentVersion();
  });

  showMoreBtn.addEventListener("click", () => {
    const firstNew = shown;
    appendPage();
    listEl.children[firstNew]?.querySelector("a")?.focus();
  });

  // Boot: restore localStorage (or URL params), render profile, load release
  restoreLocal();
  applyUrlDefaultsIfEmpty();
  writeProfileInputs();
  await loadCurrentVersion();
}

if (app) init();
