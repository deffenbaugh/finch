/**
 * App updates (desktop app only). Finch asks GitHub for `latest.json` of the newest release; the updater
 * plugin compares versions, downloads the update package and checks its signature against the public key
 * in tauri.conf.json before replacing the app.
 *
 * - At launch (main window, at most once a day, unless turned off in Settings): a newer version shows a
 *   small notice in the corner; nothing interrupts the user.
 * - Finch ▸ Check for Updates…: checks now and always reports the outcome.
 */
import type { Update } from "@tauri-apps/plugin-updater";
import { getSettings } from "./settings";

const LAST_CHECK_KEY = "finch.lastUpdateCheck";
const SKIPPED_KEY = "finch.skippedUpdate";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Wait after launch, so the check never competes with opening a project or the recovery prompt. */
const LAUNCH_DELAY_MS = 10_000;

/** Whether the automatic check at launch is due. */
export function autoCheckDue(enabled: boolean, lastCheck: number, now: number): boolean {
  if (!enabled) return false;
  if (!Number.isFinite(lastCheck) || lastCheck <= 0 || lastCheck > now) return true; // never checked, or the clock moved back
  return now - lastCheck >= DAY_MS;
}

/**
 * The "What's new" part of a release's notes as plain text: the install steps (meant for the DMG) are
 * dropped, and the markdown is simplified for a native dialog.
 */
export function releaseNotesExcerpt(body: string | undefined, max = 700): string {
  if (!body) return "";
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inWhatsNew = !lines.some((l) => /^#+\s*what.s new/i.test(l));
  for (const raw of lines) {
    const heading = raw.match(/^#+\s*(.*)$/);
    if (heading) {
      inWhatsNew = /^what.s new/i.test(heading[1].trim());
      continue;
    }
    if (!inWhatsNew) continue;
    const line = raw
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/^\s*[-*]\s+/, "• ")
      .trimEnd();
    if (line.trim() || (out.length && out[out.length - 1] !== "")) out.push(line);
  }
  const text = out.join("\n").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "), max / 2)).trimEnd() + " …";
}

/** An update found by the launch check, waiting for the user (shown by UpdateNotice). */
let pending: Update | null = null;
const listeners = new Set<() => void>();
export function pendingUpdate(): Update | null {
  return pending;
}
export function onPendingUpdate(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setPending(u: Update | null) {
  pending = u;
  for (const fn of listeners) fn();
}

let busy = false;

async function inDesktopApp(): Promise<boolean> {
  const { isTauri } = await import("@tauri-apps/api/core");
  return isTauri();
}

async function say(text: string, kind: "info" | "warning" | "error" = "info") {
  const { message } = await import("@tauri-apps/plugin-dialog");
  await message(text, { title: "Finch", kind });
}

/** Schedule the launch check (called once by the main window). */
export function scheduleLaunchCheck() {
  setTimeout(() => {
    const last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0);
    if (autoCheckDue(getSettings().checkUpdates, last, Date.now())) void checkForUpdates(false);
  }, LAUNCH_DELAY_MS);
}

/**
 * Ask GitHub whether a newer Finch exists. `manual` (the menu command) reports every outcome, errors
 * included; the launch check stays silent unless there is something new the user has not skipped.
 */
export async function checkForUpdates(manual: boolean) {
  if (busy || !(await inDesktopApp())) return;
  busy = true;
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    let update: Update | null;
    try {
      update = await check({ timeout: 30_000 });
    } catch (e) {
      if (manual) await say(`Finch could not check for updates.\n\n${errorText(e)}\n\nCheck your internet connection and try again.`, "warning");
      return;
    }
    localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
    if (!update) {
      setPending(null);
      if (manual) {
        const { getVersion } = await import("@tauri-apps/api/app");
        const v = await getVersion().catch(() => "");
        await say(`You have the latest version of Finch${v ? ` (${v})` : ""}.`);
      }
      return;
    }
    if (manual) {
      busy = false; // the offer below may start an install, which sets busy itself
      await offerUpdate(update);
    } else if (localStorage.getItem(SKIPPED_KEY) !== update.version) {
      setPending(update);
    }
  } finally {
    busy = false;
  }
}

/** Describe the update and let the user install it now, skip this version, or decide later. */
export async function offerUpdate(update: Update) {
  const { message } = await import("@tauri-apps/plugin-dialog");
  const notes = releaseNotesExcerpt(update.body);
  const text = `Finch ${update.version} is available. You have version ${update.currentVersion}.${notes ? `\n\nWhat’s new:\n${notes}` : ""}`;
  const r = await message(text, { title: "Update available", kind: "info", buttons: { yes: "Update Now", no: "Skip This Version", cancel: "Later" } });
  if (r === "Update Now" || r === "Yes") {
    setPending(null);
    await installUpdate(update);
  } else if (r === "Skip This Version" || r === "No") {
    localStorage.setItem(SKIPPED_KEY, update.version);
    setPending(null);
  }
  // Later: the notice stays until this window closes; the next launch check asks again
}

async function installUpdate(update: Update) {
  if (busy) return;
  busy = true;
  const { notify } = await import("./actions");
  try {
    notify(`Downloading Finch ${update.version}…`);
    try {
      await update.downloadAndInstall();
    } catch (e) {
      await say(
        `Finch ${update.version} could not be installed.\n\n${errorText(e)}\n\n` +
          "If Finch is not in your Applications folder, move it there and try again. You can also download the new version from the Finch website.",
        "error",
      );
      return;
    }
  } finally {
    busy = false;
  }
  const { ask } = await import("@tauri-apps/plugin-dialog");
  const now = await ask(`Finch ${update.version} is installed. Restart Finch now to start using it?\n\nIf you choose Later, the new version opens the next time you start Finch.`, {
    title: "Finch",
    kind: "info",
    okLabel: "Restart Now",
    cancelLabel: "Later",
  });
  if (now) {
    const { requestQuit } = await import("./actions");
    await requestQuit({ restart: true });
  }
}

function errorText(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  return s.length > 300 ? s.slice(0, 300) + "…" : s;
}
