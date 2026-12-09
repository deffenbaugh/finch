/**
 * File I/O. Inside the Tauri app we use native macOS open/save dialogs and
 * Rust commands; in a plain browser (dev mode) we fall back to downloads and
 * <input type="file">.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import * as XLSX from "xlsx";
import type { DataTable, LayoutContent, LayoutPanel, Project, TableKind } from "../types";
import { newTable, subcolumnCount } from "./factory";
import { normalizeShape, TRANSFORM_LABELS } from "./tableData";
import { migrateGraph } from "./styles";
import { uid } from "./ids";
import { migrateCurveParamNames } from "../stats/nonlinear";
import { applyTableContent, cellNumber, parseNumberLoose, parseTableCsv, rowsDelimiter, splitExcludedMark, tableCsvRows, type TableContent } from "./templates";

export { parseNumberLoose };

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
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (binary) resolve({ name: file.name, path: null, bytes });
      else resolve({ name: file.name, path: null, text: decodeText(bytes) });
    };
    input.click();
  });
}

/**
 * Text from file bytes: honours a byte-order mark (UTF-8, UTF-16 LE / BE) and falls back to
 * Windows-1252 (Latin-1, as older Excel versions save CSV) when the bytes aren't valid UTF-8.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("windows-1252").decode(bytes);
    } catch {
      let s = "";
      for (const b of bytes) s += String.fromCharCode(b);
      return s;
    }
  }
}

// ---------------------------------------------------------------- project files

/**
 * Version 2 (Finch 1.2): violins draw what the Error bars setting says.
 * Version 3: layouts have pages, and panels can hold data tables, result tables, text boxes, lines and arrows.
 * Version 4: some curve-fit parameters were renamed (HillSlope → nH, YIntercept → Intercept, RadioligandNM / HotKdNM → LigandConc / LigandKd).
 * Version 5: calculated tables (`derived`: steps from a source table), dismissed mistake checks, project-wide group colors, change history.
 */
export const FILE_VERSION = 5;

export function serializeProject(p: Project, history?: Project["history"]): string {
  return JSON.stringify({ format: "finch", fileVersion: FILE_VERSION, ...p, ...(history?.length ? { history } : {}) }, null, 1);
}

const TABLE_KINDS = new Set(["xy", "column", "grouped", "contingency", "survival", "nested", "multivar"]);
const ENTRY_MODES = new Set(["replicates", "meanSdN", "meanSemN"]);

export const NEWER_FILE_WARNING = "This file was saved by a newer version of Finch; some features may be lost.";

/** Read a project file, repairing what can be repaired. `warnings` are for the user (shown after opening). */
export function parseProjectWithWarnings(text: string): { project: Project; warnings: string[] } {
  const warnings: string[] = [];
  const obj = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.tables)) throw new Error("Not a Finch project file.");
  const version = typeof obj.fileVersion === "number" ? obj.fileVersion : 1;
  if (version > FILE_VERSION) warnings.push(NEWER_FILE_WARNING);
  delete obj.format;
  delete obj.fileVersion;
  const p = obj as Project;
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  const toCell = (v: unknown): number | null => {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v);
      return Number.isFinite(n) && !/^[+-]?0[xob]/i.test(v.trim()) ? n : null;
    }
    return null;
  };
  // tolerate hand-edited or partial files: fill in anything missing
  p.version = 1;
  p.name = typeof p.name === "string" ? p.name : "Untitled";
  for (const k of ["infos", "analyses", "graphs", "layouts"] as const) {
    const list = (p as unknown as Record<string, unknown>)[k];
    (p as unknown as Record<string, unknown[]>)[k] = Array.isArray(list) ? list.filter(isObj) : [];
  }
  const nTables = p.tables.length;
  p.tables = p.tables.filter((t) => isObj(t) && typeof t.id === "string");
  let badKind = 0;
  p.tables = p.tables.filter((t) => {
    if (TABLE_KINDS.has(t.kind)) return true;
    badKind++;
    return false;
  });
  if (badKind) warnings.push(`${badKind} data table${badKind === 1 ? " was" : "s were"} left out because ${badKind === 1 ? "its" : "their"} type is missing or unknown.`);
  else if (p.tables.length < nTables) warnings.push(`${nTables - p.tables.length} damaged data table${nTables - p.tables.length === 1 ? " was" : "s were"} left out.`);
  for (const t of p.tables) {
    t.name = typeof t.name === "string" ? t.name : "Data";
    t.entryMode = ENTRY_MODES.has(t.entryMode) ? t.entryMode : "replicates";
    t.replicates = Math.max(1, Math.round(Number(t.replicates)) || 1);
    t.xTitle = typeof t.xTitle === "string" ? t.xTitle : "X";
    t.x = Array.isArray(t.x) ? t.x.map(toCell) : [];
    t.rowTitles = Array.isArray(t.rowTitles) ? t.rowTitles.map((r) => (typeof r === "string" ? r : r == null ? "" : String(r))) : [];
    t.datasets = Array.isArray(t.datasets) ? t.datasets.filter(isObj) : [];
    t.datasets.forEach((d) => {
      d.id = typeof d.id === "string" ? d.id : uid("ds");
      d.title = typeof d.title === "string" ? d.title : "";
      d.values = Array.isArray(d.values) ? d.values.map((c) => (Array.isArray(c) ? c.map(toCell) : [])) : [];
    });
    t.excluded = Array.isArray(t.excluded) ? t.excluded.filter((k) => typeof k === "string") : [];
    if (t.formulas !== undefined) {
      if (!isObj(t.formulas)) delete t.formulas;
      else for (const [k, v] of Object.entries(t.formulas)) if (typeof v !== "string") delete t.formulas[k];
    }
    if (t.link !== undefined && !(isObj(t.link) && typeof t.link.path === "string")) delete t.link;
    else if (t.link) t.link.modified = Number(t.link.modified) || 0;
    if (t.derived !== undefined) {
      const d = t.derived as unknown;
      if (!isObj(d) || typeof d.sourceId !== "string" || !Array.isArray(d.steps)) delete t.derived;
      else {
        t.derived.steps = t.derived.steps.filter((s) => isObj(s) && typeof s.kind === "string" && s.kind in TRANSFORM_LABELS);
        for (const s of t.derived.steps) {
          if (s.control !== undefined) s.control = Math.max(0, Math.round(Number(s.control)) || 0);
          if (s.factor !== undefined) s.factor = Number.isFinite(Number(s.factor)) ? Number(s.factor) : 1;
        }
        if (typeof t.derived.error !== "string") delete t.derived.error;
      }
    }
    const longest = Math.max(t.x.length, t.rowTitles.length, ...t.datasets.flatMap((d) => d.values.map((c) => c.length)));
    t.nRows = Math.max(1, Math.round(Number(t.nRows)) || 0, longest);
  }
  const tableIds = new Set(p.tables.map((t) => t.id));
  const nA = p.analyses.length;
  const nG = p.graphs.length;
  p.analyses = p.analyses.filter((a) => tableIds.has(a.tableId) && typeof a.id === "string");
  p.graphs = p.graphs.filter((g) => tableIds.has(g.tableId) && typeof g.id === "string" && isObj(g.format));
  const lost = nA - p.analyses.length + (nG - p.graphs.length);
  if (lost) warnings.push(`${lost} analys${lost === 1 ? "is or graph was" : "es or graphs were"} left out because the data table ${lost === 1 ? "it uses is" : "they use is"} missing.`);
  for (const g of p.graphs) g.brackets = Array.isArray(g.brackets) ? g.brackets.filter(isObj) : [];
  for (const a of p.analyses) a.options = isObj(a.options) ? a.options : {};
  if (version < 4) for (const a of p.analyses) if (a.type === "nonlin") migrateCurveParamNames(a.options);
  const graphIds = new Set(p.graphs.map((g) => g.id));
  const analysisIds = new Set(p.analyses.map((a) => a.id));
  // a panel shows a graph, or (version 3) a data table, a result table, a text box or a line / arrow
  const panelOk = (pn: LayoutPanel): boolean => {
    if (pn.content === undefined) return graphIds.has(pn.graphId);
    if (!isObj(pn.content)) return false;
    const c = pn.content as LayoutContent;
    if (c.kind === "table") return tableIds.has(c.tableId);
    if (c.kind === "results") return analysisIds.has(c.analysisId);
    return c.kind === "text" || c.kind === "shape";
  };
  for (const l of p.layouts) {
    l.name = typeof l.name === "string" ? l.name : "Layout";
    if (l.page !== "letter" && l.page !== "a4") l.page = "letter";
    if (l.orientation !== "portrait" && l.orientation !== "landscape") l.orientation = "portrait";
    l.panels = Array.isArray(l.panels) ? l.panels.filter((pn) => isObj(pn) && panelOk(pn)) : [];
    for (const pn of l.panels) {
      if (typeof pn.graphId !== "string") pn.graphId = "";
      if (pn.page !== undefined) pn.page = Math.max(0, Math.round(Number(pn.page)) || 0);
      for (const k of ["x", "y", "w", "h"] as const) pn[k] = Number.isFinite(Number(pn[k])) ? Number(pn[k]) : k === "w" || k === "h" ? 100 : 0;
      const c = pn.content;
      if (c && c.kind !== "shape") {
        c.fontSize = Number(c.fontSize) > 0 ? Number(c.fontSize) : 10;
        c.fontFamily = typeof c.fontFamily === "string" ? c.fontFamily : "Arial";
        c.color = typeof c.color === "string" ? c.color : "#000000";
        if (c.kind === "text") c.text = typeof c.text === "string" ? c.text : "";
      }
    }
    const lastPage = Math.max(0, ...l.panels.map((pn) => pn.page ?? 0));
    const pages = Math.max(1, Math.round(Number(l.pages)) || 1, lastPage + 1);
    if (pages > 1 || l.pages !== undefined) l.pages = pages;
  }
  p.layouts = p.layouts.filter((l) => typeof l.id === "string");
  p.infos = p.infos.filter((i) => typeof i.id === "string");
  p.tables.forEach(normalizeShape);
  p.graphs.forEach(migrateGraph);
  if (p.dismissedChecks !== undefined) {
    if (!Array.isArray(p.dismissedChecks)) delete p.dismissedChecks;
    else p.dismissedChecks = p.dismissedChecks.filter((k) => typeof k === "string");
  }
  if (p.history !== undefined) {
    if (!Array.isArray(p.history)) delete p.history;
    else
      p.history = p.history
        .filter((e) => isObj(e) && typeof e.what === "string" && Number.isFinite(Number(e.time)))
        .map((e) => ({ time: Number(e.time), kind: ["data", "analysis", "graph", "project"].includes(e.kind) ? e.kind : "project", what: e.what, ...(Array.isArray(e.details) ? { details: e.details.filter((d) => typeof d === "string") } : {}) }));
  }
  if (p.groupColors !== undefined) {
    if (!isObj(p.groupColors)) delete p.groupColors;
    else for (const [k, v] of Object.entries(p.groupColors)) if (typeof v !== "string" || !/^#[0-9a-f]{3,8}$/i.test(v)) delete p.groupColors[k];
  }
  // older files always drew median & quartile lines in violins, whatever the error-bar setting
  if (version < 2) p.graphs.forEach((g) => g.kind === "violin" && (g.format.errorBar = "quartiles"));
  return { project: p, warnings };
}

/** Read a project file (see parseProjectWithWarnings for the messages to show). */
export function parseProject(text: string): Project {
  return parseProjectWithWarnings(text).project;
}

// ---------------------------------------------------------------- CSV / XLSX

/** Tab, semicolon (European CSV, decimal commas) or comma — whichever the first line uses outside quotes. */
function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { "\t": 0, ";": 0, ",": 0 };
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') q = !q;
    else if (!q && (c === "\n" || c === "\r")) {
      if (counts["\t"] + counts[";"] + counts[","] > 0) break;
    } else if (!q && c in counts) counts[c]++;
  }
  if (counts["\t"] > 0) return "\t";
  return counts[";"] > counts[","] ? ";" : ",";
}

/** Parse delimited text (CSV with quotes, semicolon-separated, or tab-separated). The delimiter found is kept on the result (see rowsDelimiter). */
export function parseDelimited(text: string): string[][] {
  text = text.replace(/^\uFEFF/, ""); // byte-order mark from Excel's "CSV UTF-8"
  const delim = detectDelimiter(text);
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
    } else if (c === '"' && cur === "") q = true; // a quote inside a value (5" pipe) is just a character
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
  const out = rows.filter((r) => r.some((c) => c.trim() !== ""));
  Object.defineProperty(out, "delimiter", { value: delim, enumerable: false });
  return out;
}

/** Text of one spreadsheet cell: dates as ISO dates, TRUE / FALSE kept as words (read as 1 / 0 where a number belongs). */
export function xlsxCellText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return "";
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  if (cell.t === "b") return cell.v ? "TRUE" : "FALSE";
  if (cell.t === "e") return "";
  if (cell.t === "d" && cell.v instanceof Date) {
    const d = cell.v;
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return d.getHours() || d.getMinutes() || d.getSeconds() ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : day;
  }
  if (cell.t === "n" && typeof cell.v === "number" && cell.z && XLSX.SSF.is_date(String(cell.z))) {
    const p = XLSX.SSF.parse_date_code(cell.v);
    if (p) {
      const time = `${pad(p.H)}:${pad(p.M)}:${pad(Math.round(p.S))}`;
      if (cell.v < 1) return time;
      const day = `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}`;
      return p.H || p.M || p.S ? `${day} ${time}` : day;
    }
  }
  return String(cell.v);
}

export interface XlsxImport {
  rows: string[][];
  /** Name of the sheet that was read. */
  sheet: string;
  /** Other sheets with data that were not read. */
  otherSheets: string[];
  /** A note for the user when the workbook has more than one sheet with data (null otherwise). */
  notice: string | null;
}

/** Read the first non-empty sheet of a workbook. */
export function xlsxToRowsInfo(bytes: Uint8Array): XlsxImport {
  const wb = XLSX.read(bytes, { type: "array", cellNF: true });
  const sheetRows = (name: string): string[][] => {
    const ws = wb.Sheets[name];
    if (!ws || !ws["!ref"]) return [];
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const rows: string[][] = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) row.push(xlsxCellText(ws[XLSX.utils.encode_cell({ r, c })]));
      while (row.length && row[row.length - 1] === "") row.pop();
      if (row.some((v) => v.trim() !== "")) rows.push(row);
    }
    return rows;
  };
  const withData = wb.SheetNames.map((name) => ({ name, rows: sheetRows(name) })).filter((x) => x.rows.length);
  if (!withData.length) return { rows: [], sheet: wb.SheetNames[0] ?? "", otherSheets: [], notice: null };
  const [first, ...rest] = withData;
  const otherSheets = rest.map((x) => x.name);
  const notice = otherSheets.length ? `Read the sheet “${first.name}”. Not read: ${otherSheets.map((n) => `“${n}”`).join(", ")} (save each sheet as its own file to import it).` : null;
  return { rows: first.rows, sheet: first.name, otherSheets, notice };
}

export function xlsxToRows(bytes: Uint8Array): string[][] {
  return xlsxToRowsInfo(bytes).rows;
}

/** A number in an imported cell, or null (blank, NA or text). Accepts thousands separators and decimal commas. */
export const num = (s: string, opts: { decimalComma?: boolean } = {}): number | null => {
  const v = cellNumber(s ?? "", opts);
  return typeof v === "number" ? v : null;
};

/** Headings that mark a first column of row labels. */
const LABEL_HEAD = /^(row|rows|row label|row labels|row title|row titles|row factor|label|labels|subject|subjects|id|name|sample|samples|outcome|outcomes|category)(\s*\(.*\))?$/i;

export interface ImportResult {
  table: DataTable;
  /** Cells holding text where a number belongs (left blank), with one example. */
  ignored: TableContent["ignored"];
  /** A note for the user (null if nothing was left out). */
  note: string | null;
}

function ignoredText(ignored: TableContent["ignored"]): string | null {
  if (!ignored.count) return null;
  return `${ignored.count} cell${ignored.count === 1 ? "" : "s"} with text instead of a number ${ignored.count === 1 ? "was" : "were"} left blank, e.g. ${ignored.example}`;
}

/** Build a data table from imported rows, and count the cells that could not be read as numbers. */
export interface ImportRowsOptions {
  /** Is the first row a heading row? (default: decided from its content) */
  header?: boolean;
  /** Read single commas as decimal commas (default: when the rows came from a semicolon-separated file). */
  decimalComma?: boolean;
  /** Called for each cell (index into `rows`, column) whose text could not be read as a number and is left blank. */
  onIgnored?: (row: number, col: number) => void;
  /** Custom number reader (like cellNumber: null = blank / NA, undefined = text), e.g. with the separators chosen on import. */
  number?: (s: string) => number | null | undefined;
}

export function importRowsToTable(rows: string[][], kind: TableKind, name: string, replicates = 1, opts: ImportRowsOptions = {}): ImportResult {
  const numOpts = { decimalComma: opts.decimalComma ?? rowsDelimiter(rows) === ";" };
  const cn = (s: string) => (opts.number ? opts.number(splitExcludedMark(s).text) : cellNumber(splitExcludedMark(s).text, numOpts));
  const n = (s: string) => {
    const v = cn(s ?? "");
    return typeof v === "number" ? v : null;
  };
  const text = (s: string | undefined) => (s ?? "").trim() !== "" && cn(s ?? "") === undefined;
  const hasHeader = opts.header ?? (rows.length > 1 && (rows[0].some((c) => text(c)) || LABEL_HEAD.test((rows[0][0] ?? "").trim())));
  const header = hasHeader ? rows[0] : [];
  // files in Finch's own layout ("A:Y1", "A:Mean", "A:SD"…, e.g. exported tables or filled templates)
  // carry their own structure: replicates, entry mode and data-set titles come from the headings
  if (header.some((h) => /:\s*(Y\d+|Mean|SD|SEM|N)\s*$/i.test(h.trim()))) {
    try {
      const t = newTable(kind, { name });
      const content = parseTableCsv(rows, kind, numOpts);
      applyTableContent(t, content);
      return { table: t, ignored: content.ignored, note: ignoredText(content.ignored) };
    } catch {
      /* fall back to the plain layout below */
    }
  }
  const body = hasHeader ? rows.slice(1) : rows;
  const ncol = Math.max(...rows.map((r) => r.length));
  const firstIsX = kind === "xy" || kind === "survival";
  // a first column headed "Row label", "Subject"… holds row labels (also how Finch exports tables with numeric titles)
  const firstIsLabel = kind === "grouped" || kind === "contingency" || (!firstIsX && ncol > 1 && hasHeader && LABEL_HEAD.test((header[0] ?? "").trim()));
  const labelThenX = firstIsX && ncol > 2 && hasHeader && LABEL_HEAD.test((header[0] ?? "").trim());
  const off = (firstIsLabel || labelThenX ? 1 : 0) + (firstIsX ? 1 : 0);
  const xCol = firstIsX ? off - 1 : -1;
  const dataCols = ncol - off;
  const reps = kind === "xy" || kind === "grouped" || kind === "nested" ? Math.max(1, replicates) : 1;
  const nds = Math.max(1, Math.ceil(dataCols / reps));
  const t = newTable(kind, { name, datasets: nds, rows: body.length, replicates: reps });
  t.nRows = body.length;
  const ignored: TableContent["ignored"] = { count: 0 };
  const bodyStart = hasHeader ? 1 : 0;
  const marks: string[] = [];
  const read = (s: string | undefined, r: number, col: string, c: number, key: string): number | null => {
    const v = n(s ?? "");
    if (v == null && text(s)) {
      if (!ignored.count) ignored.example = `“${(s ?? "").trim()}” (${col || "a column"}, row ${r + 1})`;
      ignored.count++;
      opts.onIgnored?.(r + bodyStart, c);
    }
    if (v != null && splitExcludedMark(s ?? "").excluded) marks.push(key);
    return v;
  };
  if (firstIsX) {
    t.x = body.map((r, i) => read(r[xCol], i, header[xCol] ?? "X", xCol, `-1:0:${i}`));
    if (header[xCol]) t.xTitle = header[xCol];
  }
  if (firstIsLabel || labelThenX) t.rowTitles = body.map((r) => r[0] ?? "");
  else t.rowTitles = new Array(body.length).fill("");
  for (let d = 0; d < nds; d++) {
    const ds = t.datasets[d];
    const titleCell = header[off + d * reps];
    if (titleCell) ds.title = titleCell;
    if (kind === "multivar") {
      // Text categories (e.g. "F"/"M", "yes"/"no") are coded 0, 1, 2… and the codes noted in the title.
      const raw = body.map((r) => (r[off + d] ?? "").trim());
      const words = raw.filter((v) => text(v));
      const levels = [...new Set(words)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (words.length && levels.length <= 12 && raw.every((v) => n(v) === null)) {
        ds.values = [raw.map((v) => (v === "" || cn(v) === null ? null : levels.indexOf(v)))];
        ds.title = `${ds.title} (${levels.map((l, i) => `${i}=${l}`).join(", ")})`;
        continue;
      }
    }
    ds.values = Array.from({ length: subcolumnCount(t) }, (_, s) => body.map((r, i) => read(r[off + d * reps + s], i, header[off + d * reps + s] ?? "", off + d * reps + s, `${d}:${s}:${i}`)));
  }
  t.excluded = marks;
  normalizeShape(t);
  return { table: t, ignored, note: ignoredText(ignored) };
}

/**
 * Build a data table from imported rows. The first row is treated as headers if it has text in it.
 * Cells with text where a number belongs are left blank and reported in a toast; use importRowsToTable
 * to get the count instead.
 */
export function rowsToTable(rows: string[][], kind: TableKind, name: string, replicates = 1): DataTable {
  const r = importRowsToTable(rows, kind, name, replicates);
  if (r.note && typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent !== "undefined")
    window.dispatchEvent(new CustomEvent("op-toast", { detail: `Imported “${name}”: ${r.note}` }));
  return r.table;
}

/** Export a data table as a 2-D array of strings (header row included), in the CSV template layout. */
export function tableToRows(t: DataTable): string[][] {
  return tableCsvRows(t);
}

/** CSV text; a field is quoted when it holds a delimiter (, ; tab), a quote, a line break or leading / trailing spaces. */
export function rowsToCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[",;\t\r\n]|^\s|\s$/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n");
}

/**
 * Excel workbook from rows (heading row first). Cells become numbers only when they are a number written
 * the plain way ("2.5", "-3", "1e-7"), never in the heading row or the first `textColumns` columns, so
 * labels like "007" or "1e3" stay text.
 */
export function rowsToXlsx(rows: string[][], sheet: string, opts: { textColumns?: number } = {}): Uint8Array {
  const tc = opts.textColumns ?? 0;
  const asNumber = (c: string) => {
    if (c.trim() !== c || c === "") return null;
    const v = Number(c);
    return Number.isFinite(v) && String(v) === c ? v : null;
  };
  const ws = XLSX.utils.aoa_to_sheet(rows.map((r, i) => r.map((c, j) => (i === 0 || j < tc ? c : asNumber(c) ?? c))));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31).replace(/[\\/?*[\]:]/g, "_") || "Sheet1");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
