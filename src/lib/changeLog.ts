/**
 * Change history (audit trail): what was changed in the project and when, saved with the project file.
 * It is kept apart from undo: undoing a change adds an "Undo" entry instead of erasing the record. Edits are
 * compared in quiet moments (a burst of typing or a drag becomes one entry), so recording never slows editing.
 */
import { create } from "zustand";
import type { AnalysisSpec, Cell, ChangeEntry, DataTable, Project } from "../types";
import { letter, subcolumnCount } from "./factory";

export type { ChangeEntry };

/** Entries kept in a project (the oldest are dropped beyond this). */
export const LOG_LIMIT = 5000;
/** Cell changes listed in one entry. */
const DETAIL_LIMIT = 12;
const QUIET_MS = 600;

export const useChangeLog = create<{ entries: ChangeEntry[] }>(() => ({ entries: [] }));

export const changeLog = () => useChangeLog.getState().entries;

let base: Project | null = null;
let latest: Project | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function push(list: Omit<ChangeEntry, "time">[], time = Date.now(), prefix = "") {
  if (!list.length) return;
  const add = list.map((e) => ({ ...e, time, what: prefix + e.what }));
  const entries = [...useChangeLog.getState().entries, ...add];
  useChangeLog.setState({ entries: entries.length > LOG_LIMIT ? entries.slice(-LOG_LIMIT) : entries });
}

/** Record pending edits now (before saving, undoing or loading). */
export function flushChanges() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (base && latest && base !== latest) push(describeChanges(base, latest));
  base = latest = null;
}

/** Called by the store after every edit: `prev` is the project before it, `next` after. */
export function noteEdit(prev: Project, next: Project) {
  if (!base) base = prev;
  latest = next;
  if (timer) clearTimeout(timer);
  timer = setTimeout(flushChanges, QUIET_MS);
}

/** Called on undo / redo: the change is recorded with that prefix. */
export function noteUndo(from: Project, to: Project, redo: boolean) {
  flushChanges();
  push(describeChanges(from, to), Date.now(), redo ? "Redo: " : "Undo: ");
}

/** A project was opened (or a new one started): its own history becomes the log. */
export function resetLog(entries: ChangeEntry[] | undefined, opened?: string) {
  if (timer) clearTimeout(timer);
  timer = null;
  base = latest = null;
  useChangeLog.setState({ entries: (entries ?? []).slice(-LOG_LIMIT) });
  if (opened) push([{ kind: "project", what: opened }]);
}

// ---------------------------------------------------------------- describing a change

const num = (v: Cell | undefined) => (v == null ? "blank" : String(Number(v.toPrecision(10))));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/** Name of a cell as shown in the grid: data set letter, subcolumn (if any), row: "B:2 row 5". */
function cellName(t: DataTable, ds: number, sub: number, row: number) {
  const nSub = subcolumnCount(t);
  if (ds === -1) return `${t.kind === "survival" ? "time" : "X"} row ${row + 1}`;
  const label = (t.rowTitles[row] ?? "").trim();
  return `${letter(ds)}${nSub > 1 ? `:${sub + 1}` : ""} row ${row + 1}${label ? ` (${label})` : ""}`;
}

function tableChanges(a: DataTable, b: DataTable): Omit<ChangeEntry, "time">[] {
  const out: Omit<ChangeEntry, "time">[] = [];
  const name = `“${b.name}”`;
  if (a.name !== b.name) out.push({ kind: "data", what: `Renamed table “${a.name}” to ${name}` });
  if (a.kind !== b.kind || a.entryMode !== b.entryMode || a.replicates !== b.replicates) out.push({ kind: "data", what: `Changed the layout of ${name}` });
  if (b.derived || a.derived) {
    if (!same(a.derived?.steps, b.derived?.steps) || !!a.derived !== !!b.derived) out.push({ kind: "data", what: b.derived ? `Changed the calculation steps of ${name}` : `Made ${name} independent of its source` });
    if (b.derived) return out; // its values follow the source, whose edits are recorded there
  }
  // data sets added / removed / renamed (matched by id)
  const aIds = a.datasets.map((d) => d.id);
  const bIds = b.datasets.map((d) => d.id);
  const added = b.datasets.filter((d) => !aIds.includes(d.id));
  const removed = a.datasets.filter((d) => !bIds.includes(d.id));
  if (added.length) out.push({ kind: "data", what: `Added ${plural(added.length, "data set")} to ${name}: ${added.map((d) => d.title || "untitled").join(", ")}` });
  if (removed.length) out.push({ kind: "data", what: `Deleted ${plural(removed.length, "data set")} from ${name}: ${removed.map((d) => d.title || "untitled").join(", ")}` });
  const renamed = b.datasets.filter((d) => {
    const o = a.datasets.find((x) => x.id === d.id);
    return o && o.title !== d.title;
  });
  if (renamed.length) out.push({ kind: "data", what: `Renamed ${plural(renamed.length, "data set")} in ${name}`, details: renamed.map((d) => `“${a.datasets.find((x) => x.id === d.id)!.title}” → “${d.title}”`) });
  if (!same(a.rowTitles.slice(0, a.nRows), b.rowTitles.slice(0, b.nRows)) && a.nRows === b.nRows) out.push({ kind: "data", what: `Edited row titles in ${name}` });
  if (a.xTitle !== b.xTitle) out.push({ kind: "data", what: `Renamed the X column of ${name} to “${b.xTitle}”` });
  // values: data sets present before and after, compared cell by cell
  const details: string[] = [];
  let n = 0;
  const cell = (ds: number, sub: number, row: number, va: Cell | undefined, vb: Cell | undefined) => {
    if ((va ?? null) === (vb ?? null)) return;
    n++;
    if (details.length < DETAIL_LIMIT) details.push(`${cellName(b, ds, sub, row)}: ${num(va)} → ${num(vb)}`);
  };
  const rows = Math.max(a.nRows, b.nRows);
  if (a.nRows !== b.nRows) out.push({ kind: "data", what: `${b.nRows > a.nRows ? "Added" : "Deleted"} ${plural(Math.abs(b.nRows - a.nRows), "row")} in ${name}` });
  if (b.kind === "xy" || b.kind === "survival") for (let r = 0; r < rows; r++) cell(-1, 0, r, a.x[r], b.x[r]);
  b.datasets.forEach((d, di) => {
    const o = a.datasets.find((x) => x.id === d.id);
    if (!o) return;
    const nSub = Math.max(o.values.length, d.values.length);
    for (let s = 0; s < nSub; s++) for (let r = 0; r < rows; r++) cell(di, s, r, o.values[s]?.[r], d.values[s]?.[r]);
  });
  if (n) out.push({ kind: "data", what: `Changed ${plural(n, "value")} in ${name}`, details: n > details.length ? [...details, `…and ${n - details.length} more`] : details });
  // exclusions
  const value = (t: DataTable, k: string) => {
    const [ds, sub, row] = k.split(":").map(Number);
    return ds === -1 ? t.x[row] : t.datasets[ds]?.values[sub]?.[row];
  };
  const keyName = (k: string) => {
    const [ds, sub, row] = k.split(":").map(Number);
    return `${cellName(b, ds, sub, row)} (${num(value(b, k))})`;
  };
  const ex = b.excluded.filter((k) => !a.excluded.includes(k));
  const inc = a.excluded.filter((k) => !b.excluded.includes(k));
  if (ex.length) out.push({ kind: "data", what: `Excluded ${plural(ex.length, "value")} in ${name}`, details: ex.slice(0, DETAIL_LIMIT).map(keyName) });
  if (inc.length) out.push({ kind: "data", what: `Included ${plural(inc.length, "value")} again in ${name}`, details: inc.slice(0, DETAIL_LIMIT).map(keyName) });
  if (!same(a.formulas ?? {}, b.formulas ?? {})) {
    const fa = a.formulas ?? {};
    const fb = b.formulas ?? {};
    const keys = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => fa[k] !== fb[k]);
    out.push({ kind: "data", what: `Changed ${plural(keys.length, "formula")} in ${name}`, details: keys.slice(0, DETAIL_LIMIT).map((k) => `${keyName(k).replace(/ \(.*\)$/, "")}: ${fa[k] ?? "none"} → ${fb[k] ?? "none"}`) });
  }
  if (!!a.link !== !!b.link) out.push({ kind: "data", what: b.link ? `Linked ${name} to ${b.link.path.split("/").pop()}` : `Unlinked ${name} from its file` });
  return out;
}

function optionChanges(a: AnalysisSpec, b: AnalysisSpec): string[] {
  const keys = [...new Set([...Object.keys(a.options), ...Object.keys(b.options)])];
  const show = (v: unknown) => (v === undefined ? "default" : typeof v === "object" ? JSON.stringify(v) : String(v));
  return keys.filter((k) => !same((a.options as Record<string, unknown>)[k], (b.options as Record<string, unknown>)[k])).map((k) => `${k}: ${show((a.options as Record<string, unknown>)[k])} → ${show((b.options as Record<string, unknown>)[k])}`);
}

/** Plain-language list of what changed between two versions of a project. */
export function describeChanges(a: Project, b: Project): Omit<ChangeEntry, "time">[] {
  const out: Omit<ChangeEntry, "time">[] = [];
  if (a.name !== b.name) out.push({ kind: "project", what: `Renamed the project to “${b.name}”` });
  const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
  // tables
  const ta = byId(a.tables);
  const tb = byId(b.tables);
  for (const t of b.tables) {
    const o = ta.get(t.id);
    if (!o) out.push({ kind: "data", what: `Added table “${t.name}”${t.derived ? " (calculated)" : ""}` });
    else if (o !== t) out.push(...tableChanges(o, t));
  }
  for (const t of a.tables) if (!tb.has(t.id)) out.push({ kind: "data", what: `Deleted table “${t.name}”` });
  // analyses
  const aa = byId(a.analyses);
  const ab = byId(b.analyses);
  for (const x of b.analyses) {
    const o = aa.get(x.id);
    if (!o) out.push({ kind: "analysis", what: `Added analysis “${x.name}”` });
    else if (!same(o, x)) {
      const opts = optionChanges(o, x);
      if (o.name !== x.name) out.push({ kind: "analysis", what: `Renamed analysis “${o.name}” to “${x.name}”` });
      if (opts.length) out.push({ kind: "analysis", what: `Changed the options of “${x.name}”`, details: opts });
      if (o.tableId !== x.tableId) out.push({ kind: "analysis", what: `“${x.name}” now analyzes “${tb.get(x.tableId)?.name ?? "another table"}”` });
    }
  }
  for (const x of a.analyses) if (!ab.has(x.id)) out.push({ kind: "analysis", what: `Deleted analysis “${x.name}”` });
  // graphs, layouts, notes: what was added, deleted or edited
  const parts: [keyof Pick<Project, "graphs" | "layouts" | "infos">, ChangeEntry["kind"], string][] = [
    ["graphs", "graph", "graph"],
    ["layouts", "graph", "layout"],
    ["infos", "project", "note"],
  ];
  for (const [key, kind, noun] of parts) {
    const la = byId(a[key] as { id: string; name: string }[]);
    const lb = byId(b[key] as { id: string; name: string }[]);
    for (const x of b[key] as { id: string; name: string }[]) {
      const o = la.get(x.id);
      if (!o) out.push({ kind, what: `Added ${noun} “${x.name}”` });
      else if (o !== x && !same(o, x)) out.push({ kind, what: o.name !== x.name ? `Renamed ${noun} “${o.name}” to “${x.name}”` : `Edited ${noun} “${x.name}”` });
    }
    for (const x of a[key] as { id: string; name: string }[]) if (!lb.has(x.id)) out.push({ kind, what: `Deleted ${noun} “${x.name}”` });
  }
  return out;
}

/** The log as CSV rows (heading first): time (local, ISO-like), kind, what, details. */
export function logRows(entries: ChangeEntry[]): string[][] {
  const pad = (n: number) => String(n).padStart(2, "0");
  const when = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  return [["Time", "Kind", "Change", "Details"], ...entries.map((e) => [when(e.time), e.kind, e.what, (e.details ?? []).join("; ")])];
}
