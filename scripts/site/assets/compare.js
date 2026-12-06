// Client-side ISM version comparison for /compare/. Progressive enhancement:
// #compare-app stays hidden without JS and falls back to the per-release pages.
import {
  CLASS_LABELS,
  FIELD_LABELS,
  buildDiffCsv,
  compareSlimReleases,
  filterComparison,
} from "./compare-core.js";
import { toCsv } from "./csv.js";
import { wordDiff } from "./diff-core.js";

const PAGE_SIZE = 50;
const app = document.getElementById("compare-app");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function formatFieldValue(field, value) {
  if (value === null || value === undefined || value === "") return "none";
  if (field === "applicability") return value.length ? value.map((c) => CLASS_LABELS[c] ?? c).join(", ") : "none";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "none";
  return String(value);
}

function renderWordDiffNode(before, after) {
  const ops = wordDiff(before ?? "", after ?? "");
  if (!ops) {
    const wrap = el("div", "diff-fallback");
    const bDiv = el("div");
    bDiv.append(el("p", "diff-label", "Before"), el("p", "diff-block diff-before", before ?? ""));
    const aDiv = el("div");
    aDiv.append(el("p", "diff-label", "After"), el("p", "diff-block diff-after", after ?? ""));
    wrap.append(bDiv, aDiv);
    return wrap;
  }
  const p = el("p", "diff");
  ops.forEach((op, idx) => {
    if (idx > 0) p.append(" ");
    if (op.type === "del") p.append(el("del", "", op.text));
    else if (op.type === "ins") p.append(el("ins", "", op.text));
    else p.append(el("span", "", op.text));
  });
  return p;
}

function renderChangeItem(item) {
  const li = el("li", `change-item compare-item compare-${item.status}`);
  const control = item.to ?? item.from;

  const head = el("p", "control-head");
  const badgeClass =
    item.status === "added" ? "badge badge-introduced" : item.status === "removed" ? "badge badge-removed" : "badge badge-changed";
  head.append(el("span", badgeClass, item.status[0].toUpperCase() + item.status.slice(1)), " ");

  const link = el("a", "control-id", item.id);
  link.href = `../controls/${encodeURIComponent(item.id)}/`;
  head.append(link, " ", el("span", "control-title", control?.title ?? item.id));
  li.append(head);

  if (control?.chapter) {
    li.append(el("p", "muted small", control.section ? `${control.chapter} › ${control.section}` : control.chapter));
  }

  if (item.status === "added" || item.status === "removed") {
    li.append(el("p", "statement", control?.statement ?? ""));
    const meta = [
      control?.revision ? `Revision ${control.revision}` : null,
      control?.updated ? `Updated ${control.updated}` : null,
      control?.applicability?.length
        ? control.applicability.map((c) => CLASS_LABELS[c] ?? c).join(", ")
        : null,
    ].filter(Boolean);
    if (meta.length) li.append(el("p", "muted small", meta.join(" · ")));
    return li;
  }

  li.append(el("p", "small", `Fields changed: ${item.fields.map((f) => FIELD_LABELS[f] ?? f).join(", ")}`));
  const dl = el("dl", "changes");
  for (const field of item.fields) {
    const change = item.fieldChanges[field];
    const row = el("div", "change-row");
    row.append(el("dt", "", FIELD_LABELS[field] ?? field));
    const dd = el("dd");
    if (field === "statement") {
      dd.append(renderWordDiffNode(change.before, change.after));
    } else {
      dd.append(
        el("span", "before", formatFieldValue(field, change.before)),
        " → ",
        el("span", "after", formatFieldValue(field, change.after)),
      );
    }
    row.append(dd);
    dl.append(row);
  }
  li.append(dl);
  return li;
}

async function init() {
  app.hidden = false;
  const fromSelect = document.getElementById("compare-from");
  const toSelect = document.getElementById("compare-to");
  const swapBtn = document.getElementById("compare-swap");
  const chapterSelect = document.getElementById("compare-chapter");
  const queryInput = document.getElementById("compare-q");
  const statusButtons = [...app.querySelectorAll("[data-status]")];
  const statAdded = document.getElementById("stat-added");
  const statChanged = document.getElementById("stat-changed");
  const statRemoved = document.getElementById("stat-removed");
  const statUnchanged = document.getElementById("stat-unchanged");
  const statusEl = document.getElementById("compare-status");
  const legendEl = document.getElementById("compare-legend");
  const resultsEl = document.getElementById("compare-results");
  const showMoreBtn = document.getElementById("compare-show-more");
  const downloadBtn = document.getElementById("compare-download-csv");

  const validVersions = new Set([...fromSelect.options].map((o) => o.value));
  const releaseCache = new Map();
  let currentResult = null;
  let filtered = [];
  let shown = 0;
  let activeStatus = "all";
  let runToken = 0;

  async function loadRelease(version) {
    if (!releaseCache.has(version)) {
      const url = new URL(`../data/releases/${encodeURIComponent(version)}.json`, document.baseURI);
      const promise = fetch(url, { credentials: "same-origin" }).then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${version}`);
        return res.json();
      });
      releaseCache.set(version, promise);
      promise.catch(() => releaseCache.delete(version));
    }
    return releaseCache.get(version);
  }

  function readUrl() {
    const params = new URLSearchParams(window.location.search);
    const from = params.get("from");
    const to = params.get("to");
    const status = params.get("status");
    const chapter = params.get("chapter") ?? "";
    const q = (params.get("q") ?? "").slice(0, 200);
    if (from && validVersions.has(from)) fromSelect.value = from;
    if (to && validVersions.has(to)) toSelect.value = to;
    activeStatus = ["all", "added", "changed", "removed"].includes(status) ? status : "all";
    queryInput.value = q;
    return { chapter };
  }

  function syncUrl(mode = "replace") {
    const params = new URLSearchParams();
    params.set("from", fromSelect.value);
    params.set("to", toSelect.value);
    if (activeStatus !== "all") params.set("status", activeStatus);
    if (chapterSelect.value) params.set("chapter", chapterSelect.value);
    if (queryInput.value.trim()) params.set("q", queryInput.value.trim().slice(0, 200));
    const next = `${window.location.pathname}?${params.toString()}`;
    if (next === `${window.location.pathname}${window.location.search}`) return;
    window.history[mode === "push" ? "pushState" : "replaceState"](null, "", next);
  }

  function updateStatusButtons() {
    for (const btn of statusButtons) {
      btn.setAttribute("aria-pressed", btn.dataset.status === activeStatus ? "true" : "false");
    }
  }

  function populateChapters(changes, preferred = "") {
    const chapters = [...new Set(changes.flatMap((c) => [c.to?.chapter, c.from?.chapter]).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b),
    );
    const current = preferred || chapterSelect.value;
    chapterSelect.replaceChildren(el("option", "", "All chapters"));
    chapterSelect.options[0].value = "";
    for (const ch of chapters) {
      const opt = el("option", "", ch);
      opt.value = ch;
      chapterSelect.append(opt);
    }
    chapterSelect.value = chapters.includes(current) ? current : "";
  }

  function appendPage() {
    const frag = document.createDocumentFragment();
    for (const item of filtered.slice(shown, shown + PAGE_SIZE)) {
      frag.append(renderChangeItem(item));
    }
    resultsEl.append(frag);
    shown = Math.min(filtered.length, shown + PAGE_SIZE);
    showMoreBtn.hidden = shown >= filtered.length;
    if (!showMoreBtn.hidden) {
      showMoreBtn.textContent = `Show more (${(filtered.length - shown).toLocaleString()} remaining)`;
    }
  }

  function renderFiltered() {
    if (!currentResult) return;
    updateStatusButtons();
    filtered = filterComparison(currentResult.changes, {
      status: activeStatus,
      chapter: chapterSelect.value,
      q: queryInput.value,
    });
    shown = 0;
    resultsEl.replaceChildren();
    appendPage();

    const total = currentResult.changes.length;
    if (currentResult.from === currentResult.to) {
      statusEl.textContent = `Both selectors are set to ${currentResult.from}. Pick two different releases to compare.`;
    } else if (total === 0) {
      statusEl.textContent = `No control differences between ${currentResult.from} and ${currentResult.to}.`;
    } else if (filtered.length === total) {
      statusEl.textContent = `Showing ${total.toLocaleString()} differences from ${currentResult.from} to ${currentResult.to}.`;
    } else {
      statusEl.textContent = `Showing ${filtered.length.toLocaleString()} of ${total.toLocaleString()} differences from ${currentResult.from} to ${currentResult.to}.`;
    }
    legendEl.hidden = !filtered.some((item) => item.fields.includes("statement"));
    downloadBtn.disabled = filtered.length === 0;
  }

  async function runCompare(preferredChapter = "") {
    const token = ++runToken;
    const from = fromSelect.value;
    const to = toSelect.value;
    statusEl.textContent = `Comparing ${from} to ${to}…`;
    downloadBtn.disabled = true;
    try {
      const [fromData, toData] = await Promise.all([loadRelease(from), loadRelease(to)]);
      if (token !== runToken) return;
      currentResult = compareSlimReleases(fromData, toData);
      statAdded.textContent = currentResult.counts.added.toLocaleString();
      statChanged.textContent = currentResult.counts.changed.toLocaleString();
      statRemoved.textContent = currentResult.counts.removed.toLocaleString();
      statUnchanged.textContent = currentResult.counts.unchanged.toLocaleString();
      populateChapters(currentResult.changes, preferredChapter);
      renderFiltered();
    } catch {
      if (token !== runToken) return;
      statusEl.textContent = `Could not load release data for ${from} or ${to}.`;
      resultsEl.replaceChildren();
    }
  }

  fromSelect.addEventListener("change", () => {
    syncUrl("push");
    void runCompare();
  });
  toSelect.addEventListener("change", () => {
    syncUrl("push");
    void runCompare();
  });
  swapBtn.addEventListener("click", () => {
    const prevFrom = fromSelect.value;
    fromSelect.value = toSelect.value;
    toSelect.value = prevFrom;
    syncUrl("push");
    void runCompare();
  });
  chapterSelect.addEventListener("change", () => {
    syncUrl("push");
    renderFiltered();
  });
  for (const btn of statusButtons) {
    btn.addEventListener("click", () => {
      activeStatus = btn.dataset.status;
      syncUrl("push");
      renderFiltered();
    });
  }
  let timer = 0;
  queryInput.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      syncUrl("replace");
      renderFiltered();
    }, 150);
  });
  showMoreBtn.addEventListener("click", () => {
    const firstNew = shown;
    appendPage();
    resultsEl.children[firstNew]?.querySelector("a")?.focus();
  });
  downloadBtn.addEventListener("click", () => {
    if (!currentResult) return;
    const { header, rows } = buildDiffCsv({ ...currentResult, changes: filtered });
    const csv = toCsv(header, rows);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `ism-compare-${currentResult.from}-to-${currentResult.to}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  window.addEventListener("popstate", () => {
    const { chapter } = readUrl();
    void runCompare(chapter);
  });

  const { chapter } = readUrl();
  await runCompare(chapter);
}

if (app) init();
