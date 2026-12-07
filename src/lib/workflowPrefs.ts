/**
 * Preferences for saving and windows (stored on this Mac, not in project files).
 * Kept apart from the graph and appearance settings.
 */
export interface WorkflowPrefs {
  /** Before saving over a project file, copy the previous version to "<name> (backup).finch". */
  keepBackup: boolean;
  /** New Project / Open use a new window when the current window already holds a project. */
  newWindows: boolean;
  /** Result sheets show the plain-language "how to report" sentences. */
  showReport: boolean;
}

export const DEFAULT_WORKFLOW_PREFS: WorkflowPrefs = { keepBackup: false, newWindows: false, showReport: false };

const KEY = "finch.workflow";
let cache: WorkflowPrefs | null = null;

export function sanitizeWorkflowPrefs(raw: unknown): WorkflowPrefs {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const b = (k: keyof WorkflowPrefs) => (typeof r[k] === "boolean" ? (r[k] as boolean) : DEFAULT_WORKFLOW_PREFS[k]);
  return { keepBackup: b("keepBackup"), newWindows: b("newWindows"), showReport: b("showReport") };
}

export function getWorkflowPrefs(): WorkflowPrefs {
  if (cache) return cache;
  let raw: unknown = {};
  try {
    raw = typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(KEY) ?? "{}") : {};
  } catch {
    raw = {};
  }
  cache = sanitizeWorkflowPrefs(raw);
  return cache;
}

export function setWorkflowPrefs(patch: Partial<WorkflowPrefs>) {
  cache = { ...getWorkflowPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage unavailable: the choice lasts for this session */
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent !== "undefined") window.dispatchEvent(new CustomEvent("sp-settings"));
}

/** Forget the cached values (tests). */
export function resetWorkflowPrefsCache() {
  cache = null;
}
