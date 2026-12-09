/**
 * Plate-reader files: find the plates (6- to 384-well grids, or a "Well, Value" list) in an imported file,
 * describe which well holds what with a plate map, and build a data table from the two. Pure functions:
 * nothing here touches the store or the DOM.
 */
import type { DataTable } from "../types";
import { newTable } from "./factory";
import { normalizeShape } from "./tableData";
import { cellNumber } from "./templates";

/** A grid of cells as found in the file: cells[row][col] (row 0 = A, col 0 = 1). */
export interface PlateGrid {
  label: string;
  nRows: number;
  nCols: number;
  cells: string[][];
}

/** What one well holds. */
export interface WellInfo {
  group: string;
  /** Dose, concentration, time…: the X of an XY table. */
  x?: number | null;
  /** A blank well: its plate's blank mean is subtracted from the other wells when blank correction is on. */
  blank?: boolean;
}

export interface PlateMap {
  nRows: number;
  nCols: number;
  /** Keyed "A1", "H12"… */
  wells: Record<string, WellInfo>;
}

/** Standard plates: rows × columns. */
export const PLATE_FORMATS: [number, number][] = [
  [2, 3],
  [3, 4],
  [4, 6],
  [6, 8],
  [8, 12],
  [16, 24],
];

export const rowLetter = (r: number) => String.fromCharCode(65 + r);
export const wellName = (r: number, c: number) => `${rowLetter(r)}${c + 1}`;

/** "A1", "a01", "H 12" → [row, col] (0-based), or null. */
export function parseWell(s: string): [number, number] | null {
  const m = /^\s*([A-Pa-p])\s*0?(\d{1,2})\s*$/.exec(s);
  if (!m) return null;
  const c = Number(m[2]);
  if (c < 1 || c > 24) return null;
  return [m[1].toUpperCase().charCodeAt(0) - 65, c - 1];
}

/** Smallest standard plate that holds this many rows and columns. */
export function plateFormat(nRows: number, nCols: number): [number, number] {
  return PLATE_FORMATS.find(([r, c]) => r >= nRows && c >= nCols) ?? [Math.max(nRows, 16), Math.max(nCols, 24)];
}

/** Text of the nearest non-blank row above `i` (within a few rows), used as the plate's name. */
function labelAbove(rows: string[][], i: number, fallback: string): string {
  for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
    const t = (rows[k] ?? []).map((c) => (c ?? "").trim()).filter((c) => c !== "");
    if (t.length && t.length <= 3 && !t.every((c) => /^\d+$/.test(c))) return t.join(" ").slice(0, 60);
  }
  return fallback;
}

/**
 * Plates in the file: grids with a heading row 1, 2, 3… and row letters A, B, C… down the left, and
 * "Well, Value…" lists (one plate per numeric column).
 */
export function findPlates(rows: string[][]): PlateGrid[] {
  const out: PlateGrid[] = [];
  const t = (r: number, c: number) => (rows[r]?.[c] ?? "").trim();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    for (let j = 1; j < row.length; j++) {
      if (t(i, j) !== "1") continue;
      let nCols = 0;
      while (nCols < 24 && t(i, j + nCols) === String(nCols + 1)) nCols++;
      if (nCols < 3) continue;
      let nRows = 0;
      while (nRows < 16 && t(i + 1 + nRows, j - 1).toUpperCase() === rowLetter(nRows)) nRows++;
      if (nRows < 2) continue;
      const cells = Array.from({ length: nRows }, (_, r) => Array.from({ length: nCols }, (_, c) => t(i + 1 + r, j + c)));
      const header = t(i, j - 1);
      out.push({ label: header && !/^(<>|well|row)$/i.test(header) ? header : labelAbove(rows, i, `Plate ${out.length + 1}`), nRows, nCols, cells });
      i += nRows; // the grid's rows hold no further plates
      break;
    }
  }
  if (out.length) return out;
  // "Well, Value" lists
  const head = rows[0] ?? [];
  const body = rows.slice(1);
  const wellCol = head.findIndex((_, c) => body.length >= 4 && body.filter((r) => parseWell(r[c] ?? "")).length >= body.length * 0.8);
  if (wellCol < 0) return out;
  const wells = body.map((r) => parseWell(r[wellCol] ?? ""));
  const maxR = Math.max(...wells.map((w) => (w ? w[0] : 0))) + 1;
  const maxC = Math.max(...wells.map((w) => (w ? w[1] : 0))) + 1;
  const [nRows, nCols] = plateFormat(maxR, maxC);
  head.forEach((h, c) => {
    if (c === wellCol) return;
    const vals = body.map((r) => r[c] ?? "");
    if (vals.filter((v) => typeof cellNumber(v) === "number").length < vals.filter((v) => v.trim() !== "").length * 0.8 || !vals.some((v) => v.trim() !== "")) return;
    const cells = Array.from({ length: nRows }, () => new Array<string>(nCols).fill(""));
    wells.forEach((w, k) => w && (cells[w[0]][w[1]] = (vals[k] ?? "").trim()));
    out.push({ label: (h ?? "").trim() || `Plate ${out.length + 1}`, nRows, nCols, cells });
  });
  return out;
}

/** Numbers of a plate (text and blank cells → null). */
export function plateValues(g: PlateGrid, number: (s: string) => number | null | undefined = cellNumber): (number | null)[][] {
  return g.cells.map((r) => r.map((s) => {
    const v = number(s);
    return typeof v === "number" ? v : null;
  }));
}

const BLANK_NAME = /^(blank|blk|bkg|background|buffer|media|medium|empty)$/i;

/** A plate map read from a grid of names (a layout file in the same shape as the plate): "blank" marks blank wells. */
export function mapFromGrid(g: PlateGrid): PlateMap {
  const wells: Record<string, WellInfo> = {};
  g.cells.forEach((r, ri) =>
    r.forEach((s, ci) => {
      if (!s) return;
      wells[wellName(ri, ci)] = BLANK_NAME.test(s) ? { group: "Blank", blank: true } : { group: s };
    }),
  );
  return { nRows: g.nRows, nCols: g.nCols, wells };
}

/** The plate map as a grid of names (to save as a layout file). */
export function mapToRows(m: PlateMap): string[][] {
  const out: string[][] = [["", ...Array.from({ length: m.nCols }, (_, c) => String(c + 1))]];
  for (let r = 0; r < m.nRows; r++) out.push([rowLetter(r), ...Array.from({ length: m.nCols }, (_, c) => m.wells[wellName(r, c)]?.group ?? "")]);
  return out;
}

/** Groups in the order of their first well (by rows, A1, A2…), blanks left out. */
export function mapGroups(m: PlateMap): string[] {
  const out: string[] = [];
  for (let r = 0; r < m.nRows; r++)
    for (let c = 0; c < m.nCols; c++) {
      const w = m.wells[wellName(r, c)];
      if (w && !w.blank && w.group && !out.includes(w.group)) out.push(w.group);
    }
  return out;
}

/** Wells along a selection, in reading order (by rows, or by columns). */
export function orderedWells(names: string[], byColumns: boolean): string[] {
  const parsed = names.map((n) => ({ n, w: parseWell(n)! })).filter((x) => x.w);
  parsed.sort((a, b) => (byColumns ? a.w[1] - b.w[1] || a.w[0] - b.w[0] : a.w[0] - b.w[0] || a.w[1] - b.w[1]));
  return parsed.map((x) => x.n);
}

/**
 * X values for a dilution series over the selected wells: the first row (or column) of the selection gets
 * `start`, the next start × factor, and so on; wells in the same row (column) share a value.
 */
export function dilutionSeries(names: string[], start: number, factor: number, along: "columns" | "rows"): Record<string, number> {
  const ws = names.map((n) => parseWell(n)).filter((w): w is [number, number] => !!w);
  const steps = [...new Set(ws.map((w) => (along === "columns" ? w[1] : w[0])))].sort((a, b) => a - b);
  const out: Record<string, number> = {};
  ws.forEach((w) => {
    const k = steps.indexOf(along === "columns" ? w[1] : w[0]);
    out[wellName(w[0], w[1])] = Number((start * Math.pow(factor, k)).toPrecision(12));
  });
  return out;
}

export interface PlateTableOptions {
  /** column: one column per group. xy: X from the map, one data set per group. grouped: one row per plate (e.g. repeated reads). */
  kind: "column" | "xy" | "grouped";
  /** Subtract the mean of each plate's blank wells. */
  blankCorrect: boolean;
  name: string;
}

export interface PlateTableResult {
  table: DataTable;
  notes: string[];
}

/** Build a data table from one or more plates and a plate map. */
export function plateToTable(plates: (number | null)[][][], plateLabels: string[], map: PlateMap, o: PlateTableOptions): PlateTableResult {
  const notes: string[] = [];
  const groups = mapGroups(map);
  if (!groups.length) throw new Error("Give at least one well a group in the plate map.");
  if (!plates.length) throw new Error("Choose at least one plate.");
  // wells of each group in reading order
  const wellsOf = groups.map(() => [] as [number, number][]);
  for (let r = 0; r < map.nRows; r++)
    for (let c = 0; c < map.nCols; c++) {
      const w = map.wells[wellName(r, c)];
      if (w && !w.blank) wellsOf[groups.indexOf(w.group)]?.push([r, c]);
    }
  const blanks: [number, number][] = [];
  for (const [k, w] of Object.entries(map.wells)) if (w.blank) blanks.push(parseWell(k)!);
  const offset = plates.map((p, pi) => {
    if (!o.blankCorrect) return 0;
    const v = blanks.map(([r, c]) => p[r]?.[c]).filter((x): x is number => x != null);
    if (!v.length) {
      notes.push(`${plateLabels[pi]} has no blank wells with a value, so nothing was subtracted.`);
      return 0;
    }
    return v.reduce((a, b) => a + b, 0) / v.length;
  });
  if (o.blankCorrect && blanks.length && offset.some((x) => x)) notes.push(`The mean of the ${blanks.length} blank well${blanks.length === 1 ? "" : "s"} was subtracted${plates.length > 1 ? " on each plate" : ""} (${offset.map((x) => fmtNum(x)).join(", ")}).`);
  const read = (pi: number, [r, c]: [number, number]): number | null => {
    const v = plates[pi][r]?.[c];
    return v == null ? null : Number((v - offset[pi]).toPrecision(12));
  };
  let t: DataTable;
  if (o.kind === "column") {
    // one plate: wells in rows; several plates: each plate's wells follow the previous plate's
    const cols = wellsOf.map((ws) => plates.flatMap((_, pi) => ws.map((w) => read(pi, w))));
    const n = Math.max(1, ...cols.map((c) => c.length));
    t = newTable("column", { name: o.name, datasets: groups.length, rows: n });
    cols.forEach((c, g) => (t.datasets[g].values[0] = Array.from({ length: n }, (_, k) => c[k] ?? null)));
    if (plates.length > 1) notes.push(`Values from ${plates.length} plates are stacked in each column (${plateLabels.join(", ")}).`);
  } else if (o.kind === "grouped") {
    const reps = Math.max(1, ...wellsOf.map((ws) => ws.length));
    t = newTable("grouped", { name: o.name, datasets: groups.length, rows: plates.length, replicates: reps });
    t.rowTitles = plateLabels.slice();
    wellsOf.forEach((ws, g) => {
      for (let s = 0; s < reps; s++) t.datasets[g].values[s] = plates.map((_, pi) => (ws[s] ? read(pi, ws[s]) : null));
    });
    notes.push("Each subcolumn is one well followed across the plates.");
  } else {
    const missingX = wellsOf.flat().filter(([r, c]) => map.wells[wellName(r, c)]?.x == null).length;
    if (missingX) notes.push(`${missingX} well${missingX === 1 ? " has" : "s have"} a group but no X value and ${missingX === 1 ? "was" : "were"} left out.`);
    const xs = [...new Set(wellsOf.flat().map(([r, c]) => map.wells[wellName(r, c)]?.x).filter((x): x is number => x != null))].sort((a, b) => a - b);
    if (!xs.length) throw new Error("Give the wells X values (doses, concentrations…) for an XY table.");
    const cell = new Map<string, (number | null)[]>();
    wellsOf.forEach((ws, g) =>
      plates.forEach((_, pi) =>
        ws.forEach((w) => {
          const x = map.wells[wellName(...w)]?.x;
          if (x == null) return;
          const k = `${g}:${xs.indexOf(x)}`;
          const list = cell.get(k) ?? [];
          list.push(read(pi, w));
          cell.set(k, list);
        }),
      ),
    );
    const reps = Math.max(1, ...[...cell.values()].map((l) => l.length));
    t = newTable("xy", { name: o.name, datasets: groups.length, rows: xs.length, replicates: reps });
    t.x = xs.slice();
    t.xTitle = "X";
    t.rowTitles = new Array(xs.length).fill("");
    wellsOf.forEach((_, g) => {
      for (let s = 0; s < reps; s++) t.datasets[g].values[s] = xs.map((_, ri) => cell.get(`${g}:${ri}`)?.[s] ?? null);
    });
  }
  groups.forEach((g, i) => (t.datasets[i].title = g));
  normalizeShape(t);
  return { table: t, notes };
}

function fmtNum(x: number): string {
  return Number(x.toPrecision(4)).toString();
}
