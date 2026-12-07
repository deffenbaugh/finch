/**
 * Crash / reload recovery: unsaved work is mirrored to localStorage every few
 * seconds and offered back on the next launch.
 */
import { useStore } from "../store/project";
import { parseProject, serializeProject } from "./io";
import { isTauri } from "@tauri-apps/api/core";
import { getSettings } from "./settings";

const KEY = "finch.recovery";

export function clearRecovery() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function installAutosave() {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const write = () => {
    timer = null;
    const { project, dirty, filePath } = useStore.getState();
    if (!dirty || !getSettings().autosave || (!project.tables.length && !project.graphs.length)) return clearRecovery();
    try {
      localStorage.setItem(KEY, JSON.stringify({ time: Date.now(), path: filePath, project: serializeProject(project) }));
    } catch {
      /* quota: ignore */
    }
  };
  return useStore.subscribe((s, prev) => {
    if (s.project === prev.project && s.dirty === prev.dirty) return;
    if (!s.dirty) {
      if (timer) clearTimeout(timer);
      timer = null;
      return clearRecovery();
    }
    if (!timer) timer = setTimeout(write, 2500);
  });
}

/** Offer to restore unsaved work left behind by a crash or reload. */
export async function offerRecovery() {
  let saved: { time: number; path: string | null; project: string } | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    saved = null;
  }
  if (!saved?.project || !isTauri()) return;
  const when = new Date(saved.time).toLocaleString();
  const name = saved.path ? saved.path.split("/").pop() : "an untitled project";
  const { message } = await import("@tauri-apps/plugin-dialog");
  const r = await message(`Finch found unsaved changes to ${name} from ${when}.\n\nDo you want to restore them?`, {
    title: "Restore unsaved work?",
    kind: "info",
    buttons: { ok: "Restore", cancel: "Discard" },
  });
  if (r === "Restore" || r === "Ok" || r === "OK") {
    try {
      useStore.getState().load(parseProject(saved.project), saved.path);
      useStore.setState({ dirty: true });
      return;
    } catch {
      /* fall through */
    }
  }
  clearRecovery();
}
