/** App preferences (stored on this Mac, not in project files). */
import type { AxisFormat, BracketStyle, DatasetStyle, GraphFormat, PaletteId } from "../types";
import { PALETTES } from "./palettes";

/** Graph preferences: only the options the user has set; anything missing keeps Finch's automatic default. */
export interface GraphPrefs {
  format: Partial<GraphFormat>;
  /** Applied to both the X and Y axis. */
  axis: Partial<AxisFormat>;
  bracket: Partial<BracketStyle>;
  /** Default look of every data set. */
  dataset: Partial<DatasetStyle>;
}
export type GraphPrefSection = keyof GraphPrefs;
const emptyGraphPrefs = (): GraphPrefs => ({ format: {}, axis: {}, bracket: {}, dataset: {} });

export interface Settings {
  theme: "light" | "dark" | "system";
  uiScale: number;
  graphFont: string;
  graphFontSize: number;
  palette: PaletteId;
  pLabelStyle: GraphFormat["pLabelStyle"];
  /** "auto" = SD for bars, SEM for scatter dot plots. */
  errorBar: GraphFormat["errorBar"] | "auto";
  autosave: boolean;
  showWelcome: boolean;
  graph: GraphPrefs;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "light",
  uiScale: 1,
  graphFont: "Arial",
  graphFontSize: 12,
  palette: "classic",
  pLabelStyle: "stars",
  errorBar: "auto",
  autosave: true,
  showWelcome: true,
  graph: emptyGraphPrefs(),
};

const KEY = "finch.settings";
let cache: Settings | null = null;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ERROR_BARS = ["auto", "none", "sd", "sem", "ci", "range", "iqr", "quartiles"];

/** One section of graph preferences: only plain values (finite numbers, booleans, strings) are kept. */
function cleanPrefSection(v: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isObj(v)) return out;
  for (const [k, x] of Object.entries(v)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if ((typeof x === "number" && Number.isFinite(x)) || typeof x === "boolean" || typeof x === "string") out[k] = x;
  }
  return out;
}

/**
 * Validate stored settings field by field against the defaults: a missing value or one of the wrong type
 * falls back to the default, so nothing stored on disk can break the app or new graphs.
 */
export function sanitizeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const r = isObj(raw) ? raw : {};
  const pick = <K extends keyof Settings>(k: K, ok: (v: unknown) => boolean): Settings[K] => (ok(r[k]) ? (r[k] as Settings[K]) : d[k]);
  const str = (v: unknown) => typeof v === "string" && v.trim().length > 0 && v.length < 200;
  const bool = (v: unknown) => typeof v === "boolean";
  const g = isObj(r.graph) ? r.graph : {};
  return {
    theme: pick("theme", (v) => v === "light" || v === "dark" || v === "system"),
    uiScale: pick("uiScale", (v) => typeof v === "number" && Number.isFinite(v) && v >= 0.5 && v <= 3),
    graphFont: pick("graphFont", str),
    graphFontSize: pick("graphFontSize", (v) => typeof v === "number" && Number.isFinite(v) && v >= 4 && v <= 96),
    palette: pick("palette", (v) => typeof v === "string" && v in PALETTES),
    pLabelStyle: pick("pLabelStyle", (v) => v === "stars" || v === "exact" || v === "exact4"),
    errorBar: pick("errorBar", (v) => typeof v === "string" && ERROR_BARS.includes(v)),
    autosave: pick("autosave", bool),
    showWelcome: pick("showWelcome", bool),
    graph: {
      format: cleanPrefSection(g.format) as GraphPrefs["format"],
      axis: cleanPrefSection(g.axis) as GraphPrefs["axis"],
      bracket: cleanPrefSection(g.bracket) as GraphPrefs["bracket"],
      dataset: cleanPrefSection(g.dataset) as GraphPrefs["dataset"],
    },
  };
}

export function getSettings(): Settings {
  if (cache) return cache;
  let raw: unknown = {};
  try {
    raw = typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(KEY) ?? "{}") : {};
  } catch {
    raw = {};
  }
  cache = sanitizeSettings(raw);
  return cache;
}

export function setSettings(patch: Partial<Settings>) {
  cache = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* ignore */
  }
  applySettings();
  window.dispatchEvent(new CustomEvent("sp-settings"));
}

/** Set (or, with undefined, clear) one graph preference. */
export function setGraphPref(section: GraphPrefSection, key: string, value: unknown) {
  const g = getSettings().graph;
  const next = { ...g[section] } as Record<string, unknown>;
  if (value === undefined) delete next[key];
  else next[key] = value;
  setSettings({ graph: { ...g, [section]: next } });
}

export function resetGraphPrefs() {
  setSettings({ graph: emptyGraphPrefs(), graphFont: DEFAULT_SETTINGS.graphFont, graphFontSize: DEFAULT_SETTINGS.graphFontSize, palette: DEFAULT_SETTINGS.palette, pLabelStyle: DEFAULT_SETTINGS.pLabelStyle, errorBar: DEFAULT_SETTINGS.errorBar });
}

export function resetSettings() {
  cache = { ...DEFAULT_SETTINGS, graph: emptyGraphPrefs() };
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  applySettings();
  window.dispatchEvent(new CustomEvent("sp-settings"));
}

let mql: MediaQueryList | null = null;
/** Apply theme and interface size to the document (and the native window chrome). */
export function applySettings() {
  if (typeof document === "undefined") return;
  const s = getSettings();
  mql ??= window.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
  const dark = s.theme === "dark" || (s.theme === "system" && !!mql?.matches);
  document.documentElement.classList.toggle("dark", dark);
  const root = document.getElementById("root");
  if (root) (root.style as CSSStyleDeclaration & { zoom: string }).zoom = String(s.uiScale);
  import("@tauri-apps/api/core")
    .then(async ({ isTauri }) => {
      if (!isTauri()) return;
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setTheme(s.theme === "system" ? null : s.theme);
    })
    .catch(() => {});
}

export function installSettings() {
  applySettings();
  mql?.addEventListener?.("change", () => getSettings().theme === "system" && applySettings());
}
