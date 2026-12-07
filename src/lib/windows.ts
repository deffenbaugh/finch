/**
 * Several projects at once (desktop app): every project window has its own page and its own store.
 *
 * - A new window is opened by the Rust command `open_window` with startup parameters in its address:
 *   `?new=1` (empty project), `?open=<path>` (open a project file) or `?recover=<id>` (restore unsaved work).
 * - Quitting asks every window about its unsaved changes, one after the other ("quit-check" events).
 * - Closing one of several windows only asks about that window's project.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Project } from "../types";
import { useStore } from "../store/project";
import { getWorkflowPrefs } from "./workflowPrefs";

export interface StartupParams {
  open?: string;
  recover?: string;
  isNew: boolean;
}

/** Read a window's startup parameters from its address (`location.search`). */
export function startupParams(search: string): StartupParams {
  const q = new URLSearchParams(search);
  const open = q.get("open") ?? undefined;
  const recover = q.get("recover") ?? undefined;
  return { open: open || undefined, recover: recover && /^[\w-]{1,80}$/.test(recover) ? recover : undefined, isNew: q.get("new") === "1" };
}

/** The address query for a new window (paths are encoded, so any file name is safe). */
export function windowQuery(p: { open?: string; recover?: string; isNew?: boolean }): string {
  if (p.open) return `open=${encodeURIComponent(p.open)}`;
  if (p.recover) return `recover=${encodeURIComponent(p.recover)}`;
  return "new=1";
}

/** Does the project hold anything worth keeping in its window? */
export function projectHasContent(p: Project): boolean {
  return p.tables.length > 0 || p.graphs.length > 0 || p.analyses.length > 0 || p.layouts.length > 0 || p.infos.some((i) => !!(i.title || i.notes || i.protocol || i.experimenter));
}

/** New Project / Open go to a new window when the setting is on and this window already holds a project. */
export function shouldUseNewWindow(): boolean {
  return isTauri() && getWorkflowPrefs().newWindows && projectHasContent(useStore.getState().project);
}

/** Open a new project window. Resolves false if it could not be created. */
export async function openInNewWindow(p: { open?: string; recover?: string; isNew?: boolean }): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    await invoke<string>("open_window", { query: windowQuery(p) });
    return true;
  } catch (e) {
    window.dispatchEvent(new CustomEvent("op-toast", { detail: `Could not open a new window: ${(e as Error)?.message ?? e}` }));
    return false;
  }
}

async function currentWindow() {
  const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  return getCurrentWebviewWindow();
}

export async function windowLabels(): Promise<string[]> {
  if (!isTauri()) return [];
  const v = await invoke<string[] | null>("window_labels").catch(() => null);
  return Array.isArray(v) ? v : [];
}

type QuitReply = { id: string; ack?: boolean; ok?: boolean; recoveryId?: string };

/** Wait for one window's answer to a quit check. A window that does not acknowledge within `ackMs` is not blocking. */
function waitForReply(listenReply: (cb: (r: QuitReply) => void) => () => void, id: string, ackMs: number): Promise<QuitReply> {
  return new Promise((resolve) => {
    let acked = false;
    const stop = listenReply((r) => {
      if (r.id !== id) return;
      if (r.ack) {
        acked = true;
        return;
      }
      stop();
      clearTimeout(timer);
      resolve(r);
    });
    const timer = setTimeout(() => {
      if (acked) return;
      stop();
      resolve({ id, ok: true });
    }, ackMs);
  });
}

/**
 * Ask every other window, one at a time, whether its project may be closed (each shows its own Save prompt).
 * Resolves the recovery ids of those windows when all agreed, or null when one was cancelled.
 */
export async function askOtherWindowsBeforeQuit(ackMs = 3000): Promise<string[] | null> {
  if (!isTauri()) return [];
  const me = await currentWindow();
  const others = (await windowLabels()).filter((l) => l !== me.label);
  if (!others.length) return [];
  const { emitTo } = await import("@tauri-apps/api/event");
  const handlers = new Set<(r: QuitReply) => void>();
  const unlisten = await me.listen<QuitReply>("quit-check-reply", (e) => handlers.forEach((h) => h(e.payload)));
  const listenReply = (cb: (r: QuitReply) => void) => (handlers.add(cb), () => void handlers.delete(cb));
  const ids: string[] = [];
  try {
    for (const label of others) {
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const reply = waitForReply(listenReply, id, ackMs);
      await emitTo(label, "quit-check", { id, from: me.label });
      const r = await reply;
      if (r.ok === false) {
        await me.setFocus().catch(() => {});
        return null;
      }
      if (r.recoveryId) ids.push(r.recoveryId);
    }
    return ids;
  } finally {
    unlisten();
  }
}

/** Listen for quit checks and close requests aimed at this window. */
export async function installWindowHandlers(handlers: { requestQuit: () => Promise<void> }) {
  if (!isTauri()) return;
  const me = await currentWindow();
  const { emitTo } = await import("@tauri-apps/api/event");
  const { promptSaveChanges } = await import("./actions");
  const { commitPendingEdits } = await import("./editing");
  const { clearRecovery, recoveryId } = await import("./autosave");
  let busy = false;
  await me.listen<{ id: string; from: string }>("quit-check", async (e) => {
    const { id, from } = e.payload;
    await emitTo(from, "quit-check-reply", { id, ack: true });
    let ok = false;
    try {
      await me.setFocus().catch(() => {});
      commitPendingEdits();
      ok = await promptSaveChanges("quitting");
    } finally {
      await emitTo(from, "quit-check-reply", { id, ok, recoveryId: recoveryId() });
    }
  });
  // the red close button: with several windows only this project is closed, otherwise Finch quits
  await me.listen("window-close-requested", async () => {
    if (busy) return;
    busy = true;
    try {
      if ((await windowLabels()).length > 1) {
        commitPendingEdits();
        if (!(await promptSaveChanges("closing"))) return;
        clearRecovery();
        await me.destroy();
      } else await handlers.requestQuit();
    } finally {
      busy = false;
    }
  });
}
