/** App preferences (stored on this Mac, not in project files). */
import type { GraphFormat, PaletteId } from "../types";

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
};

const KEY = "finch.settings";
let cache: Settings | null = null;

export function getSettings(): Settings {
  if (cache) return cache;
  try {
    cache = { ...DEFAULT_SETTINGS, ...(typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(KEY) ?? "{}") : {}) };
  } catch {
    cache = { ...DEFAULT_SETTINGS };
  }
  return cache!;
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

export function resetSettings() {
  cache = { ...DEFAULT_SETTINGS };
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
