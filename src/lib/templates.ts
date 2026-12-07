/**
 * Plain-CSV data templates and live links to CSV files.
 *
 * The CSV layout (also used by "Export data table as CSV"):
 *   - row 1 holds headings;
 *   - XY / Survival tables start with the X (time) column;
 *   - Grouped / Contingency tables (and any table with row titles) start with a row-label column;
 *   - each data set is one column, or several columns named "Title:Y1", "Title:Y2"… (replicates),
 *     "Title:1", "Title:2"… (nested subjects) or "Title:Mean", "Title:SD" (or ":SEM"), "Title:N".
 * Files with that layout can be linked to a table: Finch reloads the table whenever the file changes.
 */
import type { Cell, DataTable, EntryMode, TableKind } from "../types";
import { newDataSet, newTable, subcolumnCount, TABLE_KIND_LABEL } from "./factory";
import { normalizeShape, usedRows } from "./tableData";

export interface TableContent {
  xTitle?: string;
  x?: Cell[];
  rowTitles: string[];
  datasets: Array<{ title: string; values: Cell[][] }>;
  nRows: number;
  entryMode: EntryMode;
  replicates: number;
  /** Cells holding text where a number belongs (left blank), with one example for the message. */
  ignored: { count: number; example?: string };
}

const hasX = (k: TableKind) => k === "xy" || k === "survival";
const LABEL_HEADS = /^(row|rows|row label|row labels|row title|row titles|row factor|label|labels|subject|subjects|id|name|sample|samples|outcome|outcomes|category)(\s*\(.*\))?$/i;
const EVENT_NOTE = " (1 = event / 0 = censored)";
/** Ways people write "no value" in a spreadsheet; read as blank. */
const MISSING = /^(na|n\/a|nan|null|none|missing|-|–|—|\.|#n\/a)$/i;

/** Number in a CSV cell (blank / NA → null; accepts a decimal comma when there is no other separator). */
export function cellNumber(s: string): number | null | undefined {
  const t = s.trim();
  if (t === "" || MISSING.test(t)) return null;
  let v = Number(t);
  if (!Number.isFinite(v) && /^-?\d+,\d+$/.test(t)) v = Number(t.replace(",", "."));
  return Number.isFinite(v) ? v : undefined; // undefined = text
}

// ---------------------------------------------------------------- writing

/** Rows (heading row first) for a table, in the template layout. */
export function tableCsvRows(t: DataTable, opts: { blank?: boolean } = {}): string[][] {
  const n = opts.blank ? (t.kind === "grouped" || t.kind === "contingency" ? t.nRows : 0) : usedRows(t);
  const nSub = subcolumnCount(t);
  const label = t.kind === "grouped" || t.kind === "contingency" || (!opts.blank && t.rowTitles.slice(0, n).some((r) => r && r.trim()));
  const x = hasX(t.kind);
  const header: string[] = [];
  if (label) header.push(t.kind === "grouped" ? "Row factor" : t.kind === "contingency" ? "Outcome" : "Row label");
  if (x) header.push(t.xTitle || (t.kind === "survival" ? "Time" : "X"));
  t.datasets.forEach((d) => {
    for (let s = 0; s < nSub; s++) {
      let suffix = "";
      if (t.entryMode !== "replicates") suffix = [":Mean", t.entryMode === "meanSdN" ? ":SD" : ":SEM", ":N"][s];
      else if (t.kind === "nested") suffix = `:${s + 1}`;
      else if (nSub > 1) suffix = `:Y${s + 1}`;
      header.push(d.title + suffix + (t.kind === "survival" ? EVENT_NOTE : ""));
    }
  });
  const rows: string[][] = [header];
  for (let r = 0; r < n; r++) {
    const row: string[] = [];
    if (label) row.push(t.rowTitles[r] ?? "");
    if (x) row.push(opts.blank || t.x[r] == null ? "" : String(t.x[r]));
    t.datasets.forEach((d) => {
      for (let s = 0; s < nSub; s++) row.push(opts.blank || d.values[s]?.[r] == null ? "" : String(d.values[s][r]));
    });
    rows.push(row);
  }
  return rows;
}

/** A blank template for a new table of this kind. */
/**
 * Templates come with spare groups (and, for grouped tables, spare rows): anything left empty is ignored
 * when the file is read, and more can be added by copying a column or row.
 */
const TEMPLATE_SIZE: Record<TableKind, { datasets: number; rows?: number }> = {
  xy: { datasets: 4 },
  column: { datasets: 8 },
  grouped: { datasets: 6, rows: 8 },
  contingency: { datasets: 4, rows: 4 },
  survival: { datasets: 4 },
  nested: { datasets: 4 },
  multivar: { datasets: 8 },
};

export function templateRows(kind: TableKind, opts: { replicates?: number; entryMode?: EntryMode } = {}): string[][] {
  const t = newTable(kind, { replicates: opts.replicates, entryMode: opts.entryMode, ...TEMPLATE_SIZE[kind] });
  return tableCsvRows(t, { blank: true });
}

export function templateFileName(kind: TableKind) {
  return `Finch ${TABLE_KIND_LABEL[kind]} template.csv`;
}

// ---------------------------------------------------------------- reading

/**
 * Read rows in the template layout. Throws an Error with a readable message if they don't fit `kind`.
 *
 * Files may have more or fewer rows and columns than the template: every data set column with a
 * heading or values is read, and anything left completely empty is ignored, namely
 *   - data columns with no values (unused template groups, replicate or subject columns) and
 *   - rows with no values in any data column (unused template rows, even if they have a label).
 * Blank cells inside used rows and columns are kept, since they can mean something (survival
 * tables leave a subject's cell blank in groups it doesn't belong to). If nothing is filled in yet,
 * the headings are kept so a just-linked template still shows its layout.
 */
export function parseTableCsv(rowsIn: string[][], kind: TableKind): TableContent {
  const rows = rowsIn.map((r) => r.map((c) => c ?? ""));
  if (rows.length && rows[0].length) rows[0][0] = rows[0][0].replace(/^\uFEFF/, ""); // Excel's "CSV UTF-8" marker
  while (rows.length && rows[rows.length - 1].every((c) => c.trim() === "")) rows.pop();
  if (!rows.length) throw new Error("The file is empty.");
  const ncol = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...new Array(Math.max(0, ncol - r.length)).fill("")];
  const firstIsHeader = rows[0].some((c) => c.trim() !== "" && cellNumber(c) === undefined);
  const header = firstIsHeader ? pad(rows[0]) : new Array(ncol).fill("");
  let body = (firstIsHeader ? rows.slice(1) : rows).map(pad);

  // leading columns: row labels, then X
  const textIn = (c: number) => body.some((r) => r[c].trim() !== "" && cellNumber(r[c]) === undefined);
  const labelFirst =
    kind === "grouped" || kind === "contingency" || (!hasX(kind) && ncol > 1 && (LABEL_HEADS.test(header[0].trim()) || (header[0].trim() === "" && firstIsHeader) || (kind !== "multivar" && textIn(0))));
  const labelCol = labelFirst ? 0 : -1;
  const xCol = hasX(kind) ? (labelFirst ? 1 : 0) : -1;
  const first = Math.max(labelCol, xCol) + 1;
  if (hasX(kind) && ncol - first < 1) throw new Error(`${TABLE_KIND_LABEL[kind]} tables need an X column followed by at least one data column.`);
  if (first >= ncol) throw new Error("No data columns were found.");

  // group data columns into data sets by their heading ("Title:Y2" → "Title")
  type Col = { c: number; base: string; sub: string };
  const cols: Col[] = [];
  for (let c = first; c < ncol; c++) {
    const h = header[c].trim().replace(/\s*\(1\s*=\s*event.*\)$/i, "");
    const m = h.match(/^(.*?)\s*:\s*(Y\d+|Mean|SD|SEM|N|\d+)$/i);
    cols.push(m ? { c, base: m[1].trim(), sub: m[2].toUpperCase() } : { c, base: h, sub: "" });
  }

  // ignore rows with nothing in any data column
  const filled = (v: string | undefined) => cellNumber(v ?? "") !== null;
  const rowUsed = (r: string[]) => cols.some((cd) => filled(r[cd.c]));
  const anyData = body.some(rowUsed);
  body = anyData ? body.filter(rowUsed) : body.filter((r) => r.some((v) => v.trim() !== ""));

  const rowTitles = labelCol >= 0 ? body.map((r) => r[labelCol].trim()) : new Array(body.length).fill("");
  const xTitle = xCol >= 0 ? header[xCol].trim() || undefined : undefined;
  const ignored: TableContent["ignored"] = { count: 0 };
  const where = (r: number, col: string) => `${col || "a column"}, ${rowTitles[r] ? `“${rowTitles[r]}”` : `row ${r + 1}`}`;
  const num = (v: string, r: number, col: string): Cell => {
    const n = cellNumber(v);
    if (n !== undefined) return n;
    if (!ignored.count) ignored.example = `“${v.trim()}” (${where(r, col)})`;
    ignored.count++;
    return null;
  };
  const x = xCol >= 0 ? body.map((r, i) => num(r[xCol], i, xTitle ?? "X")) : undefined;

  let groups: Col[][] = [];
  for (const cdef of cols) {
    const last = groups[groups.length - 1];
    if (last && cdef.sub && last[0].sub && last[0].base === cdef.base) last.push(cdef);
    else groups.push([cdef]);
  }
  const subs = new Set(cols.map((c) => c.sub));
  const entryMode: EntryMode = subs.has("MEAN") ? (subs.has("SEM") ? "meanSemN" : "meanSdN") : "replicates";
  if (entryMode !== "replicates" && !(kind === "xy" || kind === "column" || kind === "grouped")) throw new Error("Mean / SD / N columns can only be used in XY, Column and Grouped tables.");
  const oneSub = kind === "contingency" || kind === "survival" || kind === "column" || kind === "multivar";
  if (oneSub && entryMode === "replicates" && groups.some((g) => g.length > 1)) {
    // e.g. "A:Y1, A:Y2" in a column table: keep every column as its own data set
    groups = cols.map((cdef) => [cdef]);
  }
  // ignore data sets (and trailing replicate / subject columns) that are completely empty
  const colUsed = (cd: Col) => body.some((r) => filled(r[cd.c]));
  if (anyData) {
    groups = groups.filter((g) => g.some(colUsed));
    if (entryMode === "replicates") groups = groups.map((g) => g.slice(0, Math.max(...g.map((cd, i) => (colUsed(cd) ? i + 1 : 0)))));
  }
  if (!groups.length) throw new Error("No data columns were found.");
  const replicates = entryMode === "replicates" ? Math.max(1, ...groups.map((g) => g.length)) : 1;

  let unnamed = 0;
  const datasets = groups.map((g) => {
    const title = g[0].base || `${kind === "multivar" ? "Variable" : "Group"} ${String.fromCharCode(65 + (unnamed++ % 26))}`;
    let order = g;
    if (entryMode !== "replicates") {
      const rank = (s: string) => (s === "MEAN" ? 0 : s === "N" ? 2 : 1);
      order = [...g].sort((a, b) => rank(a.sub) - rank(b.sub));
    }
    if (kind === "multivar") {
      // text categories ("F"/"M") are coded 0, 1, 2… as on import
      const raw = body.map((r) => (r[g[0].c] ?? "").trim());
      const text = raw.filter((v) => cellNumber(v) === undefined);
      const levels = [...new Set(text)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (text.length && levels.length <= 12 && raw.every((v) => typeof cellNumber(v) !== "number")) {
        return { title: `${title} (${levels.map((l, k) => `${k}=${l}`).join(", ")})`, values: [raw.map((v) => (cellNumber(v) === null ? null : levels.indexOf(v)))] };
      }
    }
    const nSub = entryMode !== "replicates" ? 3 : replicates;
    const values: Cell[][] = Array.from({ length: nSub }, (_, s) => body.map((r, i) => (order[s] ? num(r[order[s].c], i, header[order[s].c].trim()) : null)));
    return { title, values };
  });
  return { xTitle, x, rowTitles, datasets, nRows: body.length, entryMode, replicates, ignored };
}

/**
 * Replace a table's data with parsed content, keeping its id and its data-set ids (so graphs keep their
 * styles). Data sets are matched by title first, so adding, removing or reordering columns in the file
 * doesn't hand one group's settings to another; an unmatched data set in the same position counts as renamed.
 * Returns, for each old data-set index, its new index (null if it is gone).
 */
export function applyTableContent(t: DataTable, c: TableContent): Array<number | null> {
  const n = Math.max(1, c.nRows);
  const old = t.datasets;
  const newTitles = new Set(c.datasets.map((d) => d.title));
  const used = new Set<number>();
  const picked = c.datasets.map((d, i) => {
    let j = old.findIndex((o, k) => !used.has(k) && o.title === d.title);
    if (j < 0 && i < old.length && !used.has(i) && !newTitles.has(old[i].title)) j = i;
    if (j >= 0) used.add(j);
    return j;
  });
  const oldToNew = old.map((_, k) => {
    const i = picked.indexOf(k);
    return i >= 0 ? i : null;
  });
  t.entryMode = c.entryMode;
  t.replicates = c.entryMode === "replicates" ? c.replicates : t.replicates;
  if (c.xTitle) t.xTitle = c.xTitle;
  t.x = c.x ? [...c.x] : new Array(n).fill(null);
  t.rowTitles = [...c.rowTitles];
  const nSub = subcolumnCount(t);
  t.datasets = c.datasets.map((d, i) => {
    const ds = picked[i] >= 0 ? old[picked[i]] : newDataSet(d.title, nSub, n);
    return { ...ds, title: d.title, values: Array.from({ length: nSub }, (_, s) => [...(d.values[s] ?? new Array(n).fill(null))]) };
  });
  t.nRows = n;
  t.formulas = {};
  t.excluded = t.excluded.flatMap((k) => {
    const [ds, sub, r] = k.split(":").map(Number);
    if (r >= n || sub >= nSub) return [];
    if (ds === -1) return [k];
    const nd = oldToNew[ds];
    return nd == null ? [] : [`${nd}:${sub}:${r}`];
  });
  normalizeShape(t);
  return oldToNew;
}

/** A display-friendly version of a file path (home folder shortened to ~). */
export function shortPath(path: string) {
  return path.replace(/^\/Users\/[^/]+/, "~");
}
