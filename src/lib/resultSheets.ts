/**
 * Result sheets as plain grids: copying (tab-separated for Excel), CSV export, and noticing which values
 * changed since the user last looked at a sheet. No UI code here.
 */
import type { ResultSection, ResultSheet } from "./analyses";

/** One section as rows of cells (header row first for tables). */
export function sectionGrid(s: ResultSection): string[][] {
  if (s.table) return [s.table.headers.map(String), ...s.table.rows.map((r) => r.map((c) => String(c ?? "")))];
  return (s.rows ?? []).map(([k, v]) => [String(k ?? ""), String(v ?? "")]);
}

/** Tab-separated text (pastes into Excel / Numbers as cells). */
export const gridTsv = (g: string[][]) => g.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");

/** The whole sheet as CSV rows: title, subtitle, then each section with its title, cells, note and report sentence. */
export function sheetCsvRows(res: ResultSheet): string[][] {
  const out: string[][] = [[res.title]];
  if (res.subtitle) out.push([res.subtitle]);
  if (res.error) out.push([res.error]);
  if (res.warning) out.push([res.warning]);
  for (const s of res.sections) {
    out.push([]);
    out.push([s.title]);
    out.push(...sectionGrid(s));
    if (s.note) out.push([s.note]);
    if (s.reportSentence) out.push([`How to report: ${s.reportSentence}`]);
  }
  if (res.assumptions?.length) {
    out.push([], ["Assumptions", "Met?", "Detail"]);
    for (const a of res.assumptions) out.push([a.name, a.ok === true ? "yes" : a.ok === false ? "no" : "not checked", a.detail]);
  }
  return out;
}

/** A safe file name for a sheet ("Results: t test" → "Results- t test"). */
export function sheetFileName(name: string): string {
  return (name.replace(/[/\\:*?"<>|]+/g, "-").trim() || "results").slice(0, 120);
}

/** Cells ("section:row:col") whose text differs between two versions of a sheet; new cells count as changed. */
export function diffGrids(prev: string[][][], next: string[][][]): Set<string> {
  const out = new Set<string>();
  next.forEach((g, i) => g.forEach((row, r) => row.forEach((v, c) => prev[i]?.[r]?.[c] !== v && out.add(`${i}:${r}:${c}`))));
  return out;
}

/**
 * What each result sheet showed the last time it was on screen (kept in memory only: it is not part of the
 * project and not an undo step).
 */
const lastSeen = new Map<string, string[][][]>();

/**
 * Record that `analysisId` is now showing `grids`; returns the cells that changed since the sheet was last shown
 * (empty the first time, and when nothing changed).
 */
export function noteSheetViewed(analysisId: string, grids: string[][][]): Set<string> {
  const prev = lastSeen.get(analysisId);
  lastSeen.set(analysisId, grids);
  return prev ? diffGrids(prev, grids) : new Set();
}
