// Client-side SSP Annex Generator for /ssp/. Builds ASD-aligned SSP Annex
// workbooks (.xlsx) and spreadsheets (.csv) completely in the browser.
import { toCsv } from "./csv.js";
import {
  CLASS_LABELS,
  annexSectionName,
  annexTopicName,
  buildSspAnnexXlsx,
  buildSspCsvData,
  isPrincipleControl,
  selectSspControls,
} from "./ssp-core.js";

const PAGE_SIZE = 50;
const app = document.getElementById("ssp-app");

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

function renderControlRow(control) {
  const item = el("li", "result");
  const head = el("p", "control-head");
  const link = el("a", "control-id", control.id);
  link.href = `../controls/${encodeURIComponent(control.id)}/`;
  head.append(link, " ", el("span", "control-title", annexTopicName(control) || control.title || control.id));
  if (isPrincipleControl(control)) head.append(" ", el("span", "badge badge-introduced", "Principle"));
  item.append(head);

  const sec = annexSectionName(control);
  item.append(el("p", "muted small", sec ? `${control.chapter} › ${sec}` : control.chapter));
  item.append(el("p", "statement", control.statement));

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
  item.append(chips);
  return item;
}

async function init() {
  app.hidden = false;
  const form = document.getElementById("ssp-form");
  const versionSelect = document.getElementById("ssp-version");
  const systemNameInput = document.getElementById("ssp-system");
  const ownerInput = document.getElementById("ssp-owner");
  const modeSelect = document.getElementById("ssp-mode");
  const boundaryInput = document.getElementById("ssp-boundary");
  const chapterSelect = document.getElementById("ssp-chapter");
  const includePrinciplesBox = document.getElementById("ssp-principles");
  const resetBtn = document.getElementById("ssp-reset");
  const statusEl = document.getElementById("ssp-status");
  const statControls = document.getElementById("ssp-stat-controls");
  const statPrinciples = document.getElementById("ssp-stat-principles");
  const statChapters = document.getElementById("ssp-stat-chapters");
  const downloadXlsxBtn = document.getElementById("ssp-download-xlsx");
  const downloadCsvBtn = document.getElementById("ssp-download-csv");
  const listEl = document.getElementById("ssp-results");
  const showMoreBtn = document.getElementById("ssp-show-more");
  const boxes = (name) => [...form.querySelectorAll(`input[name="${name}"]`)];

  const validVersions = new Set([...versionSelect.options].map((o) => o.value));
  const releaseCache = new Map();
  let currentRelease = null;
  let selection = { all: [], principles: [], controls: [] };
  let shown = 0;
  let loadToken = 0;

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

  function readState() {
    return {
      version: versionSelect.value,
      systemName: systemNameInput.value.trim().slice(0, 120),
      owner: ownerInput.value.trim().slice(0, 120),
      mode: modeSelect.value === "relevant" ? "relevant" : "baseline",
      boundary: boundaryInput.value.trim().slice(0, 2000),
      classes: boxes("class").filter((b) => b.checked).map((b) => b.value),
      e8: boxes("e8").filter((b) => b.checked).map((b) => b.value),
      chapter: chapterSelect.value,
      includePrinciples: includePrinciplesBox.checked,
    };
  }

  function readUrl() {
    const params = new URLSearchParams(window.location.search);
    const v = params.get("version");
    if (v && validVersions.has(v)) versionSelect.value = v;
    systemNameInput.value = (params.get("system") ?? "").slice(0, 120);
    ownerInput.value = (params.get("owner") ?? "").slice(0, 120);
    modeSelect.value = params.get("mode") === "relevant" ? "relevant" : "baseline";
    boundaryInput.value = (params.get("boundary") ?? "").slice(0, 2000);
    const cls = params.getAll("class");
    for (const box of boxes("class")) box.checked = cls.includes(box.value);
    const e8 = params.getAll("e8");
    for (const box of boxes("e8")) box.checked = e8.includes(box.value);
    includePrinciplesBox.checked = params.get("principles") !== "0";
    return { chapter: params.get("chapter") ?? "" };
  }

  function syncUrl(mode = "replace") {
    const state = readState();
    const params = new URLSearchParams();
    if (state.version) params.set("version", state.version);
    if (state.systemName) params.set("system", state.systemName);
    if (state.owner) params.set("owner", state.owner);
    if (state.mode !== "baseline") params.set("mode", state.mode);
    if (state.boundary) params.set("boundary", state.boundary);
    for (const c of state.classes) params.append("class", c);
    for (const l of state.e8) params.append("e8", l);
    if (state.chapter) params.set("chapter", state.chapter);
    if (!state.includePrinciples) params.set("principles", "0");
    const search = params.toString();
    const next = search ? `${window.location.pathname}?${search}` : window.location.pathname;
    if (next === `${window.location.pathname}${window.location.search}`) return;
    window.history[mode === "push" ? "pushState" : "replaceState"](null, "", next);
  }

  function populateChapters(controls, preferred = "") {
    const chapters = [];
    const seen = new Set();
    for (const c of controls) {
      if (c.chapter && !seen.has(c.chapter)) {
        seen.add(c.chapter);
        chapters.push(c.chapter);
      }
    }
    const current = preferred || chapterSelect.value;
    chapterSelect.replaceChildren(el("option", "", "All chapters"));
    chapterSelect.options[0].value = "";
    for (const ch of chapters) {
      const opt = el("option", "", ch);
      opt.value = ch;
      chapterSelect.append(opt);
    }
    chapterSelect.value = seen.has(current) ? current : "";
  }

  function appendPage() {
    const frag = document.createDocumentFragment();
    for (const control of selection.all.slice(shown, shown + PAGE_SIZE)) {
      frag.append(renderControlRow(control));
    }
    listEl.append(frag);
    shown = Math.min(selection.all.length, shown + PAGE_SIZE);
    showMoreBtn.hidden = shown >= selection.all.length;
    if (!showMoreBtn.hidden) {
      showMoreBtn.textContent = `Show more (${(selection.all.length - shown).toLocaleString()} remaining)`;
    }
  }

  function render() {
    if (!currentRelease) return;
    const state = readState();
    selection = selectSspControls(currentRelease.controls ?? [], state);
    const chapterCount = new Set(selection.all.map((c) => c.chapter).filter(Boolean)).size;

    statControls.textContent = selection.controls.length.toLocaleString();
    statPrinciples.textContent = selection.principles.length.toLocaleString();
    statChapters.textContent = chapterCount.toLocaleString();

    shown = 0;
    listEl.replaceChildren();
    appendPage();

    const disabled = selection.all.length === 0;
    downloadXlsxBtn.disabled = disabled;
    downloadCsvBtn.disabled = disabled;

    if (disabled) {
      statusEl.textContent = `No controls in ${currentRelease.version} match the selected SSP Annex scope.`;
    } else {
      statusEl.textContent = `Ready to export ${selection.controls.length.toLocaleString()} security controls and ${selection.principles.length.toLocaleString()} principles from ISM ${currentRelease.version}.`;
    }
  }

  async function loadAndRender(preferredChapter = "") {
    const token = ++loadToken;
    const version = versionSelect.value;
    statusEl.textContent = `Loading ISM ${version} controls…`;
    downloadXlsxBtn.disabled = true;
    downloadCsvBtn.disabled = true;
    try {
      const data = await loadRelease(version);
      if (token !== loadToken) return;
      currentRelease = data;
      populateChapters(data.controls ?? [], preferredChapter);
      render();
    } catch {
      if (token !== loadToken) return;
      statusEl.textContent = `Could not load ISM ${version} release data.`;
      listEl.replaceChildren();
    }
  }

  function filenamePrefix() {
    const state = readState();
    const systemSlug = slugify(state.systemName);
    const ver = state.version.replace(/^v/, "");
    return systemSlug ? `ssp-annex-${systemSlug}-ism-${ver}` : `ssp-annex-ism-${ver}`;
  }

  versionSelect.addEventListener("change", () => {
    syncUrl("push");
    void loadAndRender();
  });
  form.addEventListener("change", (event) => {
    if (event.target === versionSelect) return;
    syncUrl("push");
    render();
  });
  let timer = 0;
  for (const input of [systemNameInput, ownerInput, boundaryInput]) {
    input.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        syncUrl("replace");
        render();
      }, 150);
    });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    syncUrl("push");
    render();
  });
  resetBtn.addEventListener("click", () => {
    systemNameInput.value = "";
    ownerInput.value = "";
    modeSelect.value = "baseline";
    boundaryInput.value = "";
    chapterSelect.value = "";
    includePrinciplesBox.checked = true;
    for (const box of boxes("class")) box.checked = false;
    for (const box of boxes("e8")) box.checked = false;
    syncUrl("push");
    render();
  });
  showMoreBtn.addEventListener("click", () => {
    const firstNew = shown;
    appendPage();
    listEl.children[firstNew]?.querySelector("a")?.focus();
  });
  downloadXlsxBtn.addEventListener("click", () => {
    if (!selection.all.length) return;
    const state = readState();
    const bytes = buildSspAnnexXlsx(selection, { ...state, generatedAt: new Date().toISOString() });
    downloadBlob(
      `${filenamePrefix()}.xlsx`,
      new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    );
  });
  downloadCsvBtn.addEventListener("click", () => {
    if (!selection.all.length) return;
    const state = readState();
    const { header, rows } = buildSspCsvData(selection, state);
    const csv = toCsv(header, rows);
    downloadBlob(`${filenamePrefix()}.csv`, new Blob([csv], { type: "text/csv;charset=utf-8" }));
  });
  window.addEventListener("popstate", () => {
    const { chapter } = readUrl();
    void loadAndRender(chapter);
  });

  const { chapter } = readUrl();
  await loadAndRender(chapter);
}

if (app) init();
