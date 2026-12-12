#!/usr/bin/env node
/**
 * After a Mac build, prepare the files the in-app updater needs for a GitHub release:
 *   - Finch_<version>_universal.app.tar.gz  (the update package, a copy of Finch.app.tar.gz)
 *   - latest.json                            (what the app reads to learn about the newest version)
 * Both go next to Finch.app in the bundle folder. Upload them, with the DMG, to the release v<version>.
 *
 * Usage: node scripts/updater-manifest.mjs [--notes <release notes file>] [--bundle <bundle/macos folder>] [--base-url <url>]
 * The build must have run with TAURI_SIGNING_PRIVATE_KEY set (see CLAUDE.md), which writes the .sig file.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const version = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).version;
const bundle = opt("--bundle") ?? "src-tauri/target/universal-apple-darwin/release/bundle/macos";
const baseUrl = opt("--base-url") ?? `https://github.com/deffenbaugh/finch/releases/download/v${version}`;
const notesFile = opt("--notes");

const tarball = join(bundle, "Finch.app.tar.gz");
const sigFile = tarball + ".sig";
for (const f of [tarball, sigFile]) {
  if (!existsSync(f)) {
    console.error(`Missing ${f}. Build with TAURI_SIGNING_PRIVATE_KEY set (see CLAUDE.md).`);
    process.exit(1);
  }
}
const asset = `Finch_${version}_universal.app.tar.gz`;
copyFileSync(tarball, join(bundle, asset));

const signature = readFileSync(sigFile, "utf8").trim();
const entry = { signature, url: `${baseUrl}/${asset}` };
const manifest = {
  version,
  notes: notesFile ? readFileSync(notesFile, "utf8").trim() : "",
  pub_date: new Date().toISOString(),
  // one Universal package serves both kinds of Mac
  platforms: { "darwin-aarch64": entry, "darwin-x86_64": entry },
};
writeFileSync(join(bundle, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${join(bundle, "latest.json")} and ${join(bundle, asset)}`);
