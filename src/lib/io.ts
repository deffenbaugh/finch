/**
 * File I/O. Inside the Tauri app we use native macOS open/save dialogs and
 * Rust commands; in a plain browser (dev mode) we fall back to downloads and
 * <input type="file">.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import * as XLSX from "xlsx";
import type { DataTable, Project, TableKind } from "../types";
import { newTable, subcolumnCount } from "./factory";
import { usedRows, normalizeShape } from "./tableData";
import { migrateGraph } from "./styles";

export interface FileFilter {
  name: string;
  extensions: string[];
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function browserDownload(data: Uint8Array | string, name: string, mime: string) {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Ask for a destination and write. Returns the chosen path (or name in browser), or null if cancelled. */
export async function saveFile(data: Uint8Array | string, defaultName: string, filters: FileFilter[], mime = "application/octet-stream"): Promise<string | null> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: defaultName, filters });
    if (!path) return null;
    if (typeof data === "string") await invoke("write_text_file", { path, contents: data });
    else await invoke("write_binary_file", { path, contentsB64: toBase64(data) });
    return path;
  }
  browserDownload(data, defaultName, mime);
  return defaultName;
}

/** Save to a known path without a dialog (Tauri only). */
export async function writeTextToPath(path: string, data: string): Promise<void> {
  await invoke("write_text_file", { path, contents: data });
}

/** Write text or bytes to a known path (Tauri only). */
export async function writeToPath(path: string, data: string | Uint8Array): Promise<void> {
  if (typeof data === "string") await invoke("write_text_file", { path, contents: data });
  else await invoke("write_binary_file", { path, contentsB64: toBase64(data) });
}

/** Ask the user for a folder (Tauri only). */
export async function pickDirectory(title: string): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ directory: true, multiple: false, title });
  return typeof r === "string" ? r : null;
}

/** Read a project file from a known path (Open Recent). */
export async function readTextFromPath(path: string): Promise<string> {
  return invoke<string>("read_text_file", { path });
}

export interface OpenedFile {
  name: string;
  path: string | null;
  text?: string;
  bytes?: Uint8Array;
}

export async function openFile(filters: FileFilter[], binary: boolean): Promise<OpenedFile | null> {
  if (isTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ multiple: false, filters });
    if (!path || Array.isArray(path)) return null;
    const name = path.split("/").pop() ?? path;
    if (binary) return { name, path, bytes: fromBase64(await invoke<string>("read_binary_file", { path })) };
    return { name, path, text: await invoke<string>("read_text_file", { path }) };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(",");
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (binary) resolve({ name: file.name, path: null, bytes: new Uint8Array(await file.arrayBuffer()) });
      else resolve({ name: file.name, path: null, text: await file.text() });
    };
    input.click();
  });
}

// ---------------------------------------------------------------- project files

export function serializeProject(p: Project): string {
  return JSON.stringify({ format: "finch", ...p }, null, 1);
}

export function parseProject(text: string): Project {
  const obj = JSON.parse(text);
  if (!obj || !Array.isArray(obj.tables)) throw new Error("Not a Finch project file.");
  delete obj.format;
  const p = obj as Project;
  p.tables.forEach(normalizeShape);
  p.graphs.forEach(migrateGraph);
  return p;
}

// ---------------------------------------------------------------- CSV / XLSX

/** Parse delimited text (CSV with quotes, or tab-separated). */
export function parseDelimited(text: string): string[][] {
  const delim = text.includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      row.push(cur);
      cur = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else cur += c;
  }
  if (cur !== "" || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function xlsxToRows(bytes: Uint8Array): string[][] {
  const wb = XLSX.read(bytes, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, blankrows: false });
  return rows.map((r) => (r as unknown[]).map((v) => (v === undefined || v === null ? "" : String(v))));
}

export const num = (s: string): number | null => {
  const t = s.trim();
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

/** Build a data table from imported rows. The first row is treated as headers if it is non-numeric. */
export function rowsToTable(rows: string[][], kind: TableKind, name: string, replicates = 1): DataTable {
  const hasHeader = rows.length > 1 && rows[0].some((c) => c.trim() !== "" && num(c) === null);
  const header = hasHeader ? rows[0] : [];
  const body = hasHeader ? rows.slice(1) : rows;
  const ncol = Math.max(...rows.map((r) => r.length));
  const firstIsLabel = kind === "grouped" || kind === "contingency";
  const firstIsX = kind === "xy" || kind === "survival";
  const dataCols = ncol - (firstIsLabel || firstIsX ? 1 : 0);
  const reps = kind === "xy" || kind === "grouped" || kind === "nested" ? Math.max(1, replicates) : 1;
  const nds = Math.max(1, Math.ceil(dataCols / reps));
  const t = newTable(kind, { name, datasets: nds, rows: body.length, replicates: reps });
  t.nRows = body.length;
  const off = firstIsLabel || firstIsX ? 1 : 0;
  if (firstIsX) {
    t.x = body.map((r) => num(r[0] ?? ""));
    if (header[0]) t.xTitle = header[0];
  }
  if (firstIsLabel) t.rowTitles = body.map((r) => r[0] ?? "");
  else t.rowTitles = new Array(body.length).fill("");
  for (let d = 0; d < nds; d++) {
    const ds = t.datasets[d];
    const titleCell = header[off + d * reps];
    if (titleCell) ds.title = titleCell;
    ds.values = Array.from({ length: subcolumnCount(t) }, (_, s) => body.map((r) => num(r[off + d * reps + s] ?? "")));
    if (kind === "multivar") {
      // Text categories (e.g. "F"/"M", "yes"/"no") are coded 0, 1, 2… and the codes noted in the title.
      const raw = body.map((r) => (r[off + d] ?? "").trim());
      const text = raw.filter((v) => v !== "" && num(v) === null);
      const levels = [...new Set(text)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (text.length && levels.length <= 12 && raw.every((v) => v === "" || num(v) === null)) {
        ds.values = [raw.map((v) => (v === "" ? null : levels.indexOf(v)))];
        ds.title = `${ds.title} (${levels.map((l, i) => `${i}=${l}`).join(", ")})`;
      }
    }
  }
  normalizeShape(t);
  return t;
}

/** Export a data table as a 2-D array of strings (header row included). */
export function tableToRows(t: DataTable): string[][] {
  const n = usedRows(t);
  const nSub = subcolumnCount(t);
  const header: string[] = [];
  const hasX = t.kind === "xy" || t.kind === "survival";
  const hasTitle = t.kind === "grouped" || t.kind === "contingency" || t.kind === "column" || t.kind === "multivar";
  if (hasTitle) header.push("");
  if (hasX) header.push(t.xTitle);
  t.datasets.forEach((d) => {
    for (let s = 0; s < nSub; s++) {
      const sub = t.entryMode === "replicates" ? (nSub > 1 ? `:Y${s + 1}` : "") : [":Mean", t.entryMode === "meanSdN" ? ":SD" : ":SEM", ":N"][s];
      header.push(d.title + sub);
    }
  });
  const rows: string[][] = [header];
  for (let r = 0; r < n; r++) {
    const row: string[] = [];
    if (hasTitle) row.push(t.rowTitles[r] ?? "");
    if (hasX) row.push(t.x[r] == null ? "" : String(t.x[r]));
    t.datasets.forEach((d) => {
      for (let s = 0; s < nSub; s++) row.push(d.values[s]?.[r] == null ? "" : String(d.values[s][r]));
    });
    rows.push(row);
  }
  return rows;
}

export function rowsToCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n");
}

export function rowsToXlsx(rows: string[][], sheet: string): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(rows.map((r) => r.map((c) => (num(c) !== null ? Number(c) : c))));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31).replace(/[\\/?*[\]:]/g, "_") || "Sheet1");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
