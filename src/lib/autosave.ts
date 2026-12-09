/**
 * Crash / reload recovery: unsaved work is copied every few seconds and offered back on the next launch.
 *
 * In the desktop app each window writes its own snapshot file to the app data folder
 * (<app data>/recovery/<id>.json), so several open projects are all protected. The browser build keeps a
 * single snapshot in localStorage, as older Finch versions did; such an older snapshot is also offered
 * by the desktop app once.
 *
 * A snapshot is removed once its work has been saved (or undone back to the saved state), when the user
 * chose not to save it when closing, opening or quitting, or when the user declines to restore it.
 */
import { changeLog } from "./changeLog";
import { useStore } from "../store/project";
import { parseProjectWithWarnings, serializeProject } from "./io";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getSettings } from "./settings";

const KEY = "finch.recovery";
const DEBOUNCE_MS = 2500;

interface Snapshot {
  time: number;
  path: string | null;
  /** Project name (missing in snapshots from Finch 1.2 and earlier). */
  name?: string;
  project: string;
}

/** A snapshot waiting to be offered: on disk (desktop app) or the single localStorage one. */
export interface RecoveryEntry {
  id: string;
  source: "disk" | "local";
  snap: Snapshot;
}

const newId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** This window's snapshot id (desktop app). Adopted from a restored snapshot so it is overwritten, not duplicated. */
let ownId = newId();
export const recoveryId = () => ownId;

/** False while a localStorage snapshot from an earlier session is waiting to be offered (it must not be overwritten). */
let localOffered = true;

function parseSnapshot(text: unknown): Snapshot | null {
  try {
    const v = typeof text === "string" ? JSON.parse(text) : text;
    return v && typeof v === "object" && typeof v.project === "string" && typeof v.time === "number" ? (v as Snapshot) : null;
  } catch {
    return null;
  }
}

function localSnapshot(): Snapshot | null {
  try {
    return parseSnapshot(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

function removeLocal() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

async function diskEntries(): Promise<RecoveryEntry[]> {
  const list = (await invoke<Array<{ id: string; contents: string }> | null>("recovery_list").catch(() => null)) ?? [];
  const out: RecoveryEntry[] = [];
  for (const e of Array.isArray(list) ? list : []) {
    const snap = parseSnapshot(e?.contents);
    if (snap) out.push({ id: e.id, source: "disk", snap });
    else if (e?.id) void invoke("recovery_remove", { id: e.id }).catch(() => {}); // unreadable: nothing to restore
  }
  return out;
}

async function removeEntry(e: RecoveryEntry) {
  if (e.source === "local") removeLocal();
  else await invoke("recovery_remove", { id: e.id }).catch(() => {});
}

/** Remove snapshots by id (used when quitting, for every window that agreed to quit). */
export async function removeRecoveryIds(ids: string[]) {
  for (const id of ids) if (id) await invoke("recovery_remove", { id }).catch(() => {});
}

/** Remove this window's snapshot (its work was saved or deliberately discarded). */
export function clearRecovery() {
  if (isTauri()) {
    void invoke("recovery_remove", { id: ownId }).catch(() => {});
    return;
  }
  if (localOffered) removeLocal(); // an older snapshot that was not offered yet is not ours to clear
}

function hasContent(): boolean {
  const p = useStore.getState().project;
  return p.tables.length > 0 || p.graphs.length > 0;
}

/** Write this window's snapshot now (when there is unsaved work and crash recovery is on). */
export async function writeRecoveryNow(): Promise<void> {
  const { project, dirty, filePath } = useStore.getState();
  if (!dirty || !getSettings().autosave || !hasContent()) return clearRecovery();
  const snap: Snapshot = { time: Date.now(), path: filePath, name: project.name, project: serializeProject(project, changeLog()) };
  const text = JSON.stringify(snap);
  if (isTauri()) {
    await invoke("recovery_write", { id: ownId, contents: text }).catch(() => {});
    return;
  }
  if (!localOffered) return;
  try {
    localStorage.setItem(KEY, text);
  } catch {
    // storage full: an older copy would be restored instead of this work, so remove it
    removeLocal();
  }
}

export function installAutosave() {
  localOffered = !localSnapshot() || isTauri();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsub = useStore.subscribe((s, prev) => {
    if (s.project === prev.project && s.dirty === prev.dirty) return;
    if (!s.dirty) {
      if (timer) clearTimeout(timer);
      timer = null;
      return clearRecovery();
    }
    if (!timer)
      timer = setTimeout(() => {
        timer = null;
        void writeRecoveryNow();
      }, DEBOUNCE_MS);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsub();
  };
}

/** Every snapshot left behind by an earlier session, newest first. */
export async function pendingRecovery(): Promise<RecoveryEntry[]> {
  const out: RecoveryEntry[] = [];
  if (isTauri()) out.push(...(await diskEntries()).filter((e) => e.id !== ownId));
  const local = localSnapshot();
  if (local && (isTauri() || !localOffered)) out.push({ id: "local", source: "local", snap: local });
  return out.sort((a, b) => b.snap.time - a.snap.time);
}

/** "“Trial 3.finch” (unsaved changes from 7 Dec 2026, 14:02)". */
export function describeSnapshot(s: Snapshot): string {
  const file = s.path ? s.path.split("/").pop() : null;
  const name = file ?? (s.name && s.name !== "Untitled" ? s.name : null);
  const when = new Date(s.time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return `${name ? `“${name}”` : "an untitled project"} from ${when}`;
}

/** Put a snapshot's project into this window as unsaved work. Returns false if it could not be read. */
function restoreHere(e: RecoveryEntry): boolean {
  try {
    const { project, warnings } = parseProjectWithWarnings(e.snap.project);
    useStore.getState().load(project, e.snap.path);
    // restored work is unsaved, and undo must never mark it as saved
    useStore.setState({ dirty: true, savedProject: null });
    if (warnings.length) window.dispatchEvent(new CustomEvent("op-toast", { detail: warnings.join(" ") }));
    return true;
  } catch {
    return false;
  }
}

async function askRestore(e: RecoveryEntry, index: number, total: number): Promise<boolean> {
  const more = total > 1 ? `\n\n(${index + 1} of ${total} projects with unsaved work.)` : "";
  const msg = `Finch found unsaved changes to ${describeSnapshot(e.snap)}. Finch may have quit unexpectedly.\n\nDo you want to restore them?${more}`;
  if (isTauri()) {
    const { message } = await import("@tauri-apps/plugin-dialog");
    const r = await message(msg, { title: "Restore unsaved work?", kind: "info", buttons: { ok: "Restore", cancel: "Discard" } });
    return r === "Restore" || r === "Ok" || r === "OK";
  }
  return typeof window.confirm === "function" ? window.confirm(msg + "\n\nPress OK to restore, Cancel to discard.") : false;
}

/**
 * Offer to restore unsaved work left behind by a crash or reload. The first restored project opens in this
 * window; more are opened in new windows (desktop app). Resolves true if a project was restored here.
 */
export async function offerRecovery(): Promise<boolean> {
  try {
    const entries = await pendingRecovery();
    let restoredHere = false;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!(await askRestore(e, i, entries.length))) {
        await removeEntry(e);
        continue;
      }
      if (!restoredHere && !hasContent()) {
        if (!restoreHere(e)) {
          await removeEntry(e);
          continue;
        }
        restoredHere = true;
        // keep the snapshot until this work is saved or discarded: from now on it is this window's snapshot
        if (e.source === "disk") ownId = e.id;
        else if (isTauri()) {
          removeLocal();
          await writeRecoveryNow();
        }
        continue;
      }
      // another project: give it its own window
      const { openInNewWindow } = await import("./windows");
      let id = e.id;
      if (e.source === "local") {
        id = newId();
        await invoke("recovery_write", { id, contents: JSON.stringify(e.snap) }).catch(() => {});
        removeLocal();
      }
      if (!(await openInNewWindow({ recover: id }))) await removeEntry(e);
    }
    return restoredHere;
  } finally {
    localOffered = true;
  }
}

/** Startup of a window opened with ?recover=<id>: load that snapshot here and make it this window's own. */
export async function restoreRecoveryById(id: string): Promise<boolean> {
  const e = (await diskEntries()).find((x) => x.id === id);
  if (!e || !restoreHere(e)) return false;
  ownId = e.id;
  return true;
}
