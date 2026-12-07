/**
 * The whole project as one Excel workbook: one sheet per data table (in the CSV template layout, excluded
 * values marked with "*", so each sheet can be imported again), then one sheet per analysis with its
 * result sections as blocks of rows.
 */
import * as XLSX from "xlsx";
import type { Project } from "../types";
import { runAnalysis, type ResultSheet } from "./analyses";
import { tableCsvRows, tableHasLabelColumn } from "./templates";

/** Excel sheet names: at most 31 characters, none of \ / ? * [ ] :, unique (case-insensitive). */
export function sheetName(name: string, used: Set<string>): string {
  const base = (name.replace(/[\\/?*[\]:]/g, "_").replace(/^'+|'+$/g, "").trim() || "Sheet").slice(0, 31);
  let n = base;
  for (let i = 2; used.has(n.toLowerCase()); i++) {
    const suffix = ` (${i})`;
    n = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(n.toLowerCase());
  return n;
}

/** A cell value: plain numbers become numbers, everything else stays text. */
function asCell(c: string): string | number {
  if (c.trim() !== c || c === "") return c;
  const v = Number(c);
  return Number.isFinite(v) && String(v) === c ? v : c;
}

/** Rows for a result sheet: title, subtitle, then each section (title, key–value rows, table, note) with a blank row between. */
export function resultRows(r: ResultSheet): string[][] {
  const rows: string[][] = [[r.title], ...(r.subtitle ? [[r.subtitle]] : [])];
  if (r.error) rows.push([`Error: ${r.error}`]);
  if (r.warning) rows.push([`Note: ${r.warning}`]);
  for (const s of r.sections) {
    rows.push([]);
    rows.push([s.title]);
    for (const [k, v] of s.rows ?? []) rows.push([k, v]);
    if (s.table) {
      rows.push(s.table.headers);
      rows.push(...s.table.rows);
    }
    if (s.note) rows.push([s.note]);
  }
  return rows;
}

export function projectWorkbook(p: Project): Uint8Array {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const t of p.tables) {
    const rows = tableCsvRows(t);
    const tc = tableHasLabelColumn(t) ? 1 : 0;
    const ws = XLSX.utils.aoa_to_sheet(rows.map((r, i) => r.map((c, j) => (i === 0 || j < tc ? c : asCell(c)))));
    XLSX.utils.book_append_sheet(wb, ws, sheetName(t.name, used));
  }
  for (const a of p.analyses) {
    const t = p.tables.find((x) => x.id === a.tableId);
    if (!t) continue;
    let rows: string[][];
    try {
      rows = resultRows(runAnalysis(a, t));
    } catch (e) {
      rows = [[a.name], [`Error: ${(e as Error).message}`]];
    }
    const ws = XLSX.utils.aoa_to_sheet(rows.map((r) => r.map(asCell)));
    XLSX.utils.book_append_sheet(wb, ws, sheetName(a.name, used));
  }
  if (!wb.SheetNames.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["This project has no data tables."]]), "Finch");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
