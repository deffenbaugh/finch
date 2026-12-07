/**
 * Pure helpers for editing the data grid: filling, pasting one value into a range, find & replace,
 * jumping to the edge of the data, copying with headings and pasting a heading row.
 * Columns are numbered as in the grid: 0 = row titles, then the X column (XY / Survival), then every
 * subcolumn of every data set.
 */
import type { DataTable } from "../types";
import { letter, newDataSet, subcolumnCount } from "./factory";
import { exKey, normalizeShape } from "./tableData";
import { parseNumberLoose } from "./templates";

export type GridCol = { kind: "title" } | { kind: "x" } | { kind: "y"; ds: number; sub: number };

export function gridColumns(t: DataTable): GridCol[] {
  const cols: GridCol[] = [{ kind: "title" }];
  if (t.kind === "xy" || t.kind === "survival") cols.push({ kind: "x" });
  const nSub = subcolumnCount(t);
  t.datasets.forEach((_, ds) => {
    for (let sub = 0; sub < nSub; sub++) cols.push({ kind: "y", ds, sub });
  });
  return cols;
}

/** A value as the grid shows it. */
export function cellDisplay(v: number | null | undefined): string {
  return v == null ? "" : String(Number(v.toPrecision(12)));
}

function rawValue(t: DataTable, col: GridCol, r: number): number | null {
  if (col.kind === "x") return t.x[r] ?? null;
  if (col.kind === "y") return t.datasets[col.ds]?.values[col.sub]?.[r] ?? null;
  return null;
}

function hasContent(t: DataTable, col: GridCol | undefined, r: number): boolean {
  if (!col) return false;
  if (col.kind === "title") return !!(t.rowTitles[r] ?? "").trim();
  const k = col.kind === "x" ? exKey(-1, 0, r) : exKey(col.ds, col.sub, r);
  return rawValue(t, col, r) != null || !!t.formulas?.[k];
}

/**
 * Where ⌘-arrow goes from (r, c): like a spreadsheet, it jumps to the end of the run of filled cells, or,
 * from an empty cell or the end of a run, to the next filled cell; with nothing further, to the edge of
 * the data (last used row / column).
 */
export function edgeOfData(t: DataTable, r: number, c: number, dir: "up" | "down" | "left" | "right"): { r: number; c: number } {
  const cols = gridColumns(t);
  const lastRow = Math.max(0, t.nRows - 1);
  const lastCol = cols.length - 1;
  const dr = dir === "up" ? -1 : dir === "down" ? 1 : 0;
  const dc = dir === "left" ? -1 : dir === "right" ? 1 : 0;
  const inside = (rr: number, cc: number) => rr >= 0 && rr <= lastRow && cc >= 0 && cc <= lastCol;
  const filled = (rr: number, cc: number) => inside(rr, cc) && hasContent(t, cols[cc], rr);
  let rr = r;
  let cc = c;
  if (filled(rr, cc) && filled(rr + dr, cc + dc)) {
    while (filled(rr + dr, cc + dc)) {
      rr += dr;
      cc += dc;
    }
    return { r: rr, c: cc };
  }
  rr += dr;
  cc += dc;
  while (inside(rr, cc) && !filled(rr, cc)) {
    rr += dr;
    cc += dc;
  }
  if (inside(rr, cc)) return { r: rr, c: cc };
  // nothing further: the edge of the data
  return { r: dr ? (dr > 0 ? lastRow : 0) : r, c: dc ? (dc > 0 ? lastCol : 0) : c };
}

/** Position after Tab / ⇧Tab: wraps to the start of the next row (or end of the previous row). */
export function tabMove(r: number, c: number, back: boolean, nCols: number, firstCol = 0): { r: number; c: number } {
  if (!back) return c >= nCols - 1 ? { r: r + 1, c: firstCol } : { r, c: c + 1 };
  if (c <= firstCol) return r > 0 ? { r: r - 1, c: nCols - 1 } : { r, c };
  return { r, c: c - 1 };
}

/** A block for "fill right": every row of the selection repeats its leftmost cell. */
export function fillRightBlock(leftCells: string[], width: number): string[][] {
  return leftCells.map((v) => new Array(Math.max(0, width)).fill(v));
}

/**
 * The block to write when pasting: a single value pasted into a selection of several cells fills them all;
 * anything else is written as it is, from the top-left cell.
 */
export function pasteBlock(block: string[][], sel: { rows: number; cols: number }): string[][] {
  const single = block.length === 1 && block[0].length === 1;
  if (!single || (sel.rows <= 1 && sel.cols <= 1)) return block;
  return Array.from({ length: sel.rows }, () => new Array(sel.cols).fill(block[0][0]));
}

const MISSING = /^(na|n\/a|nan|null|none|missing|-|–|—|\.|#n\/a)$/i;

/** Text typed into a number cell that is not a number (and not a blank / NA marker or a formula). */
export function isRejectedNumber(text: string, decimalComma = false): boolean {
  const s = text.trim();
  if (s === "" || MISSING.test(s) || /^=/.test(s)) return false;
  return parseNumberLoose(s, { decimalComma }) === null;
}

/**
 * Does a pasted block start with a heading row? Yes when the first row has text that isn't a number in a
 * column whose other cells are (mostly) numbers, and there are at least two rows.
 */
export function detectHeaderRow(block: string[][]): boolean {
  if (block.length < 2) return false;
  const isNum = (s: string) => s.trim() === "" || MISSING.test(s.trim()) || parseNumberLoose(s) !== null || parseNumberLoose(s, { decimalComma: true }) !== null;
  const w = Math.max(...block.map((r) => r.length));
  let textHeads = 0;
  for (let c = 0; c < w; c++) {
    const head = (block[0][c] ?? "").trim();
    if (!head || isNum(head)) continue;
    const below = block.slice(1).map((r) => r[c] ?? "").filter((s) => s.trim() !== "");
    if (below.length && below.filter(isNum).length >= below.length * 0.8) textHeads++;
  }
  return textHeads > 0;
}

/**
 * Put a pasted heading row into the table as data-set titles (and the X title), starting at grid column c0.
 * Headings over row titles are ignored; data sets are added when the headings run past the last one.
 * For tables with replicates, a heading names the data set its first subcolumn belongs to.
 */
export function applyHeadingRow(t: DataTable, c0: number, heads: string[]): void {
  const nSub = subcolumnCount(t);
  const base = gridColumns(t);
  const fy = base.findIndex((c) => c.kind === "y");
  heads.forEach((h, j) => {
    const c = c0 + j;
    const title = h.trim();
    if (!title) return;
    const col = base[c];
    if (col?.kind === "x") t.xTitle = title;
    if (col && col.kind !== "y") return;
    const ds = col ? col.ds : Math.floor((c - fy) / nSub);
    const sub = col ? col.sub : (c - fy) % nSub;
    if (ds < 0 || sub !== 0) return;
    while (t.datasets.length <= ds) t.datasets.push(newDataSet(`Data Set-${letter(t.datasets.length)}`, nSub, t.nRows));
    t.datasets[ds].title = title.replace(/\s*:\s*(Y\d+|\d+)$/i, "");
  });
  normalizeShape(t);
}

/** Text for the clipboard with a heading row (row-title heading, X title, data-set titles) and row titles. */
export function copyWithHeadings(t: DataTable, sel: { rMin: number; rMax: number; cMin: number; cMax: number }, text: (r: number, c: number) => string): string {
  const cols = gridColumns(t);
  const nSub = subcolumnCount(t);
  const withTitles = sel.cMin > 0; // the row titles are copied too, as the first column
  const head: string[] = withTitles ? [t.kind === "grouped" ? "Row factor" : t.kind === "contingency" ? "Outcome" : "Row title"] : [];
  for (let c = sel.cMin; c <= sel.cMax; c++) {
    const cd = cols[c];
    if (!cd) head.push("");
    else if (cd.kind === "title") head.push(t.kind === "grouped" ? "Row factor" : t.kind === "contingency" ? "Outcome" : "Row title");
    else if (cd.kind === "x") head.push(t.xTitle || "X");
    else {
      const title = t.datasets[cd.ds]?.title ?? "";
      let suffix = "";
      if (t.entryMode !== "replicates") suffix = [":Mean", t.entryMode === "meanSdN" ? ":SD" : ":SEM", ":N"][cd.sub];
      else if (t.kind === "nested") suffix = `:${cd.sub + 1}`;
      else if (nSub > 1) suffix = `:Y${cd.sub + 1}`;
      head.push(title + suffix);
    }
  }
  const lines = [head.join("\t")];
  for (let r = sel.rMin; r <= sel.rMax; r++) {
    const cells: string[] = withTitles ? [t.rowTitles[r] ?? ""] : [];
    for (let c = sel.cMin; c <= sel.cMax; c++) cells.push(text(r, c));
    lines.push(cells.join("\t"));
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- find & replace

export interface FindOptions {
  matchCase: boolean;
  wholeCell: boolean;
  /** Where to look (all by default). */
  values?: boolean;
  titles?: boolean;
  rowLabels?: boolean;
}

export type FindHit =
  | { where: "value"; r: number; c: number; text: string }
  | { where: "rowLabel"; r: number; c: 0; text: string }
  | { where: "title"; ds: number; text: string }
  | { where: "xTitle"; text: string };

function matcher(query: string, o: FindOptions): RegExp | null {
  if (!query) return null;
  const esc = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(o.wholeCell ? `^${esc}$` : esc, o.matchCase ? "g" : "gi");
}

/** Every place in the table whose text matches (values as the grid shows them; formula cells are skipped). */
export function findInTable(t: DataTable, query: string, o: FindOptions): FindHit[] {
  const re = matcher(query, o);
  if (!re) return [];
  const test = (s: string) => {
    re.lastIndex = 0;
    return re.test(o.wholeCell ? s.trim() : s);
  };
  const hits: FindHit[] = [];
  if (o.titles !== false) {
    if ((t.kind === "xy" || t.kind === "survival") && test(t.xTitle)) hits.push({ where: "xTitle", text: t.xTitle });
    t.datasets.forEach((d, ds) => test(d.title) && hits.push({ where: "title", ds, text: d.title }));
  }
  const cols = gridColumns(t);
  for (let r = 0; r < t.nRows; r++) {
    if (o.rowLabels !== false && t.rowTitles[r] && test(t.rowTitles[r])) hits.push({ where: "rowLabel", r, c: 0, text: t.rowTitles[r] });
    if (o.values === false) continue;
    cols.forEach((cd, c) => {
      if (cd.kind === "title") return;
      const k = cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r);
      if (t.formulas?.[k]) return;
      const s = cellDisplay(rawValue(t, cd, r));
      if (s && test(s)) hits.push({ where: "value", r, c, text: s });
    });
  }
  return hits;
}

/**
 * Replace every match in the table (mutates it: call inside apply). A value is only changed when the result
 * is still a number (or empty); the others are counted in `skipped`.
 */
export function replaceInTable(t: DataTable, query: string, replacement: string, o: FindOptions): { replaced: number; skipped: number } {
  const re = matcher(query, o);
  if (!re) return { replaced: 0, skipped: 0 };
  const sub = (s: string) => {
    re.lastIndex = 0;
    return o.wholeCell ? replacement : s.replace(re, () => replacement);
  };
  let replaced = 0;
  let skipped = 0;
  const cols = gridColumns(t);
  for (const h of findInTable(t, query, o)) {
    if (h.where === "xTitle") t.xTitle = sub(t.xTitle);
    else if (h.where === "title") t.datasets[h.ds].title = sub(t.datasets[h.ds].title);
    else if (h.where === "rowLabel") t.rowTitles[h.r] = sub(t.rowTitles[h.r]);
    else {
      const next = sub(h.text).trim();
      const v = next === "" ? null : parseNumberLoose(next);
      if (next !== "" && v === null) {
        skipped++;
        continue;
      }
      const cd = cols[h.c];
      if (cd.kind === "x") t.x[h.r] = v;
      else if (cd.kind === "y") t.datasets[cd.ds].values[cd.sub][h.r] = v;
    }
    replaced++;
  }
  return { replaced, skipped };
}
