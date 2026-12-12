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

/** The graph-style part of the settings: what a style profile saves. */
export const PROFILE_KEYS = ["graph", "graphFont", "graphFontSize", "palette", "pLabelStyle", "errorBar", "graphTitleFromTable"] as const;
export type GraphStyle = Pick<Settings, (typeof PROFILE_KEYS)[number]>;
/** A named set of graph preferences the user saved, to switch between house styles. */
export interface GraphProfile extends GraphStyle {
  name: string;
}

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
  /** Look for a newer Finch at launch (at most once a day). */
  checkUpdates: boolean;
  graph: GraphPrefs;
  /** New graphs get the data table's name as their title. */
  graphTitleFromTable: boolean;
  /** Saved graph style profiles. */
  graphProfiles: GraphProfile[];
  /** Name of the profile the current preferences were loaded from (or last saved to). */
  activeProfile: string;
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
  checkUpdates: true,
  graph: emptyGraphPrefs(),
  graphTitleFromTable: true,
  graphProfiles: [],
  activeProfile: "",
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
    checkUpdates: pick("checkUpdates", bool),
    graph: cleanGraphPrefs(g),
    graphTitleFromTable: pick("graphTitleFromTable", bool),
    graphProfiles: Array.isArray(r.graphProfiles)
      ? r.graphProfiles
          .filter((x): x is Record<string, unknown> => isObj(x) && str(x.name))
          .slice(0, 100)
          .map((x) => ({ ...styleOf(sanitizeSettings({ ...x, graphProfiles: [] })), name: String(x.name).trim() }))
      : [],
    activeProfile: typeof r.activeProfile === "string" && r.activeProfile.length < 200 ? r.activeProfile : "",
  };
}

function cleanGraphPrefs(g: Record<string, unknown>): GraphPrefs {
  return {
    format: cleanPrefSection(g.format) as GraphPrefs["format"],
    axis: cleanPrefSection(g.axis) as GraphPrefs["axis"],
    bracket: cleanPrefSection(g.bracket) as GraphPrefs["bracket"],
    dataset: cleanPrefSection(g.dataset) as GraphPrefs["dataset"],
  };
}

/** The graph-style settings of s (deep copies). */
export function styleOf(s: Settings): GraphStyle {
  const out = {} as Record<string, unknown>;
  for (const k of PROFILE_KEYS) out[k] = structuredClone(s[k]);
  return out as unknown as GraphStyle;
}

/** Longest profile name kept (sanitizeSettings drops longer ones). */
export const PROFILE_NAME_MAX = 120;

/** Save the current graph preferences as a profile (a profile with the same name is replaced). */
export function saveGraphProfile(name: string) {
  const n = name.trim().slice(0, PROFILE_NAME_MAX);
  if (!n) return;
  const s = getSettings();
  const others = s.graphProfiles.filter((p) => p.name !== n);
  const at = s.graphProfiles.findIndex((p) => p.name === n);
  const prof: GraphProfile = { ...styleOf(s), name: n };
  const list = at >= 0 ? [...others.slice(0, at), prof, ...others.slice(at)] : [...others, prof];
  setSettings({ graphProfiles: list, activeProfile: n });
}

/** Make a saved profile the current graph preferences (new graphs then use it). */
export function loadGraphProfile(name: string) {
  const p = getSettings().graphProfiles.find((x) => x.name === name);
  if (!p) return;
  const { name: _n, ...style } = p;
  setSettings({ ...structuredClone(style), activeProfile: name });
}

export function deleteGraphProfile(name: string) {
  const s = getSettings();
  setSettings({ graphProfiles: s.graphProfiles.filter((p) => p.name !== name), activeProfile: s.activeProfile === name ? "" : s.activeProfile });
}

export function renameGraphProfile(from: string, to: string) {
  const n = to.trim().slice(0, PROFILE_NAME_MAX);
  const s = getSettings();
  if (!n || n === from || s.graphProfiles.some((p) => p.name === n)) return;
  setSettings({ graphProfiles: s.graphProfiles.map((p) => (p.name === from ? { ...p, name: n } : p)), activeProfile: s.activeProfile === from ? n : s.activeProfile });
}

/** True when the current preferences differ from the active profile (unsaved changes). */
export function profileChanged(s: Settings = getSettings()): boolean {
  const p = s.graphProfiles.find((x) => x.name === s.activeProfile);
  if (!p) return false;
  const { name: _n, ...style } = p;
  return JSON.stringify(sortKeys(style)) !== JSON.stringify(sortKeys(styleOf(s)));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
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
  setSettings({ graph: emptyGraphPrefs(), graphTitleFromTable: DEFAULT_SETTINGS.graphTitleFromTable, graphFont: DEFAULT_SETTINGS.graphFont, graphFontSize: DEFAULT_SETTINGS.graphFontSize, palette: DEFAULT_SETTINGS.palette, pLabelStyle: DEFAULT_SETTINGS.pLabelStyle, errorBar: DEFAULT_SETTINGS.errorBar });
}

export function resetSettings() {
  // saved style profiles are the user's own work: restoring the defaults keeps them
  const graphProfiles = getSettings().graphProfiles;
  cache = { ...DEFAULT_SETTINGS, graph: emptyGraphPrefs(), graphProfiles };
  try {
    if (graphProfiles.length) localStorage.setItem(KEY, JSON.stringify({ graphProfiles }));
    else localStorage.removeItem(KEY);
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
