/**
 * DeclaRenta web UI entry point.
 *
 * Sidebar-based layout with sections: Perfil, Renta, 720, D-6.
 * All processing happens in the browser. No data is uploaded anywhere.
 */

import { detectBroker, getBroker } from "../parsers/index.js";
import { detectXlsxBroker, parseXlsxExport } from "../parsers/xlsx.js";
import type { Statement } from "../types/broker.js";
import { fxMethodOf, type FxMethod, type ReportSettings, type TaxSummary } from "../types/tax.js";
import type { EcbRateMap } from "../types/ecb.js";
import { buildEcbRateMap } from "../engine/ecb-orchestrator.js";
import { computeTaxableBaseBreakdown } from "../engine/taxable-base.js";
import { generateTaxReport, reportOptionsForMethod, type ReportOptions } from "../generators/report.js";
import { csvDownload } from "./csv-download.js";
import { reportSettingsDiffer } from "../generators/report-settings.js";
import { showBrokerColumns } from "../generators/broker-columns.js";
import { serializeFxTrace } from "../generators/fx-trace.js";
import { normalizeDate } from "../engine/dates.js";
import { openDisclaimer } from "./disclaimer.js";
import { openTools } from "./tools.js";
import {
  extractChartData,
  renderDonutChart,
  renderMonthlyGainLossChart,
  renderHorizontalBarChart,
  renderTaxBracketCard,
} from "./charts.js";
import { renderCasillaCards } from "./casilla-detail.js";
import { persistReport, renderYearComparison } from "./year-compare.js";
import { loadAllReports } from "./storage.js";
import {
  DEFAULT_FX_METHOD,
  bindMethodPicker,
  foreignCurrencies,
  methodName,
  renderMethodPicker,
  type LastYearMethod,
} from "./fx-method.js";
import {
  bindMethodCompare,
  renderHowCalculated,
  renderMethodCompare,
  renderResultsSplit,
  renderSettingsChips,
} from "./method-summary.js";
import { initWizard, goToStep, onStepChange, unlockStep, type WizardStep } from "./wizard.js";
import { initSidebar, updateBadge } from "./sidebar.js";
import { initProfile, getProfile, saveProfile, type FiscalProfile } from "./profile.js";
import { initBrokerGuides, getSelectedBrokerIds, BROKER_ID_TO_PARSER } from "./broker-guides.js";
import { resolveDetection, DETECTION_ERROR } from "./detection-cache.js";
import { esc } from "./esc.js";
import {
  getManualRates,
  renderManualRatesPanel,
  bindManualRatesPanel,
  getManualOpeningLots,
  renderManualOpeningLotsPanel,
  bindManualOpeningLotsPanel,
  openingLotsRowsKey,
  readOpeningLotsDraft,
  applyOpeningLotsDraft,
  type OpeningLotsDraft,
} from "./manual-rates.js";
import { initSection720, renderSection720, rerenderSection720 } from "./section-720.js";
import { initSection721, renderSection721, rerenderSection721 } from "./section-721.js";
import { initSectionD6, renderSectionD6, rerenderSectionD6 } from "./section-d6.js";
import { findMissingHoldings, type MissingHoldings, type ParsedExport } from "./missing-holdings.js";
import {
  antichurningRowsKey,
  applyAntichurningDraft,
  bindAntichurningWindowPanel,
  getWindowOverrides,
  readAntichurningDraft,
  renderAntichurningWindowPanel,
  type AntichurningDraft,
} from "./antichurning-window.js";
import { initSectionGuide, rerenderSectionGuide } from "./section-guide.js";
import { t, initLocale, setLocale, getCurrentLocale, getLocaleNames, type Locale } from "../i18n/index.js";
import { validateStatement, renderValidationIssues } from "./validation.js";
import { holdingsYears, pickDefaultYear, renderNewerYearsNotice } from "./year-default.js";
import { renderOperationsAnnex } from "./operations-annex.js";
import { washSaleRowAttr, renderWashSaleDetailRow } from "./wash-sale-row.js";
import { symbolCell } from "./symbol-cell.js";
import { createEmptyStatement, finalizeMergedStatement, mergeStatement, yearEndHoldings } from "../parsers/merge.js";
import { fmtEur, fmtQty, formatDate } from "./format.js";
import { amountCell, costCell, countedResult } from "./disposal-cells.js";
import { finiteDisposalAmounts } from "../generators/casillas.js";
import Decimal from "decimal.js";

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

// ---------------------------------------------------------------------------
// Splash screen
// ---------------------------------------------------------------------------
// Wired before the locale table is awaited below. A top-level await does not
// hold back the page's load event, so a start click can land while the table
// is still loading; the button needs no translation, so it is wired first.

const splash = document.getElementById("splash");
const splashCta = document.getElementById("splash-cta");

function dismissSplash() {
  if (!splash) return;
  splash.classList.add("splash-exit");
  // The exit animation (style.css .splash-exit) lasts 0.45 s. A browser that
  // does not run it (reduced motion, a hidden tab, headless under load) never
  // fires animationend, so a timer finishes the dismissal in either case.
  // A splash reopened from the logo meanwhile has lost .splash-exit: leave it.
  let done = false;
  // The logo and content run their own animations, whose end events bubble up
  // here, so the listeners stay until the splash's own event or the timer.
  const onSplashAnimation = (e: AnimationEvent) => {
    if (e.target === splash) finish();
  };
  const finish = () => {
    if (done) return;
    done = true;
    splash.removeEventListener("animationend", onSplashAnimation);
    splash.removeEventListener("animationcancel", onSplashAnimation);
    if (!splash.classList.contains("splash-exit")) return;
    splash.style.display = "none";
    document.body.classList.remove("splash-visible");
  };
  splash.addEventListener("animationend", onSplashAnimation);
  splash.addEventListener("animationcancel", onSplashAnimation);
  setTimeout(finish, 600);
}

function showSplash() {
  if (!splash) return;
  splash.style.display = "";
  splash.classList.remove("splash-exit");
  document.body.classList.add("splash-visible");
}

if (splash) {
  splashCta?.addEventListener("click", dismissSplash);
  document.body.classList.add("splash-visible");
}

// Logo/brand click → show splash (but not hamburger)
document.querySelector(".top-bar-brand")?.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("#sidebar-toggle")) return;
  e.preventDefault();
  showSplash();
});

// ---------------------------------------------------------------------------
// i18n initialization
// ---------------------------------------------------------------------------

// Wait for the saved or detected locale's table, so the first render is
// already in that language.
await initLocale();

/** Update all static elements with data-i18n attributes */
function updateStaticText() {
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n!;
    el.textContent = t(key as Parameters<typeof t>[0]);
  });
  document.querySelectorAll<HTMLElement>("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder!;
    (el as HTMLInputElement).placeholder = t(key as Parameters<typeof t>[0]);
  });
  document.querySelectorAll<HTMLElement>("[data-i18n-aria]").forEach((el) => {
    const key = el.dataset.i18nAria!;
    el.setAttribute("aria-label", t(key as Parameters<typeof t>[0]));
  });
  document.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => {
    const key = el.dataset.i18nTitle!;
    el.title = t(key as Parameters<typeof t>[0]);
  });
  document.documentElement.lang = getCurrentLocale();
}

// Populate language selector
const langSelect = document.getElementById("lang-select") as HTMLSelectElement;
const localeNames = getLocaleNames();
for (const [code, name] of Object.entries(localeNames)) {
  const opt = document.createElement("option");
  opt.value = code;
  opt.textContent = name;
  if (code === getCurrentLocale()) opt.selected = true;
  langSelect.appendChild(opt);
}

langSelect.addEventListener("change", () => {
  setLocale(langSelect.value as Locale).catch(() => {
    // The locale could not load (offline, missing chunk): keep the selector on
    // the language still in use.
    langSelect.value = getCurrentLocale();
  });
});

/**
 * Re-run the report from the Results step with the same processing overlay the
 * wizard shows, so the old figures are covered until the new ones are drawn.
 */
function rerunWithOverlay(): void {
  const overlay = document.createElement("div");
  overlay.className = "processing-overlay";
  overlay.innerHTML = `<div class="processing-spinner"></div><span class="processing-text">${t("config.processing")}</span>`;
  document.getElementById("wizard-step-3")?.appendChild(overlay);
  void processFiles().finally(() => {
    overlay.remove();
  });
}

document.addEventListener("localechange", () => {
  updateStaticText();
  renderFileList();
  // A Save rerun still waiting shows no «Guardado» after this redraw (#472),
  // nor does a later run after a failed one: a Save whose rerun failed leaves
  // its panel in the set while no report is on screen (#472 review).
  savedPanels.clear();
  if (currentReport) renderResults(currentReport);
  rerenderSection720();
  rerenderSection721();
  rerenderSectionD6();
  rerenderSectionGuide();
  initProfile();
  renderDetectionStatus();
  if (lastReview) renderReview(lastReview.merged, lastReview.brokers, lastReview.perFileBrokers);
  updateNextLabel();
});

updateStaticText();

// ---------------------------------------------------------------------------
// Theme toggle (auto / light / dark)
// ---------------------------------------------------------------------------

type ThemeMode = "auto" | "light" | "dark";

const THEME_ICONS: Record<ThemeMode, string> = { auto: "\u25D1", light: "\u2600", dark: "\u263E" };
const THEME_CYCLE: ThemeMode[] = ["auto", "light", "dark"];

function applyTheme(mode: ThemeMode) {
  const root = document.documentElement;
  if (mode === "auto") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", mode);
  }
  const btn = document.getElementById("theme-toggle");
  if (btn) btn.textContent = THEME_ICONS[mode];
}

const savedTheme = (localStorage.getItem("theme") as ThemeMode | null) ?? "auto";
applyTheme(savedTheme);

document.getElementById("theme-toggle")?.addEventListener("click", () => {
  const current = (localStorage.getItem("theme") as ThemeMode | null) ?? "auto";
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(current) + 1) % THEME_CYCLE.length]!;
  localStorage.setItem("theme", next);
  applyTheme(next);
});

// ---------------------------------------------------------------------------
// Diagnostic mode (developer/advisor only — NEVER part of the normal UI)
// ---------------------------------------------------------------------------

/**
 * Hidden diagnostic gate for the opt-in FX-FIFO movement trace (issue #230).
 * Enabled only when the URL hash contains `debug` (e.g. `#debug`) or
 * `localStorage.declarenta_debug === "1"`. When false, NOTHING changes anywhere
 * — the standard 3-step wizard/results flow is byte-identical for normal users
 * and the trace is never even computed (`fxTrace: isDebugMode()` is false → the
 * FX engine skips trace capture at zero cost). The FX-FIFO trace is a
 * developer/advisor audit artifact that must never reach end users.
 */
const isDebugMode = (): boolean => location.hash.includes("debug") || localStorage.getItem("declarenta_debug") === "1";

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------

const dropZone = document.getElementById("drop-zone")!;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const casillasDiv = document.getElementById("casillas")!;
const opsTable = document.getElementById("operations-table")!;
const divsTable = document.getElementById("dividends-table")!;
const exportJsonBtn = document.getElementById("export-json-btn")!;
const exportCsvBtn = document.getElementById("export-csv-btn")!;
const exportCsvExcelBtn = document.getElementById("export-csv-excel-btn")!;
const exportPdfBtn = document.getElementById("export-pdf-btn") as HTMLButtonElement;
const brokerSelect = document.getElementById("broker-select") as HTMLSelectElement;
const fileListDiv = document.getElementById("file-list")!;
const opsSearch = document.getElementById("ops-search") as HTMLInputElement;
const opsFilter = document.getElementById("ops-filter") as HTMLSelectElement;
const reviewContent = document.getElementById("review-content")!;
const yearCompareDiv = document.getElementById("year-compare")!;
const resultsSummaryDiv = document.getElementById("results-summary")!;

let currentReport: TaxSummary | null = null;
let currentBrokers: string[] = [];
const pendingFiles: File[] = [];

/** Parsed statement data (available after step 2) */
let mergedStatement: Statement | null = null;
let detectedBrokers: string[] = [];
/** Per model, the brokers whose export has no year-end holdings (named in 720/721/D-6). */
let detectedMissingHoldings: MissingHoldings = { m720: [], m721: [], d6: [] };
/**
 * Years the user can pick (sorted descending, latest first): years with trades
 * or cash movements, plus years whose 31 December holdings were uploaded.
 */
let detectedYears: number[] = [];
/** Years with trades or cash movements only (no holdings-only years): a report of such a year is a real snapshot. */
let activityYears: number[] = [];
/** The active year for processing (last closed year in the data by default, changeable via dropdown) */
let activeYear: number | null = null;
/** Profile settings the latest processFiles run computed with. */
let lastRunSettings: ReportSettings | null = null;
/** Foreign fiat currencies in the upload. Empty: the FX method does not apply. */
let uploadCurrencies: string[] = [];
/**
 * What the latest processFiles run computed from, so the comparison box can
 * run the same upload with another method when it is opened.
 */
let lastRunContext: {
  merged: Statement;
  rates: EcbRateMap;
  year: number;
  options: ReportOptions;
} | null = null;

/** The method a run uses: the saved one, or the default when the upload has no foreign currency. */
function effectiveMethod(p: FiscalProfile): FxMethod {
  return uploadCurrencies.length > 0 ? p.fxMethod : DEFAULT_FX_METHOD;
}

function settingsFromProfile(p: FiscalProfile): ReportSettings {
  const method = effectiveMethod(p);
  return {
    monodivisa: method === "monodivisa",
    ...(method === "tradicional-divisa" ? { traditionalFx: true as const } : {}),
    trackAutoConvert: p.trackAutoConvert,
    titulares: p.titulares,
  };
}
/**
 * The year of the results currently rendered on the Results step, or null when
 * none are. Kept apart from `currentReport`, which a failed re-run clears while
 * the previous results stay on screen.
 */
let shownResultsYear: number | null = null;

// ---------------------------------------------------------------------------
// Wizard initialization
// ---------------------------------------------------------------------------

initWizard();
initSidebar();
initProfile();
initBrokerGuides();
initSection720();
initSection721();
initSectionD6();
initSectionGuide();

/** Control wizard "Next" behavior per step */
onStepChange((_from: WizardStep, to: WizardStep) => {
  if (to === 2 && !mergedStatement) {
    // Parse files when entering step 2
    void parseFiles();
  } else if (to === 2 && lastReview) {
    // The results year may have changed since the review was drawn, and with it
    // the previous saved year whose method the picker names. Draw it again.
    renderReview(lastReview.merged, lastReview.brokers, lastReview.perFileBrokers);
  }
  if (to === 3 && !currentReport) {
    // Process when entering step 3
    void processFiles();
  } else if (to === 3 && lastRunSettings && reportSettingsDiffer(lastRunSettings, settingsFromProfile(getProfile()))) {
    // A setting was changed on step 2 and the user went to the results through
    // the step indicator, not «Calcular»: recompute them.
    rerunWithOverlay();
  }
  updateNextLabel();
});

/**
 * The main button reads «Calcular con «método»» on the review step, so the
 * user sees which method the figures will use, and «Siguiente» elsewhere.
 */
function updateNextLabel(): void {
  const btn = document.getElementById("wizard-next");
  if (!btn) return;
  if (getCurrentWizardStep() === 2 && lastReview) {
    btn.textContent = uploadCurrencies.length > 0
      ? t("review.calculate_with", { method: methodName(getProfile().fxMethod) })
      : t("review.calculate");
  } else {
    btn.textContent = t("wizard.next");
  }
}

// Override next button to trigger processing on step 2
const wizardNext = document.getElementById("wizard-next")!;
wizardNext.addEventListener(
  "click",
  (e) => {
    const step = getCurrentWizardStep();
    if (step === 1 && pendingFiles.length === 0) {
      e.stopImmediatePropagation();
      return;
    }
    if (step === 2) {
      e.stopImmediatePropagation();
      const panel = document.getElementById("wizard-step-2")!;
      const overlay = document.createElement("div");
      overlay.className = "processing-overlay";
      overlay.innerHTML = `<div class="processing-spinner"></div><span class="processing-text">${t("config.processing")}</span>`;
      panel.appendChild(overlay);
      wizardNext.setAttribute("disabled", "");
      void processFiles().then(() => {
        overlay.remove();
        wizardNext.removeAttribute("disabled");
        if (currentReport) goToStep(3);
      });
      return;
    }
  },
  true,
); // Capture phase to run before wizard's own handler

function getCurrentWizardStep(): WizardStep {
  for (let i = 1; i <= 3; i++) {
    const panel = document.getElementById(`wizard-step-${i}`);
    if (panel && !panel.hidden) return i as WizardStep;
  }
  return 1;
}

// ---------------------------------------------------------------------------
// Step 1: File upload handlers
// ---------------------------------------------------------------------------

dropZone.addEventListener("click", () => fileInput.click());
dropZone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fileInput.click();
  }
});
dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  if (e.dataTransfer?.files) {
    addFiles(Array.from(e.dataTransfer.files));
  }
});
fileInput.addEventListener("change", () => {
  if (fileInput.files) {
    addFiles(Array.from(fileInput.files));
  }
  // Browsers fire no change event when the same selection is picked again, so
  // clear it: a file removed with × can then be picked again.
  fileInput.value = "";
});

// Reject pathologically large uploads before any parsing to avoid a
// browser-tab DoS (a 1 GB file would otherwise be read fully into memory).
const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB per file

function addFiles(files: File[]) {
  // Size guard: drop oversized files and report them to the user
  const oversized: string[] = [];
  const accepted = files.filter((f) => {
    if (f.size > MAX_FILE_BYTES) {
      oversized.push(f.name);
      return false;
    }
    return true;
  });
  if (oversized.length > 0) {
    const statusEl = document.getElementById("detection-status");
    if (statusEl) {
      const limitMb = String(Math.round(MAX_FILE_BYTES / (1024 * 1024)));
      statusEl.innerHTML = oversized
        .map(
          (name) =>
            `<span class="detection-fail"><span class="detection-icon">&#9888;</span>${esc(t("error.file_too_large", { filename: name, limit: limitMb }))}</span>`,
        )
        .join("");
    }
  }

  // Duplicate guard: skip files already in the list by name + size
  const existing = new Set(pendingFiles.map((f) => `${f.name}:${f.size}`));
  for (const f of accepted) {
    if (!existing.has(`${f.name}:${f.size}`)) {
      pendingFiles.push(f);
    }
  }
  renderFileList();
  resetDownstream();
  (document.getElementById("wizard-next") as HTMLButtonElement).disabled = pendingFiles.length === 0;
  // Refresh detection unless every file was rejected for size — in that case
  // keep the "file too large" message visible instead of clearing it.
  if (pendingFiles.length > 0 || oversized.length === 0) {
    void updateDetectionStatus();
  }
}

/**
 * Forget everything built from the previous upload list: the parsed statement,
 * the report, the year picked from it, the 720/721/D-6 sections (and the data
 * they cache) and the Renta badge. Called whenever a file is added or removed.
 */
function resetDownstream(): void {
  mergedStatement = null;
  lastReview = null;
  currentReport = null;
  uploadCurrencies = [];
  lastRunContext = null;
  activeYear = null;
  shownResultsYear = null;
  savedPanels.clear();
  detectedYears = [];
  activityYears = [];
  // Drop any processFiles run still in flight: it was built from the old list.
  processRunToken++;
  initSection720();
  initSection721();
  initSectionD6();
  updateBadge("renta", "");
  clearWizardError();
}

function renderFileList() {
  fileListDiv.innerHTML = pendingFiles
    .map(
      (f, i) =>
        `<span class="file-tag">${esc(f.name)} <button data-idx="${i}" class="remove-file" aria-label="${esc(t("a11y.remove_file", { name: f.name }))}">&times;</button></span>`,
    )
    .join(" ");

  fileListDiv.querySelectorAll(".remove-file").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = parseInt((e.target as HTMLElement).dataset.idx!);
      const removed = pendingFiles[idx]!;
      detectionCache.delete(fileKey(removed));
      fileBytesCache.delete(removed);
      pendingFiles.splice(idx, 1);
      renderFileList();
      resetDownstream();
      void updateDetectionStatus();
    });
  });
  (document.getElementById("wizard-next") as HTMLButtonElement).disabled = pendingFiles.length === 0;
}

// key: "filename:size" → broker name | null (ran, not found) | DETECTION_ERROR (threw)
const detectionCache = new Map<string, string | null>();
const fileKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;

// Caches the raw bytes Promise per File object to avoid reading the same file twice
// (once during pre-detection, once during parse). WeakMap keys on the File identity
// so entries are eligible for GC as soon as the File is no longer referenced.
const fileBytesCache = new WeakMap<File, Promise<Uint8Array>>();
function getFileBytes(file: File): Promise<Uint8Array> {
  let p = fileBytesCache.get(file);
  if (!p) {
    p = file.arrayBuffer().then((buf) => new Uint8Array(buf));
    // Don't cache a rejected read: a transient failure would otherwise become
    // permanent (every retry returns the same rejected promise). Evict on
    // rejection so a later attempt re-reads. The detached .catch only cleans
    // the cache and swallows nothing for callers — they await `p` and still
    // observe the rejection.
    p.catch(() => {
      if (fileBytesCache.get(file) === p) fileBytesCache.delete(file);
    });
    fileBytesCache.set(file, p);
  }
  return p;
}

async function previewDetectBroker(file: File): Promise<string | null> {
  const key = fileKey(file);
  const cached = detectionCache.get(key);
  if (cached !== undefined) return cached === DETECTION_ERROR ? null : cached;
  try {
    const uint8 = await getFileBytes(file);
    const result =
      (await detectXlsxBroker(uint8)) ?? detectBroker(new TextDecoder("utf-8").decode(uint8))?.name ?? null;
    detectionCache.set(key, result);
    return result;
  } catch {
    detectionCache.set(key, DETECTION_ERROR);
    return null;
  }
}

function renderDetectionStatus(): void {
  const statusEl = document.getElementById("detection-status");
  if (!statusEl) return;
  if (pendingFiles.length === 0) {
    statusEl.innerHTML = "";
    return;
  }
  statusEl.innerHTML = pendingFiles
    .map((f) => {
      const cached = detectionCache.get(fileKey(f));
      if (cached === undefined) return `<span class="detection-loading">${t("upload.detecting")}</span>`;
      return cached && cached !== DETECTION_ERROR
        ? `<span class="detection-ok"><span class="detection-icon">&#10003;</span>${t("upload.detected")} <strong>${esc(cached)}</strong></span>`
        : `<span class="detection-fail"><span class="detection-icon">&#9888;</span>${t("upload.detection_failed")}</span>`;
    })
    .join("");
}

async function updateDetectionStatus(): Promise<void> {
  const statusEl = document.getElementById("detection-status");
  if (!statusEl) return;

  if (pendingFiles.length === 0) {
    statusEl.innerHTML = "";
    return;
  }

  // Snapshot file names before async work to detect stale results
  const snapshot = pendingFiles.map((f) => fileKey(f)).join("|");

  statusEl.innerHTML = `<span class="detection-loading">${t("upload.detecting")}</span>`;

  const results = await Promise.all(
    pendingFiles.map(async (f) => ({ name: f.name, broker: await previewDetectBroker(f) })),
  );

  // Abort if pendingFiles changed while we were awaiting
  if (pendingFiles.map((f) => fileKey(f)).join("|") !== snapshot) return;

  const anyFailed = results.some((r) => r.broker === null);

  if (anyFailed) {
    const details = document.getElementById("broker-selector-details") as HTMLDetailsElement | null;
    if (details) {
      details.open = true;
      details.querySelector<HTMLElement>("summary")?.focus();
    }
  }

  statusEl.innerHTML = results
    .map((r) =>
      r.broker
        ? `<span class="detection-ok"><span class="detection-icon">&#10003;</span>${t("upload.detected")} <strong>${esc(r.broker)}</strong></span>`
        : `<span class="detection-fail"><span class="detection-icon">&#9888;</span>${t("upload.detection_failed")}</span>`,
    )
    .join("");
}

// ---------------------------------------------------------------------------
// Step 2: Parse and review
// ---------------------------------------------------------------------------

async function parseFiles(): Promise<void> {
  if (pendingFiles.length === 0) return;

  const merged = createEmptyStatement();
  const brokerNames: string[] = [];
  const parsedExports: ParsedExport[] = [];

  try {
    for (const file of pendingFiles) {
      const uint8 = await getFileBytes(file);
      const xlsx = await parseXlsxExport(uint8);
      if (xlsx) {
        mergeStatement(merged, xlsx.statement, xlsx.broker);
        brokerNames.push(xlsx.broker);
        parsedExports.push(xlsx);
        continue;
      }

      const content = new TextDecoder("utf-8").decode(uint8);
      if (content.trim() === "") {
        throw new Error(t("error.empty_file", { filename: file.name }));
      }
      const selectedBroker = brokerSelect.value;
      let parser =
        selectedBroker !== "auto"
          ? getBroker(selectedBroker)
          : resolveDetection(detectionCache.get(fileKey(file)), content, detectBroker, getBroker);

      // Fallback: if auto-detection failed, try parsers for brokers the user selected in the card grid
      if (!parser) {
        const selectedIds = getSelectedBrokerIds();
        const alreadyParsed = new Set<string>();
        for (const id of selectedIds) {
          const parserName = BROKER_ID_TO_PARSER[id];
          if (!parserName || alreadyParsed.has(parserName)) continue;
          const candidate = getBroker(parserName);
          if (candidate) {
            try {
              candidate.parse(content);
              parser = candidate;
              break;
            } catch {
              // Parser threw — not this broker
            }
          }
        }
      }

      if (!parser) {
        throw new Error(t("error.no_broker_detected", { filename: file.name }));
      }

      const statement = parser.parse(content);
      mergeStatement(merged, statement, parser.name);
      brokerNames.push(parser.name);
      parsedExports.push({ broker: parser.name, statement });
    }

    mergedStatement = finalizeMergedStatement(merged);
    uploadCurrencies = foreignCurrencies(mergedStatement);
    detectedBrokers = [...new Set(brokerNames)];
    detectedMissingHoldings = findMissingHoldings(parsedExports);

    // Detect years from trades + cash transactions. A corrupt date would make
    // parseInt() return NaN (or an absurd year), which then poisons activeYear
    // and is persisted to localStorage — so only accept plausible years, exactly
    // like the year-selector handler below guards with isNaN.
    const yearSet = new Set<number>();
    const addYear = (raw: string): void => {
      const y = parseInt(raw.slice(0, 4));
      if (Number.isFinite(y) && y >= 1900 && y < 3000) yearSet.add(y);
    };
    for (const tr of merged.trades) addYear(tr.tradeDate);
    for (const ct of merged.cashTransactions) addYear(ct.dateTime);
    activityYears = [...yearSet].sort((a, b) => b - a);
    // A file with only year-end holdings (no trades, no cash rows) still gives
    // its year: 720/721/D-6 read the year from the profile, which only the
    // results year select sets now that the profile form has no year (#434).
    for (const y of holdingsYears(mergedStatement)) yearSet.add(y);
    detectedYears = [...yearSet].sort((a, b) => b - a); // descending
    if (!activeYear) {
      // Open on the last closed year (the one a Renta is filed for), not the
      // newest year in the data and not the year saved in the profile. With no
      // valid year at all it falls back to the current calendar year, so we
      // never persist NaN as the active year.
      activeYear = pickDefaultYear(detectedYears);
      // Sync profile so 720/721/D-6 use the same year
      const profile = getProfile();
      profile.year = activeYear;
      saveProfile(profile);
      // Redraw the form, or its stale year select is saved back on the next edit.
      initProfile();
    }

    renderReview(merged, detectedBrokers, brokerNames);
    unlockStep(3);
  } catch (err) {
    showWizardError(err instanceof Error ? err.message : String(err));
  }
}

/**
 * Show an error on the wizard step the user is looking at. Step 2 (and step 1,
 * which never raises one) uses the Review panel as before. On step 3 the Review
 * panel is hidden, so the error goes in a banner at the top of the Results step.
 */
/** The last review shown on step 2, so a language change can draw it again. */
let lastReview: { merged: Statement; brokers: string[]; perFileBrokers: string[] } | null = null;

function showWizardError(msg: string): void {
  const html = `${t("error.prefix")}${esc(msg)}`;
  if (getCurrentWizardStep() !== 3) {
    lastReview = null;
    reviewContent.innerHTML = `<p class="warning">${html}</p>`;
    return;
  }
  clearWizardError();
  document
    .getElementById("wizard-step-3")!
    .insertAdjacentHTML("afterbegin", `<div class="banner banner-warning wizard-error" role="alert"><span>${html}</span></div>`);
}

function clearWizardError(): void {
  document.querySelectorAll(".wizard-error").forEach((el) => el.remove());
}

/**
 * The method of the latest saved year before `year`, when it was stored. Shown
 * next to the method cards so the user keeps the same method every year.
 */
function lastYearMethod(year: number | null): LastYearMethod | null {
  if (year === null) return null;
  let best: LastYearMethod | null = null;
  for (const r of loadAllReports()) {
    if (r.year < year && r.fxMethod && (!best || r.year > best.year)) best = { year: r.year, method: r.fxMethod };
  }
  return best;
}

function renderReview(merged: Statement, brokers: string[], perFileBrokers: string[]): void {
  lastReview = { merged, brokers, perFileBrokers };
  const tradeCount = merged.trades.length;
  const divCount = merged.cashTransactions.filter(
    (c) => c.type === "Dividends" || c.type === "Payment In Lieu Of Dividends",
  ).length;

  // Every trade currency is listed (crypto quotes too); those with an ECB rate (stablecoins too) ask for a method.
  const tradeCurrencies = new Set<string>();
  for (const tr of merged.trades) tradeCurrencies.add(tr.currency);
  tradeCurrencies.delete("EUR");
  const currencies = uploadCurrencies;

  const dates = merged.trades.map((tr) => normalizeDate(tr.tradeDate)).sort();
  const dateRange = dates.length > 0 ? `${esc(formatDate(dates[0]!))} — ${esc(formatDate(dates[dates.length - 1]!))}` : "—";
  const currencyList = tradeCurrencies.size > 0 ? esc([...tradeCurrencies].join(", ")) : "EUR";

  const profile = getProfile();
  const lastYear = lastYearMethod(activeYear);

  // One summary line keeps the method cards and the button near the top; the
  // cards and the file table open from «Ver detalle».
  const summary = `
    <p class="review-summary">
      <span class="review-summary-broker">${esc(brokers.join(", "))}</span>
      <span>${esc(t("results.operations_count", { count: String(tradeCount) }))}</span>
      <span>${esc(t("results.dividends_count", { count: String(divCount) }))}</span>
      <span>${dateRange}</span>
      <span>${esc(t("review.currencies"))}: <strong>${currencyList}</strong></span>
    </p>
    <details class="review-details">
      <summary>${esc(t("review.show_details"))}</summary>
      <div class="review-grid">
        <div class="review-card">
          <div class="review-label">${t("review.broker")}</div>
          <div class="review-value accent">${esc(brokers.join(", "))}</div>
        </div>
        <div class="review-card">
          <div class="review-label">${t("review.trades_count")}</div>
          <div class="review-value">${tradeCount}</div>
        </div>
        <div class="review-card">
          <div class="review-label">${t("review.dividends_count")}</div>
          <div class="review-value">${divCount}</div>
        </div>
        <div class="review-card">
          <div class="review-label">${t("review.date_range")}</div>
          <div class="review-value review-value-sm">${dateRange}</div>
        </div>
        <div class="review-card">
          <div class="review-label">${t("review.currencies")}</div>
          <div class="review-value review-value-sm">${currencyList}</div>
        </div>
      </div>
      <div class="review-files table-wrapper">
        <table>
          <thead><tr><th>${t("review.file")}</th><th>${t("review.broker")}</th></tr></thead>
          <tbody>${pendingFiles
            .map(
              (f, i) => `
            <tr><td>${esc(f.name)}</td><td>${esc(perFileBrokers[i] ?? "—")}</td></tr>
          `,
            )
            .join("")}</tbody>
        </table>
      </div>
    </details>`;

  const noData = tradeCount === 0 && divCount === 0 ? `<p class="warning">${t("review.no_data")}</p>` : "";
  const validationIssues = validateStatement(merged, activeYear, brokers);
  const issuesHtml = validationIssues.length > 0 ? renderValidationIssues(validationIssues) : "";

  // The method only matters with foreign currency; an all-EUR upload uses the
  // default without asking.
  const picker = currencies.length > 0 ? renderMethodPicker(profile.fxMethod, currencies, lastYear) : "";

  // Common case is 1–4 titulares. A higher count (e.g. saved through the CLI
  // --titulares flag, which accepts any N) stays selectable.
  const titularesChoices = [1, 2, 3, 4];
  if (profile.titulares > 4) titularesChoices.push(profile.titulares);
  const titularesOptions = titularesChoices
    .map((n) => `<option value="${n}"${n === profile.titulares ? " selected" : ""}>${n}</option>`)
    .join("");
  const monodivisa = profile.fxMethod === "monodivisa";
  const autoconvert = currencies.length > 0
    ? `<label class="review-check">
        <input type="checkbox" id="review-track-autoconvert" aria-describedby="review-autoconvert-detail"${profile.trackAutoConvert ? " checked" : ""}${monodivisa ? " disabled" : ""} />
        <span>${esc(t("review.autoconvert_label"))}</span>
      </label>
      <p class="field-detail" id="review-autoconvert-detail">${esc(monodivisa ? t("review.autoconvert_off_mono") : t("review.autoconvert_detail"))}</p>`
    : "";
  const settings = `
    <fieldset class="review-settings">
      <legend class="review-settings-title">${esc(t("review.other_settings"))}</legend>
      <label class="review-setting">
        <span>${esc(t("review.titulares_label"))}</span>
        <select id="review-titulares" aria-describedby="review-titulares-detail">${titularesOptions}</select>
      </label>
      <p class="field-detail" id="review-titulares-detail">${esc(t("review.titulares_detail"))}</p>
      ${autoconvert}
    </fieldset>`;

  reviewContent.innerHTML = summary + noData + issuesHtml + picker + settings;

  bindMethodPicker(reviewContent, lastYear, (m) => {
    const p = getProfile();
    p.fxMethod = m;
    saveProfile(p);
    const box = document.getElementById("review-track-autoconvert") as HTMLInputElement | null;
    const detail = document.getElementById("review-autoconvert-detail");
    if (box) box.disabled = m === "monodivisa";
    if (detail) detail.textContent = m === "monodivisa" ? t("review.autoconvert_off_mono") : t("review.autoconvert_detail");
    updateNextLabel();
  });
  document.getElementById("review-titulares")?.addEventListener("change", (e) => {
    const p = getProfile();
    p.titulares = parseInt((e.target as HTMLSelectElement).value, 10) || 1;
    saveProfile(p);
  });
  document.getElementById("review-track-autoconvert")?.addEventListener("change", (e) => {
    const p = getProfile();
    p.trackAutoConvert = (e.target as HTMLInputElement).checked;
    saveProfile(p);
  });
  updateNextLabel();
}

// ---------------------------------------------------------------------------
// Step 3: Process
// ---------------------------------------------------------------------------

/**
 * Run a section render, surfacing any failure instead of swallowing it. A throw
 * is logged to the console and shown as a small inline notice inside that
 * section's content container, so a blank section is never silent. One section
 * failing must not abort the others or the main flow — hence the local catch.
 * Only the section id and the error message are logged (never amounts/NIF).
 */
function renderSectionSafely(containerId: string, render: () => void): void {
  try {
    render();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[DeclaRenta] render failed for #${containerId}:`, msg);
    const container = document.getElementById(containerId);
    if (container && !container.querySelector(".section-render-error")) {
      const notice = document.createElement("div");
      notice.className = "banner banner-warning section-render-error";
      // No dedicated locale key exists for a section-render failure (edge/error
      // path); reuse the existing error prefix + a concise Spanish notice.
      notice.innerHTML = `<span>${t("error.prefix")}${esc(msg)}</span>`;
      container.prepend(notice);
    }
  }
}

/**
 * Monotonic run token. `processFiles` is triggered from several places (wizard
 * Next, year-select change, manual-rate or opening-lot apply, and a profile
 * change to monodivisa, titulares or auto-conversions) and is async
 * (it awaits the ECB fetch and a paint yield), so two runs can overlap — e.g.
 * the user changes the year and immediately edits a manual rate. Without a guard
 * the slower run would resolve last and clobber `currentReport`/the rendered
 * sections with stale numbers. Each run captures the token at entry; after every
 * await it checks whether a newer run has started and, if so, bails before
 * touching shared state. The latest run always wins.
 */
let processRunToken = 0;

/** The three results panels with a Save button (#472). */
type SavedPanel = "antichurning" | "crypto" | "openingLots";

/**
 * The panels saved since the last results render (#472). A Save reruns the
 * report, and the run redraws every panel, so the redrawn panel of each Save
 * must show «Guardado». A set, not the one panel of the latest run: a Save in
 * another panel before the first run lands drops that run, and the newer run
 * must label both, also when the newer run comes from a Clear in another
 * panel (#472 review). An edit, a refused Save or a Clear in a panel takes it
 * out; a locale change, a year change and a new upload empty the set. The run
 * that renders consumes it.
 *
 * Each panel maps to the year of the results the saved panel showed. The old
 * year's panels stay on screen while a year change waits, and a Save there
 * reruns for the new year: that run labels only the panels saved in its own
 * year, so the other year's panel never says «Guardado» for it (#472 review).
 */
const savedPanels = new Map<SavedPanel, number>();

/**
 * When each drawn results panel was last touched (#472 review): every edit and
 * every button click in the panel (a Save, a refused Save, a Clear) stamps the
 * panel element with the next `panelTouchSeq`, before the panel's own handlers
 * run. A run notes `panelTouchSeq` when it starts. A panel on screen stamped
 * since then holds the user's newer state (typed values, an error), so that run
 * leaves it there instead of redrawing it. The stamp is on the element: a
 * redraw in between (a locale change) draws an unstamped panel from the old
 * report, and the run replaces it, so it never stays stale.
 */
const panelTouched = new WeakMap<Element, number>();
let panelTouchSeq = 0;

/**
 * The drawn results panels that hold something the user did not save (#472
 * review of 6fb63b2): an edit (typing, a select, an added or removed row) or a
 * Save or Clear the panel refused (its error is on screen). The stamp above
 * only covers what happened after a run started; a Save in another panel
 * starts a newer run after the edit, and that run would redraw the panel from
 * storage and drop the typed value. Every run keeps these panels, unless it
 * shows another year. Only the panel's own good Save or Clear takes it out, so
 * the run it starts redraws it. A Save that changes nothing adds nothing.
 */
const panelUnsaved = new WeakSet<Element>();

/**
 * The rows each drawn anti-churning and opening-lots panel shows
 * (`antichurningRowsKey` or `openingLotsRowsKey` of the report it was drawn
 * from). A run keeps an edited panel only while its report lists the same
 * rows; otherwise it draws the panel from the new report and puts back what
 * the user had not saved: the window choices by ISIN, the typed lots by group
 * (#472 review of 99f969f and of e4e439e).
 */
const panelRows = new WeakMap<Element, string>();

async function processFiles(): Promise<void> {
  // Noted before any await: a Save calls this from its click handler.
  const touchSeqAtStart = panelTouchSeq;
  if (!mergedStatement) {
    await parseFiles();
  }
  if (!mergedStatement) return;

  const runToken = ++processRunToken;
  const isStale = () => runToken !== processRunToken;
  // Read the settings when the run starts, so a change made while it awaits the
  // ECB fetch is seen as a change and starts a newer run.
  const profileForReport = getProfile();
  const method = effectiveMethod(profileForReport);
  lastRunSettings = settingsFromProfile(profileForReport);

  try {
    const year = activeYear ?? getProfile().year;
    // 720/721/D-6 take only the holdings of files that end at this year's end.
    const merged = yearEndHoldings(mergedStatement, year);
    const manualOpeningLots = getManualOpeningLots();
    // Build the ECB rate map via the shared orchestrator. `deriveEcbNeeds`
    // (inside buildEcbRateMap) collects trade, cashTransaction, open-position and
    // cash-balance currencies (minus EUR); every year with a trade OR a cash
    // transaction (cash income can fall in a year with no trades); the
    // declaration year; and the year before each of them for the 10-day
    // late-December lookback on early-January transactions.
    //
    // We deliberately do NOT pass `noCache` — past years' ECB rates never
    // change, so the orchestrator's per-(currency, year) memoization makes the
    // repeated processFiles() runs (year-select change, manual-rate entry,
    // profile setting change) reuse already-fetched rates instead of refetching
    // everything each time. The current year is always refetched.
    const allRates: EcbRateMap = await buildEcbRateMap({ statement: merged, year, manualOpeningLots });
    if (isStale()) return; // a newer run started while fetching — let it win

    // Yield a macrotask so the browser can paint the processing overlay/spinner
    // (added by the wizardNext handler) BEFORE the heavy synchronous engine run
    // below. generateTaxReport + renderResults + the 720/721/D-6 renders run
    // synchronously and would otherwise block the event loop, leaving the
    // spinner unpainted and the tab visibly frozen.
    //
    // DECISION: we intentionally do NOT move the engine into a Web Worker.
    // generateTaxReport returns a deeply decimal.js-nested TaxSummary, and
    // Decimal instances do not survive structuredClone across a worker boundary
    // (they'd deserialize to plain objects, breaking every .toNumber()/.minus()
    // downstream). Broker files here are KB–MB (the 50 MB cap is only a DoS
    // guard), and this is a static GitHub Pages SPA where a worker bundle adds
    // build/deploy complexity for no real-world gain at these data sizes. A
    // single yield point gives the needed UI responsiveness at zero risk — do
    // not "upgrade" this into a Worker.
    await new Promise<void>((r) => setTimeout(r, 0));
    if (isStale()) return; // superseded during the paint yield — discard this run

    const options: ReportOptions = {
      ...reportOptionsForMethod(method),
      trackAutoConvert: profileForReport.trackAutoConvert,
      titulares: profileForReport.titulares,
      manualRates: getManualRates(),
      manualOpeningLots,
      windowMonthsByIsin: getWindowOverrides(),
    };
    const report = generateTaxReport(merged, allRates, year, {
      ...options,
      // Opt-in FX-FIFO movement trace, captured in the SAME run only in hidden
      // diagnostic mode. False by default → zero cost, normal path unchanged.
      fxTrace: isDebugMode(),
    });
    currentReport = report;
    currentBrokers = detectedBrokers;
    lastRunContext = { merged, rates: allRates, year, options };

    // Persist for year comparison, with the method when it applies.
    persistReport(report, currentBrokers, uploadCurrencies.length > 0 ? method : undefined, activityYears.includes(year));

    unlockStep(3);
    clearWizardError();
    // Panels touched while this run waited stay as the user left them, unless
    // the run shows another year (they belong to the year on screen).
    const keep = (el: Element) =>
      report.year === shownResultsYear && (panelUnsaved.has(el) || (panelTouched.get(el) ?? 0) > touchSeqAtStart);
    const labelled = new Set([...savedPanels].filter(([, savedYear]) => savedYear === report.year).map(([p]) => p));
    savedPanels.clear();
    renderResults(report, labelled, keep);
    shownResultsYear = report.year;

    // Render 720, 721 and D-6 sections with processed data. Each is wrapped so a
    // failure in one is logged and shown inline in that section, without
    // aborting the others or the main flow.
    const missing = detectedMissingHoldings;
    renderSectionSafely("m720-content", () => renderSection720(merged, allRates, report.yearEndLots, report.capitalGains.disposals, missing.m720));
    renderSectionSafely("m721-content", () => renderSection721(merged, allRates, missing.m721));
    renderSectionSafely("d6-content", () => renderSectionD6(merged, allRates, missing.d6));
    updateBadge("renta", t("badge.complete"), "success");
  } catch (err) {
    if (isStale()) return; // a newer run owns the screen now
    // A failed re-run from the Results step leaves the previous results on
    // screen: put the year back to theirs so the select does not label them
    // with a year that was never computed.
    const shownYear = shownResultsYear;
    currentReport = null;
    if (shownYear !== null && activeYear !== shownYear) {
      activeYear = shownYear;
      const profile = getProfile();
      profile.year = shownYear;
      saveProfile(profile);
      initProfile();
      const yearSelect = document.getElementById("results-year-select") as HTMLSelectElement | null;
      if (yearSelect) yearSelect.value = String(shownYear);
    }
    showWizardError(err instanceof Error ? err.message : String(err));
  }
}

// ---------------------------------------------------------------------------
// Export & generate buttons
// ---------------------------------------------------------------------------

exportJsonBtn.addEventListener("click", () => {
  if (!currentReport) return;
  const blob = new Blob([JSON.stringify(currentReport, null, 2)], { type: "application/json" });
  downloadBlob(blob, `declarenta_${currentReport.year}.json`);
});

exportCsvBtn.addEventListener("click", () => {
  if (!currentReport) return;
  const { blob, filename } = csvDownload(currentReport, "standard");
  downloadBlob(blob, filename);
});

exportCsvExcelBtn.addEventListener("click", () => {
  if (!currentReport) return;
  const { blob, filename } = csvDownload(currentReport, "excel-es");
  downloadBlob(blob, filename);
});

exportPdfBtn.addEventListener("click", () => {
  if (!currentReport) return;
  exportPdfBtn.disabled = true;
  const report = currentReport;
  void import("../generators/pdf-web.js")
    .then(({ generatePdfWebReport }) => generatePdfWebReport(report, t, getCurrentLocale()))
    .then((blob) => {
      downloadBlob(blob, `declarenta_${report.year}.pdf`);
    })
    .catch((err: unknown) => {
      showWizardError(err instanceof Error ? err.message : String(err));
    })
    .finally(() => {
      exportPdfBtn.disabled = false;
    });
});

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Diagnostic-only: FX-FIFO movement-trace download (issue #230)
// ---------------------------------------------------------------------------
//
// Rendered ONLY in hidden diagnostic mode (`#debug` / localStorage flag), so
// normal users never see it. Created dynamically here — NOT in index.html — so
// the static markup stays identical for everyone and no i18n keys are needed.
// The label is intentionally hardcoded Spanish: this is a developer/advisor
// audit tool gated out of the standard UI, never localized end-user copy.
if (isDebugMode()) {
  const traceBtn = document.createElement("button");
  traceBtn.id = "export-fxtrace-btn";
  traceBtn.textContent = "Descargar traza de cálculo FX (diagnóstico)";
  exportPdfBtn.parentElement?.appendChild(traceBtn);
  traceBtn.addEventListener("click", () => {
    if (!currentReport) return;
    // No FX events to trace (monodivisa, no FCY movements, or empty data) →
    // don't download an empty file; surface a clear diagnostic notice instead.
    if (!currentReport.fxTrace || currentReport.fxTrace.length === 0) {
      console.warn("[DeclaRenta] (sin movimientos FX que trazar)");
      alert("(sin movimientos FX que trazar)");
      return;
    }
    const traceStr = serializeFxTrace(currentReport.fxTrace, "csv");
    downloadBlob(
      new Blob([traceStr], { type: "text/csv;charset=utf-8" }),
      `declarenta_fxtrace_${currentReport.year}.csv`,
    );
  });
}

// ---------------------------------------------------------------------------
// Sort state
// ---------------------------------------------------------------------------

type SortDir = "asc" | "desc" | null;
interface SortState {
  col: string;
  dir: SortDir;
}

let opsSort: SortState = { col: "", dir: null };
let divSort: SortState = { col: "", dir: null };

function nextDir(current: SortDir): SortDir {
  if (current === null) return "asc";
  if (current === "asc") return "desc";
  return null;
}

/** Re-rendering replaces the header, so put keyboard focus back on its button. */
function refocusSortButton(table: HTMLElement, col: string): void {
  table.querySelector<HTMLButtonElement>(`th[data-col="${col}"] .sort-btn`)?.focus();
}

// Event delegation: attach once on stable parent, works across re-renders
opsTable.addEventListener("click", (e) => {
  const th = (e.target as HTMLElement).closest<HTMLElement>("th.sortable");
  if (!th) return;
  const col = th.dataset.col!;
  const dir = opsSort.col === col ? nextDir(opsSort.dir) : "asc";
  opsSort = { col: dir ? col : "", dir };
  const hadFocus = th.contains(document.activeElement);
  renderOperationsTable();
  if (hadFocus) refocusSortButton(opsTable, col);
});

divsTable.addEventListener("click", (e) => {
  const th = (e.target as HTMLElement).closest<HTMLElement>("th.sortable");
  if (!th) return;
  const col = th.dataset.col!;
  const dir = divSort.col === col ? nextDir(divSort.dir) : "asc";
  divSort = { col: dir ? col : "", dir };
  const hadFocus = th.contains(document.activeElement);
  if (currentReport) renderDividendsTable(currentReport);
  if (hadFocus) refocusSortButton(divsTable, col);
});

// ---------------------------------------------------------------------------
// Search and filter
// ---------------------------------------------------------------------------

// Each render rebuilds the whole table, so wait for a pause in typing instead
// of rendering on every keystroke.
const OPS_SEARCH_DEBOUNCE_MS = 150;
let opsSearchTimer: ReturnType<typeof setTimeout> | undefined;
opsSearch.addEventListener("input", () => {
  clearTimeout(opsSearchTimer);
  opsSearchTimer = setTimeout(renderOperationsTable, OPS_SEARCH_DEBOUNCE_MS);
});
opsFilter.addEventListener("change", () => renderOperationsTable());

// ---------------------------------------------------------------------------
// Render results (Step 3)
// ---------------------------------------------------------------------------

function renderResults(report: TaxSummary, labelled: ReadonlySet<SavedPanel> = new Set(), keep: (panel: Element) => boolean = () => false) {
  // The method chip, the «Cómo se ha calculado» text and the comparison apply
  // only to an upload with foreign currency.
  const method: FxMethod | null = uploadCurrencies.length > 0
    ? (report.settings ? fxMethodOf(report.settings) : DEFAULT_FX_METHOD)
    : null;

  // Year header bar with selector + mismatch warning
  const yearHeader = document.getElementById("results-year-header");
  if (yearHeader) {
    const year = report.year;
    const hasData =
      report.capitalGains.disposals.length > 0 ||
      report.fxGains.disposals.length > 0 ||
      report.dividends.entries.length > 0;

    const yearOptions = (detectedYears.length > 0 ? detectedYears : [year])
      .slice()
      .sort((a, b) => a - b)
      .map((y) => `<option value="${y}"${y === year ? " selected" : ""}>${y}</option>`)
      .join("");

    let hdrHtml = `<div class="section-header-bar">
      <span class="section-year">${t("section.year_label")}
        <select id="results-year-select" class="year-select" aria-label="${esc(t("section.year_label"))}">${yearOptions}</select>
      </span>
      ${renderSettingsChips(report, method)}
    </div>`;

    hdrHtml += renderNewerYearsNotice(detectedYears, year);

    if (!hasData && detectedYears.length > 0 && !detectedYears.includes(year)) {
      hdrHtml += `<div class="banner banner-warning">
        <span>${t("results.year_mismatch", { year: String(year), available: detectedYears.join(", ") })}</span>
      </div>`;
    }
    hdrHtml += renderHowCalculated(report, method);
    yearHeader.innerHTML = hdrHtml;

    // «Cambiar» goes back to the review step, with focus on the chosen card.
    document.getElementById("results-method-change")?.addEventListener("click", () => {
      goToStep(2);
      document.querySelector<HTMLInputElement>("#method-picker input:checked")?.focus();
    });

    // Bind year selector — change active year and re-process
    document.getElementById("results-year-select")?.addEventListener("change", (e) => {
      const newYear = parseInt((e.target as HTMLSelectElement).value);
      if (!isNaN(newYear)) {
        activeYear = newYear;
        // The panels of another year show no «Guardado» from a Save made before (#472).
        savedPanels.clear();
        // Sync profile so 720/721/D-6 use the same year
        const profile = getProfile();
        profile.year = newYear;
        saveProfile(profile);
        initProfile();
        void processFiles();
      }
    });
  }

  // Manual crypto valuation panel — surfaced when some crypto↔crypto swaps
  // could not be valued automatically (no ECB rate / no cross-leg), and as a
  // collapsed list of saved prices once every swap is valued. Re-rendered
  // here each time results render, so it stays in sync on locale change too.
  const resultsSectionEl = document.getElementById("wizard-step-3")!;
  // The panels in screen order, just above the casillas. The opening-lots and
  // anti-churning panels also carry .crypto-rates-panel (shared styling), so
  // the crypto selector excludes them.
  const panelOrder: SavedPanel[] = ["openingLots", "crypto", "antichurning"];
  const panelSelector: Record<SavedPanel, string> = {
    openingLots: ".manual-opening-lots-panel",
    crypto: ".crypto-rates-panel:not(.manual-opening-lots-panel):not(.antichurning-window-panel)",
    antichurning: ".antichurning-window-panel",
  };
  const kept = new Map<SavedPanel, HTMLElement>();
  for (const p of panelOrder) {
    const el = resultsSectionEl.querySelector<HTMLElement>(panelSelector[p]);
    if (el && keep(el)) kept.set(p, el);
  }
  // A kept anti-churning panel whose rows the report changed (an opening lot
  // or a crypto price saved in another panel turned a sale into a loss or a
  // gain) would hide a new row from the user. Draw it again from the report
  // instead, with what the user had not saved: the choices by ISIN, the error,
  // and the marks that keep it through the next run (#472 review of 99f969f).
  const windowRows = antichurningRowsKey(report.capitalGains.antichurningSecurities);
  const staleWindow = kept.get("antichurning");
  let windowDraft: { from: Element; draft: AntichurningDraft } | null = null;
  if (staleWindow && panelRows.get(staleWindow) !== windowRows) {
    windowDraft = { from: staleWindow, draft: readAntichurningDraft(staleWindow) };
    kept.delete("antichurning");
  }
  // The same for a kept opening-lots panel: a crypto price saved or cleared in
  // another panel puts a swap into the calculations or leaves it out, which
  // drops a sale's missing lot or adds one. A kept panel would hide the new
  // row, or offer a row whose lot would enter FIFO for a sale that has its
  // purchase already (#472 review of e4e439e).
  const lotsRows = openingLotsRowsKey(report.messages);
  const staleLots = kept.get("openingLots");
  let lotsDraft: { from: Element; draft: OpeningLotsDraft } | null = null;
  if (staleLots && panelRows.get(staleLots) !== lotsRows) {
    lotsDraft = { from: staleLots, draft: readOpeningLotsDraft(staleLots) };
    kept.delete("openingLots");
  }
  const keptEls = new Set<Element>(kept.values());
  resultsSectionEl.querySelectorAll(".crypto-rates-panel, .manual-opening-lots-panel, .antichurning-window-panel").forEach((el) => {
    if (!keptEls.has(el)) el.remove();
  });

  // A Save reruns the report and redraws its panel: the new panel shows
  // «Guardado» (#472), when the run shows the year this panel shows. A Clear
  // reruns without it. Either one stored what the
  // panel shows, so the panel holds nothing unsaved any more.
  const rerunAfter = (panel: SavedPanel, el: HTMLElement) => (action: "save" | "clear" | "refresh") => {
    panelUnsaved.delete(el);
    if (action === "save") savedPanels.set(panel, report.year);
    void processFiles();
  };

  // Draw a panel, unless it is kept: then the user's panel stays where it is,
  // and a new one goes before the next kept panel so the order holds. Every
  // edit or button click in a drawn panel stamps it, in the capture phase so it
  // counts before a Save handler starts a run. The same touch hides «Guardado»:
  // after an edit the panel shows values nobody saved, and a good Save shows the
  // label again from its own handler, which runs after this one.
  // A panel drawn again with a draft keeps the marks that keep it through the next run.
  const carryUnsaved = (from: Element, to: Element) => {
    if (panelUnsaved.has(from)) panelUnsaved.add(to);
    const stamp = panelTouched.get(from);
    if (stamp !== undefined) panelTouched.set(to, stamp);
  };

  const placePanel = (p: SavedPanel, html: string, bind: (el: HTMLElement) => void) => {
    if (kept.has(p) || !html) return;
    const anchor = panelOrder.slice(panelOrder.indexOf(p) + 1).map((q) => kept.get(q)).find((el) => el !== undefined) ?? casillasDiv;
    anchor.insertAdjacentHTML("beforebegin", html);
    const panel = resultsSectionEl.querySelector<HTMLElement>(panelSelector[p]);
    if (!panel) return;
    const touch = (e: Event) => {
      if (e.type === "click" && !(e.target instanceof Element && e.target.closest("button"))) return;
      panelTouched.set(panel, ++panelTouchSeq);
      savedPanels.delete(p);
      panel.querySelectorAll<HTMLElement>(".crypto-rates-saved-msg").forEach((label) => {
        label.hidden = true;
      });
    };
    for (const type of ["input", "change", "click"]) panel.addEventListener(type, touch, true);
    // What the panel holds that nobody saved. An edit, or a button outside the
    // Save/Clear bar (add or remove a row), counts at once; a Save or Clear
    // counts after its handler ran, when it left an error on screen.
    const actionBar = ".crypto-rates-actions, .manual-opening-lots-actions";
    for (const type of ["input", "change"]) panel.addEventListener(type, () => panelUnsaved.add(panel), true);
    panel.addEventListener("click", (e) => {
      const button = e.target instanceof Element ? e.target.closest("button") : null;
      if (!button) return;
      if (!button.closest(actionBar) || panel.querySelector("[role='alert']:not([hidden])")) panelUnsaved.add(panel);
    });
    bind(panel);
  };

  placePanel("openingLots", renderManualOpeningLotsPanel(report.messages, { saved: labelled.has("openingLots") }), (panel) => {
    bindManualOpeningLotsPanel(panel, rerunAfter("openingLots", panel));
    panelRows.set(panel, lotsRows);
    if (!lotsDraft) return;
    applyOpeningLotsDraft(panel, lotsDraft.draft);
    carryUnsaved(lotsDraft.from, panel);
  });

  // Re-run the full pipeline so the newly-entered manual rates take
  // effect — no re-upload needed (statement is cached in mergedStatement).
  placePanel("crypto", renderManualRatesPanel(report.unresolvedCryptoValuations ?? [], { saved: labelled.has("crypto") }), (panel) => {
    bindManualRatesPanel(panel, rerunAfter("crypto", panel));
  });

  // The anti-churning window per security (#452): 2 months or 1 year, set by
  // hand when IBKR's listing exchange is wrong or missing. Saving reruns the
  // whole pipeline, so the method comparison below picks it up too.
  placePanel("antichurning", renderAntichurningWindowPanel(report.capitalGains.antichurningSecurities, { saved: labelled.has("antichurning") }), (panel) => {
    bindAntichurningWindowPanel(panel, rerunAfter("antichurning", panel));
    panelRows.set(panel, windowRows);
    if (!windowDraft) return;
    applyAntichurningDraft(panel, windowDraft.draft);
    carryUnsaved(windowDraft.from, panel);
  });

  // «Acciones / Divisa / Total», then the closed comparison with the other methods.
  resultsSummaryDiv.innerHTML = renderResultsSplit(report, method) + (method ? renderMethodCompare() : "");
  const ctx = lastRunContext;
  if (method && ctx) {
    bindMethodCompare(resultsSummaryDiv, { method, report }, (m) =>
      generateTaxReport(ctx.merged, ctx.rates, ctx.year, { ...ctx.options, ...reportOptionsForMethod(m) }),
    );
  }

  // Expandable casilla cards (replaces old table)
  renderCasillaCards(casillasDiv, report);

  // Charts
  const chartData = extractChartData(report);
  // Taxable-base breakdown + clamped total for the estimate chart. The math
  // (netGainLoss includes wash-sale-blocked losses, so they're added back —
  // they're deferred, not deductible now — and a loss in one savings bucket
  // offsets at most 25% of the other, Art. 49 LIRPF) lives in the shared
  // decimal.js helper so the money math never round-trips
  // through a lossy Number mid-calculation.
  const { breakdown: taxBaseBreakdown, taxableBase } = computeTaxableBaseBreakdown(report);
  const dtDeduction = report.doubleTaxation.deduction.toNumber();
  const chartsHtml = [
    renderDonutChart(t("chart.asset_distribution"), chartData.assetDistribution),
    renderMonthlyGainLossChart(t("chart.monthly_gl"), chartData.monthlyGainLoss),
    renderDonutChart(t("chart.currency_composition"), chartData.currencyComposition),
    renderHorizontalBarChart(t("chart.withholdings_country"), chartData.withholdingsByCountry),
    renderTaxBracketCard(t("chart.tax_estimate"), report.year, taxableBase, dtDeduction, taxBaseBreakdown),
  ]
    .filter(Boolean)
    .join("");

  const resultsSection = document.getElementById("wizard-step-3")!;
  resultsSection.querySelectorAll(".charts-grid").forEach((el) => el.remove());
  if (chartsHtml) {
    casillasDiv.insertAdjacentHTML("afterend", `<div class="charts-grid">${chartsHtml}</div>`);
  }

  // Operations annex (Anexo C1)
  resultsSection.querySelectorAll(".annex-container").forEach((el) => el.remove());
  const annexHtml = renderOperationsAnnex(report);
  if (annexHtml) {
    const chartsGrid = resultsSection.querySelector(".charts-grid");
    if (chartsGrid) {
      chartsGrid.insertAdjacentHTML("afterend", annexHtml);
    } else {
      casillasDiv.insertAdjacentHTML("afterend", annexHtml);
    }
  }

  renderOperationsTable();
  renderDividendsTable(report);

  // Year comparison
  renderYearComparison(yearCompareDiv);
}

function sortIndicator(col: string, state: SortState): string {
  return state.col === col ? ` ${state.dir}` : "";
}

/** A sortable header: a button for keyboard users, aria-sort on the sorted column. */
function sortableTh(label: string, col: string, state: SortState): string {
  const ariaSort = state.col === col && state.dir
    ? ` aria-sort="${state.dir === "asc" ? "ascending" : "descending"}"`
    : "";
  return `<th class="sortable${sortIndicator(col, state)}" data-col="${col}"${ariaSort}><button type="button" class="sort-btn">${label}</button></th>`;
}

/** The result cell of a sale: what the boxes add for it, «—» when they add nothing (#470). */
function resultCell(result: Decimal | null): string {
  return `<td class="${result !== null && result.greaterThanOrEqualTo(0) ? "gain" : "loss"}">${result === null ? "—" : fmtEur(result)}</td>`;
}

function renderOperationsTable() {
  if (!currentReport) return;
  const search = opsSearch.value.toLowerCase();
  const filter = opsFilter.value;

  // Purchase and sale broker columns, decided from every sale (not only the
  // ones the search and filter leave), so the columns do not come and go while
  // typing. With them the search also matches broker names.
  const brokers = showBrokerColumns(currentReport.capitalGains.disposals);
  // The search box says what it matches; the data-i18n keys keep it right on a
  // language switch.
  const placeholderKey = brokers ? "results.search_placeholder_brokers" : "results.search_placeholder";
  const ariaKey = brokers ? "a11y.ops_search_brokers" : "a11y.ops_search";
  opsSearch.dataset.i18nPlaceholder = placeholderKey;
  opsSearch.dataset.i18nAria = ariaKey;
  opsSearch.placeholder = t(placeholderKey);
  opsSearch.setAttribute("aria-label", t(ariaKey));
  let disposals = [...currentReport.capitalGains.disposals];

  if (search) {
    const matches = (s: string | undefined) => s !== undefined && s.toLowerCase().includes(search);
    disposals = disposals.filter(
      (d) =>
        matches(d.isin) ||
        matches(d.symbol) ||
        (brokers && (matches(d.acquireBrokerSource) || matches(d.brokerSource))),
    );
  }
  // Gain or loss as the boxes split it (`finiteDisposalAmounts`): a NaN
  // result failed both tests, so its sale showed under neither (#469, #470).
  if (filter === "gain") {
    disposals = disposals.filter((d) => finiteDisposalAmounts(d).gainLoss.greaterThanOrEqualTo(0));
  } else if (filter === "loss") {
    disposals = disposals.filter((d) => finiteDisposalAmounts(d).gainLoss.lessThan(0));
  }

  // Apply sort
  if (opsSort.dir && opsSort.col) {
    const dir = opsSort.dir === "asc" ? 1 : -1;
    const col = opsSort.col;
    disposals.sort((a, b) => {
      let cmp = 0;
      if (col === "isin") cmp = a.isin.localeCompare(b.isin);
      else if (col === "symbol") cmp = a.symbol.localeCompare(b.symbol);
      else if (col === "buyDate") cmp = normalizeDate(a.acquireDate).localeCompare(normalizeDate(b.acquireDate));
      else if (col === "sellDate") cmp = normalizeDate(a.sellDate).localeCompare(normalizeDate(b.sellDate));
      else if (col === "buyBroker") cmp = (a.acquireBrokerSource ?? "").localeCompare(b.acquireBrokerSource ?? "");
      else if (col === "sellBroker") cmp = (a.brokerSource ?? "").localeCompare(b.brokerSource ?? "");
      else if (col === "qty") cmp = a.quantity.minus(b.quantity).toNumber();
      // The amounts the boxes count: a NaN difference made the comparison
      // say «equal» to every row and scrambled the order (#469, #470).
      else if (col === "cost") cmp = finiteDisposalAmounts(a).cost.comparedTo(finiteDisposalAmounts(b).cost);
      else if (col === "proceeds") cmp = finiteDisposalAmounts(a).proceeds.comparedTo(finiteDisposalAmounts(b).proceeds);
      else if (col === "gl") cmp = finiteDisposalAmounts(a).gainLoss.comparedTo(finiteDisposalAmounts(b).gainLoss);
      else if (col === "days") cmp = a.holdingPeriodDays - b.holdingPeriodDays;
      return cmp * dir;
    });
  }

  const th = (label: string, col: string) => sortableTh(label, col, opsSort);

  opsTable.innerHTML = `
    <table${brokers ? ' class="ops-table--brokers"' : ""}>
      <thead>
        <tr>
          ${th(t("table.isin"), "isin")}
          ${th(t("table.symbol"), "symbol")}
          ${th(t("table.buy_date"), "buyDate")}
          ${th(t("table.sell_date"), "sellDate")}
          ${brokers ? th(t("table.buy_broker"), "buyBroker") + th(t("table.sell_broker"), "sellBroker") : ""}
          ${th(t("table.units"), "qty")}
          ${th(t("table.cost_eur"), "cost")}
          ${th(t("table.proceeds_eur"), "proceeds")}
          ${th(t("table.gain_loss_eur"), "gl")}
          ${th(t("table.days"), "days")}
        </tr>
      </thead>
      <tbody>
        ${disposals
          .map(
            (d) => `
          <tr${washSaleRowAttr(d)}>
            <td class="mono">${esc(d.isin)}</td>
            <td>${symbolCell(d.symbol)}</td>
            <td>${esc(formatDate(d.acquireDate))}</td>
            <td>${esc(formatDate(d.sellDate))}</td>${brokers ? `
            <td class="cell-broker">${esc(d.acquireBrokerSource ?? "—")}</td>
            <td class="cell-broker">${esc(d.brokerSource ?? "—")}</td>` : ""}
            <td>${fmtQty(d.quantity)}</td>
            <td>${costCell(d)}</td>
            <td>${amountCell(d.proceedsEur)}</td>
            ${resultCell(countedResult(d))}
            <td>${d.holdingPeriodDays}</td>
          </tr>${renderWashSaleDetailRow(d, brokers ? 11 : 9)}
        `,
          )
          .join("")}
      </tbody>
    </table>
    <p class="table-count">${t("results.operations_count", { count: String(disposals.length) })}</p>
  `;
}

function renderDividendsTable(report: TaxSummary) {
  if (report.dividends.entries.length === 0) {
    divsTable.innerHTML = `<p class='muted'>${t("results.no_dividends")}</p>`;
    return;
  }

  const entries = [...report.dividends.entries];

  if (divSort.dir && divSort.col) {
    const dir = divSort.dir === "asc" ? 1 : -1;
    const col = divSort.col;
    entries.sort((a, b) => {
      let cmp = 0;
      if (col === "isin") cmp = a.isin.localeCompare(b.isin);
      else if (col === "symbol") cmp = a.symbol.localeCompare(b.symbol);
      else if (col === "date") cmp = normalizeDate(a.payDate).localeCompare(normalizeDate(b.payDate));
      else if (col === "gross") cmp = a.grossAmountEur.minus(b.grossAmountEur).toNumber();
      else if (col === "wht") cmp = a.withholdingTaxEur.minus(b.withholdingTaxEur).toNumber();
      else if (col === "country") cmp = a.withholdingCountry.localeCompare(b.withholdingCountry);
      return cmp * dir;
    });
  }

  const th = (label: string, col: string) => sortableTh(label, col, divSort);

  divsTable.innerHTML = `
    <table>
      <thead>
        <tr>
          ${th(t("table.isin"), "isin")}
          ${th(t("table.symbol"), "symbol")}
          ${th(t("table.date"), "date")}
          ${th(t("table.gross_eur"), "gross")}
          ${th(t("table.withholding_eur"), "wht")}
          ${th(t("table.country"), "country")}
        </tr>
      </thead>
      <tbody>
        ${entries
          .map(
            (d) => `
          <tr>
            <td class="mono">${esc(d.isin)}</td>
            <td>${esc(d.symbol)}</td>
            <td>${esc(formatDate(d.payDate))}</td>
            <td>${fmtEur(d.grossAmountEur)}</td>
            <td>${fmtEur(d.withholdingTaxEur)}</td>
            <td>${esc(d.withholdingCountry)}</td>
          </tr>
        `,
          )
          .join("")}
      </tbody>
    </table>
    <p class="table-count">${t("results.dividends_count", { count: String(entries.length) })}</p>
  `;
}

// ---------------------------------------------------------------------------
// Disclaimer modal
// ---------------------------------------------------------------------------

document.getElementById("open-disclaimer")?.addEventListener("click", () => {
  openDisclaimer();
});

document.getElementById("open-tools")?.addEventListener("click", () => {
  openTools();
});

// ---------------------------------------------------------------------------
// Version display
// ---------------------------------------------------------------------------

const versionEl = document.getElementById("footer-version");
if (versionEl) {
  const v = __APP_VERSION__;
  const h = __COMMIT_HASH__;
  versionEl.textContent = v && h ? `v${v} (${h})` : v ? `v${v}` : "";
}

// ---------------------------------------------------------------------------
// Service Worker registration
// ---------------------------------------------------------------------------

if ("serviceWorker" in navigator) {
  // The build's commit hash in the script URL makes every deploy install a new
  // worker, whose activate step clears the previous deploy's cached files.
  // sw.js itself never changes, so without it the first worker stays forever.
  navigator.serviceWorker.register(`./sw.js?v=${encodeURIComponent(__COMMIT_HASH__)}`).catch(() => {
    // SW registration is optional — fail silently
  });
}
