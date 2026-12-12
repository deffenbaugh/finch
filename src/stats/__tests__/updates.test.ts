import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { autoCheckDue, releaseNotesExcerpt } from "../../lib/updates";
import { sanitizeSettings } from "../../lib/settings";

const DAY = 24 * 60 * 60 * 1000;

describe("app updates", () => {
  it("checks at launch at most once a day, and never when turned off", () => {
    const now = 1_800_000_000_000;
    expect(autoCheckDue(true, 0, now)).toBe(true);
    expect(autoCheckDue(true, NaN, now)).toBe(true);
    expect(autoCheckDue(true, now - DAY + 1000, now)).toBe(false);
    expect(autoCheckDue(true, now - DAY, now)).toBe(true);
    expect(autoCheckDue(true, now + 5 * DAY, now)).toBe(true); // clock moved back
    expect(autoCheckDue(false, 0, now)).toBe(false);
  });

  it("shows only the What's new part of the release notes, as plain text", () => {
    const body = [
      "## What's new",
      "- **Finch now runs on Intel Macs too.** See the [website](https://example.org).",
      "- Faster `CSV` import.",
      "",
      "## Install",
      "1. Open the DMG and drag Finch into Applications.",
      "   ```",
      "   xattr -cr /Applications/Finch.app",
      "   ```",
    ].join("\r\n");
    const t = releaseNotesExcerpt(body);
    expect(t).toBe("• Finch now runs on Intel Macs too. See the website.\n• Faster CSV import.");
    expect(t).not.toMatch(/xattr|DMG/);
  });

  it("keeps notes without headings and shortens long ones", () => {
    expect(releaseNotesExcerpt("Bug fixes.")).toBe("Bug fixes.");
    expect(releaseNotesExcerpt(undefined)).toBe("");
    const long = releaseNotesExcerpt("## What's new\n" + "word ".repeat(400), 100);
    expect(long.length).toBeLessThanOrEqual(102);
    expect(long.endsWith(" …")).toBe(true);
  });

  it("the automatic check is a setting, on by default", () => {
    expect(sanitizeSettings({}).checkUpdates).toBe(true);
    expect(sanitizeSettings({ checkUpdates: false }).checkUpdates).toBe(false);
    expect(sanitizeSettings({ checkUpdates: "no" }).checkUpdates).toBe(true);
  });

  it("the app is set up to find, verify and install signed updates", () => {
    const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
    expect(conf.plugins.updater.pubkey).toMatch(/^[A-Za-z0-9+/=]{100,}$/);
    expect(conf.plugins.updater.endpoints).toEqual(["https://github.com/deffenbaugh/finch/releases/latest/download/latest.json"]);
    const caps = JSON.parse(readFileSync("src-tauri/capabilities/default.json", "utf8"));
    expect(caps.permissions).toEqual(expect.arrayContaining(["updater:allow-check", "updater:allow-download-and-install", "core:app:allow-version"]));
    const rust = readFileSync("src-tauri/src/lib.rs", "utf8");
    expect(rust).toMatch(/tauri_plugin_updater::Builder::new\(\)\.build\(\)/);
    expect(rust).toMatch(/"check_updates", "Check for Updates…"/);
    expect(rust).toMatch(/restart_app,/);
  });
});
