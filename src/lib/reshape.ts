/**
 * Long ("tidy") data: one row per measurement, with columns naming the group, subject, time… of each value.
 * `longToTable` reshapes such rows into a Finch table of any kind; `tableToLong` does the reverse, for
 * export to R and other packages. Pure functions: nothing here touches the store or the DOM.
 */
import type { Cell, DataTable, TableKind } from "../types";
import { newTable, subcolumnCount } from "./factory";
import { normalizeShape } from "./tableData";
import { cellNumber } from "./templates";

/** Which column (0-based index into the rows; -1 = not used) plays which role. */
export interface LongSpec {
  kind: TableKind;
  /** The measured value (column, grouped, xy, nested); the event indicator (survival); an optional count (contingency). */
  value: number;
  /** Group: becomes the data sets (columns) of the table. */
  group: number;
  /** Second factor: rows of a grouped table, outcomes of a contingency table. */
  factor2: number;
  /** Subject or ID: lines values up so repeated measures and paired tests see the same subject in one row (column) or subcolumn (grouped, xy). */
  subject: number;
  /** X (xy) or time (survival). */
  x: number;
}

export interface LongResult {
  table: DataTable;
  /** Plain-language notes about what was done (duplicates, unread values). */
  notes: string[];
}

export const LONG_KINDS: TableKind[] = ["column", "grouped", "xy", "survival", "contingency", "nested"];

/** The roles each table type uses, in the order they are asked for, with a label for each. */
export function longRoles(kind: TableKind): { role: keyof Omit<LongSpec, "kind">; label: string; required: boolean }[] {
  switch (kind) {
    case "column":
      return [
        { role: "value", label: "Values", required: true },
        { role: "group", label: "Group", required: true },
        { role: "subject", label: "Subject (paired / repeated)", required: false },
      ];
    case "grouped":
      return [
        { role: "value", label: "Values", required: true },
        { role: "group", label: "Column factor (groups)", required: true },
        { role: "factor2", label: "Row factor", required: true },
        { role: "subject", label: "Subject (repeated across rows)", required: false },
      ];
    case "xy":
      return [
        { role: "x", label: "X", required: true },
        { role: "value", label: "Y", required: true },
        { role: "group", label: "Data set", required: false },
        { role: "subject", label: "Replicate / subject", required: false },
      ];
    case "survival":
      return [
        { role: "x", label: "Time", required: true },
        { role: "value", label: "Event (1) / censored (0)", required: true },
        { role: "group", label: "Group", required: false },
        { role: "subject", label: "Subject (row titles)", required: false },
      ];
    case "contingency":
      return [
        { role: "factor2", label: "Outcome (rows)", required: true },
        { role: "group", label: "Group (columns)", required: true },
        { role: "value", label: "Count (blank = count rows)", required: false },
      ];
    case "nested":
      return [
        { role: "value", label: "Values", required: true },
        { role: "group", label: "Group", required: true },
        { role: "subject", label: "Subject (nested in group)", required: true },
      ];
    default:
      return [];
  }
}

const NAMES: Record<keyof Omit<LongSpec, "kind">, RegExp> = {
  subject: /^(subject|subj|id|animal|mouse|rat|patient|participant|donor|individual|case|replicate|rep|well|sample|plant|pair)(\s*(id|no|number|#))?$/i,
  group: /^(group|groups|treatment|treat|trt|condition|cond|genotype|strain|arm|drug|cohort|category|class|series|data ?set)$/i,
  factor2: /^(time|timepoint|time point|visit|day|days|week|weeks|hour|hours|period|phase|session|sex|gender|outcome|response|result|status|factor ?2|row|block|batch)$/i,
  x: /^(x|time|times|days?|hours?|minutes?|weeks?|months?|dose|conc|concentration|log ?dose|age|distance|follow[- ]?up)/i,
  value: /^(value|values|y|response|measurement|measure|result|score|level|count|counts|n|weight|volume|signal|od|absorbance|intensity|expression|conc)$/i,
};

const isNum = (s: string | undefined) => typeof cellNumber(s ?? "") === "number";
const isBlank = (s: string | undefined) => cellNumber(s ?? "") === null;

/** Share of the non-blank cells in a column that are numbers. */
function numericShare(body: string[][], c: number): number {
  let n = 0;
  let num = 0;
  for (const r of body) {
    if (isBlank(r[c])) continue;
    n++;
    if (isNum(r[c])) num++;
  }
  return n ? num / n : 0;
}

function distinct(body: string[][], c: number): number {
  return new Set(body.map((r) => (r[c] ?? "").trim()).filter((v) => v !== "")).size;
}

/**
 * Does this look like long data? A heading row, at least one text column with few distinct values that
 * repeat (a factor), and at least one numeric column.
 */
export function looksLong(rows: string[][]): boolean {
  if (rows.length < 5) return false;
  const body = rows.slice(1);
  const ncol = Math.max(...rows.map((r) => r.length));
  if (ncol < 2 || ncol > 12) return false;
  let factor = false;
  let numeric = false;
  for (let c = 0; c < ncol; c++) {
    const share = numericShare(body, c);
    const d = distinct(body, c);
    if (share < 0.5 && d >= 2 && d <= Math.max(3, body.length / 2)) factor = true;
    if (share > 0.9) numeric = true;
  }
  return factor && numeric;
}

/** A guess at the roles, from the headings first and then from the contents. */
export function guessLongSpec(rows: string[][], kind: TableKind): LongSpec {
  const header = (rows[0] ?? []).map((h) => (h ?? "").trim());
  const body = rows.slice(1);
  const ncol = Math.max(0, ...rows.map((r) => r.length));
  const spec: LongSpec = { kind, value: -1, group: -1, factor2: -1, subject: -1, x: -1 };
  const used = new Set<number>();
  const take = (role: keyof Omit<LongSpec, "kind">, pick: (c: number) => boolean) => {
    for (let c = 0; c < ncol; c++)
      if (!used.has(c) && pick(c)) {
        spec[role] = c;
        used.add(c);
        return;
      }
  };
  const roles = longRoles(kind).map((r) => r.role);
  // headings first: x and value before factor2 so "time" is X on an XY table and a row factor on a grouped one
  for (const role of ["subject", "x", "group", "factor2", "value"] as const) if (roles.includes(role)) take(role, (c) => NAMES[role].test(header[c] ?? ""));
  // then by contents
  const numericCols = Array.from({ length: ncol }, (_, c) => numericShare(body, c) > 0.9);
  const factorLike = (c: number) => distinct(body, c) >= 2 && distinct(body, c) <= Math.max(3, Math.ceil(body.length / 2));
  if (roles.includes("x") && spec.x < 0) take("x", (c) => numericCols[c]);
  if (roles.includes("group") && spec.group < 0 && longRoles(kind).find((r) => r.role === "group")?.required) take("group", (c) => !numericCols[c] && factorLike(c));
  if (roles.includes("factor2") && spec.factor2 < 0) take("factor2", (c) => factorLike(c) && (!numericCols[c] || distinct(body, c) <= 12));
  if (roles.includes("group") && spec.group < 0 && longRoles(kind).find((r) => r.role === "group")?.required) take("group", (c) => factorLike(c));
  if (roles.includes("value") && spec.value < 0 && kind !== "contingency") {
    // the last numeric column is usually the measurement
    for (let c = ncol - 1; c >= 0; c--)
      if (!used.has(c) && numericCols[c]) {
        spec.value = c;
        used.add(c);
        break;
      }
  }
  if (kind === "nested" && spec.subject < 0) take("subject", (c) => factorLike(c));
  return spec;
}

/** What is missing from the spec, in words (null = ready). */
export function longSpecProblem(spec: LongSpec, header: string[]): string | null {
  for (const r of longRoles(spec.kind)) if (r.required && spec[r.role] < 0) return `Choose the column that holds “${r.label}”.`;
  const cols = longRoles(spec.kind)
    .map((r) => spec[r.role])
    .filter((c) => c >= 0);
  const dup = cols.find((c, i) => cols.indexOf(c) !== i);
  if (dup !== undefined) return `“${header[dup] || `Column ${dup + 1}`}” is chosen for two roles.`;
  return null;
}

/** Distinct levels in order of first appearance (numbers sorted when every level is a number). */
function levels(body: string[][], c: number, sortNumeric = true): string[] {
  const seen: string[] = [];
  const set = new Set<string>();
  for (const r of body) {
    const v = (r[c] ?? "").trim();
    if (v === "" || set.has(v)) continue;
    set.add(v);
    seen.push(v);
  }
  if (sortNumeric && seen.length && seen.every((v) => isNum(v))) seen.sort((a, b) => (cellNumber(a) as number) - (cellNumber(b) as number));
  return seen;
}

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const EVENT_YES = /^(yes|y|event|dead|death|died|deceased|true|relapse|relapsed|failure|failed|progressed|1)$/i;
const EVENT_NO = /^(no|n|censored|censor|alive|false|lost|lost to follow[- ]?up|withdrawn|0)$/i;

/** Reshape long rows (heading row first) into a table of the chosen kind. */
export function longToTable(rows: string[][], spec: LongSpec, name: string, opts: { number?: (s: string) => number | null | undefined } = {}): LongResult {
  const header = rows[0] ?? [];
  const body = rows.slice(1).filter((r) => r.some((c) => (c ?? "").trim() !== ""));
  const num = (s: string | undefined): number | null | undefined => (opts.number ? opts.number((s ?? "").trim()) : cellNumber(s ?? ""));
  const notes: string[] = [];
  let unread = 0;
  let unreadEx = "";
  const val = (r: string[], c: number, i: number): number | null => {
    const v = num(r[c]);
    if (v === undefined) {
      if (!unread) unreadEx = `“${(r[c] ?? "").trim()}” (row ${i + 2})`;
      unread++;
      return null;
    }
    return v;
  };
  const title = (c: number, fallback: string) => (c >= 0 && (header[c] ?? "").trim()) || fallback;
  const key = (r: string[], c: number) => (c >= 0 ? (r[c] ?? "").trim() : "");
  let skipped = 0; // rows without a group / factor level
  let dups = 0; // two values for the same place: kept as an extra replicate where possible, otherwise dropped
  let t: DataTable;

  switch (spec.kind) {
    case "column": {
      const groups = levels(body, spec.group, false);
      if (spec.subject >= 0) {
        const subjects = levels(body, spec.subject, false);
        t = newTable("column", { name, datasets: groups.length, rows: subjects.length });
        t.rowTitles = subjects.slice();
        body.forEach((r, i) => {
          const g = groups.indexOf(key(r, spec.group));
          const s = subjects.indexOf(key(r, spec.subject));
          if (g < 0 || s < 0) return void skipped++;
          const v = val(r, spec.value, i);
          if (v === null) return;
          if (t.datasets[g].values[0][s] != null) return void dups++;
          t.datasets[g].values[0][s] = v;
        });
        if (dups) notes.push(`${plural(dups, "subject")} had more than one value in the same group; only the first was kept.`);
      } else {
        const cols: Cell[][] = groups.map(() => []);
        body.forEach((r, i) => {
          const g = groups.indexOf(key(r, spec.group));
          if (g < 0) return void skipped++;
          const v = val(r, spec.value, i);
          if (v !== null) cols[g].push(v);
        });
        const n = Math.max(1, ...cols.map((c) => c.length));
        t = newTable("column", { name, datasets: groups.length, rows: n });
        cols.forEach((c, g) => (t.datasets[g].values[0] = Array.from({ length: n }, (_, k) => c[k] ?? null)));
      }
      groups.forEach((g, i) => (t.datasets[i].title = g));
      break;
    }
    case "grouped":
    case "xy":
    case "nested": {
      const xy = spec.kind === "xy";
      const nested = spec.kind === "nested";
      const groups = spec.group >= 0 ? levels(body, spec.group, false) : [title(spec.value, "Y")];
      // row levels: row factor (grouped), X values (xy); nested tables have one row per replicate measurement
      const rowLevels = xy ? levels(body, spec.x, true) : nested ? [] : levels(body, spec.factor2, false);
      // subjects within each group (their position gives the subcolumn)
      const subjectsIn: string[][] = groups.map(() => []);
      if (spec.subject >= 0)
        for (const r of body) {
          const g = spec.group >= 0 ? groups.indexOf(key(r, spec.group)) : 0;
          const s = key(r, spec.subject);
          if (g >= 0 && s !== "" && !subjectsIn[g].includes(s)) subjectsIn[g].push(s);
        }
      // cells[g][row] = values in order (one per subcolumn when there is no subject column)
      const cells = new Map<string, (number | null)[]>();
      const nestedRows: number[][] = groups.map(() => []); // nested: next replicate row per subject
      let badX = 0;
      body.forEach((r, i) => {
        const g = spec.group >= 0 ? groups.indexOf(key(r, spec.group)) : 0;
        if (g < 0) return void skipped++;
        let row: number;
        if (nested) row = 0;
        else if (xy) {
          const xv = num(r[spec.x]);
          if (typeof xv !== "number") return void badX++;
          row = rowLevels.indexOf(key(r, spec.x));
        } else row = rowLevels.indexOf(key(r, spec.factor2));
        if (row < 0) return void skipped++;
        const v = val(r, spec.value, i);
        if (v === null) return;
        if (spec.subject >= 0) {
          const s = subjectsIn[g].indexOf(key(r, spec.subject));
          if (s < 0) return void skipped++;
          if (nested) {
            const k = `${g}:${s}`;
            const list = cells.get(k) ?? [];
            list.push(v);
            cells.set(k, list);
            nestedRows[g][s] = list.length;
            return;
          }
          const k = `${g}:${row}`;
          const list = cells.get(k) ?? [];
          if (list[s] != null) return void dups++;
          list[s] = v;
          cells.set(k, list);
        } else {
          const k = `${g}:${row}`;
          const list = cells.get(k) ?? [];
          list.push(v);
          cells.set(k, list);
        }
      });
      if (badX) notes.push(`${plural(badX, "row")} without a numeric X ${badX === 1 ? "was" : "were"} left out.`);
      if (dups) notes.push(`${plural(dups, "subject")} had more than one value in the same place; only the first was kept.`);
      if (nested) {
        const nSub = Math.max(1, ...subjectsIn.map((s) => s.length));
        const nRows = Math.max(1, ...[...cells.values()].map((l) => l.length));
        t = newTable("nested", { name, datasets: groups.length, rows: nRows, replicates: nSub });
        groups.forEach((g, gi) => {
          t.datasets[gi].title = g;
          for (let s = 0; s < nSub; s++) {
            const list = cells.get(`${gi}:${s}`) ?? [];
            t.datasets[gi].values[s] = Array.from({ length: nRows }, (_, k) => list[k] ?? null);
          }
        });
        const named = subjectsIn.map((s, gi) => `${groups[gi]}: ${s.join(", ")}`).join("; ");
        notes.push(`Subjects (subcolumns, in order) — ${named}.`);
        break;
      }
      const nSub = Math.max(1, spec.subject >= 0 ? Math.max(...subjectsIn.map((s) => s.length)) : Math.max(0, ...[...cells.values()].map((l) => l.length)));
      t = newTable(spec.kind, { name, datasets: groups.length, rows: rowLevels.length, replicates: nSub });
      if (xy) {
        t.x = rowLevels.map((l) => cellNumber(l) as number);
        t.xTitle = title(spec.x, "X");
        t.rowTitles = new Array(rowLevels.length).fill("");
      } else t.rowTitles = rowLevels.slice();
      groups.forEach((g, gi) => {
        t.datasets[gi].title = g;
        for (let s = 0; s < nSub; s++) t.datasets[gi].values[s] = rowLevels.map((_, ri) => cells.get(`${gi}:${ri}`)?.[s] ?? null);
      });
      if (spec.subject >= 0 && spec.kind === "grouped") notes.push(`Each subcolumn is one subject followed across the rows (${subjectsIn.map((s, gi) => `${groups[gi]}: ${s.join(", ")}`).join("; ")}).`);
      break;
    }
    case "survival": {
      const groups = spec.group >= 0 ? levels(body, spec.group, false) : ["Group A"];
      const keep: { time: number; event: number; g: number; subj: string }[] = [];
      let badEvent = 0;
      body.forEach((r, i) => {
        const g = spec.group >= 0 ? groups.indexOf(key(r, spec.group)) : 0;
        if (g < 0) return void skipped++;
        const time = num(r[spec.x]);
        if (typeof time !== "number") {
          if (!isBlank(r[spec.x])) val(r, spec.x, i);
          return void skipped++;
        }
        const raw = key(r, spec.value);
        const n = num(raw);
        const event = typeof n === "number" ? (n === 0 ? 0 : n === 1 ? 1 : NaN) : EVENT_YES.test(raw) ? 1 : EVENT_NO.test(raw) ? 0 : NaN;
        if (!Number.isFinite(event)) return void badEvent++;
        keep.push({ time, event, g, subj: key(r, spec.subject) });
      });
      if (badEvent) notes.push(`${plural(badEvent, "row")} with an event code other than 1 / 0 (or yes / no, dead / censored…) ${badEvent === 1 ? "was" : "were"} left out.`);
      t = newTable("survival", { name, datasets: groups.length, rows: keep.length });
      t.xTitle = title(spec.x, "Time");
      t.x = keep.map((k) => k.time);
      t.rowTitles = keep.map((k) => k.subj);
      groups.forEach((g, gi) => {
        t.datasets[gi].title = g;
        t.datasets[gi].values[0] = keep.map((k) => (k.g === gi ? k.event : null));
      });
      break;
    }
    case "contingency": {
      const groups = levels(body, spec.group, false);
      const outcomes = levels(body, spec.factor2, false);
      t = newTable("contingency", { name, datasets: groups.length, rows: outcomes.length });
      t.rowTitles = outcomes.slice();
      const counts = groups.map(() => outcomes.map(() => 0));
      body.forEach((r, i) => {
        const g = groups.indexOf(key(r, spec.group));
        const o = outcomes.indexOf(key(r, spec.factor2));
        if (g < 0 || o < 0) return void skipped++;
        const c = spec.value >= 0 ? val(r, spec.value, i) : 1;
        if (c !== null) counts[g][o] += c;
      });
      groups.forEach((g, gi) => {
        t.datasets[gi].title = g;
        t.datasets[gi].values[0] = counts[gi].slice();
      });
      break;
    }
    default:
      throw new Error("This table type can't be built from long data; import it as it is instead.");
  }
  if (skipped) notes.push(`${plural(skipped, "row")} with a blank group, factor or subject ${skipped === 1 ? "was" : "were"} left out.`);
  if (unread) notes.unshift(`${plural(unread, "value")} with text where a number belongs ${unread === 1 ? "was" : "were"} left blank, e.g. ${unreadEx}.`);
  normalizeShape(t);
  return { table: t, notes };
}

/** Write a number the way R reads it. */
const numText = (v: number) => String(v);

/**
 * A table as long rows (heading row first): one row per value, with the group, row / X and subject of each.
 * Summary tables (mean, SD, N) give one row per group and row with the three numbers.
 */
export function tableToLong(t: DataTable): string[][] {
  const nSub = subcolumnCount(t);
  const out: string[][] = [];
  const excluded = new Set(t.excluded);
  const rowName = (r: number) => (t.rowTitles[r] ?? "").trim() || `Row ${r + 1}`;
  if (t.kind !== "multivar" && t.entryMode !== "replicates") {
    const [a, b] = t.entryMode === "meanSdN" ? ["Mean", "SD"] : ["Mean", "SEM"];
    const hasRows = t.kind === "grouped" || t.kind === "xy";
    out.push([...(t.kind === "xy" ? [t.xTitle || "X"] : hasRows ? ["Row"] : []), "Group", a, b, "N"]);
    t.datasets.forEach((d, di) => {
      for (let r = 0; r < t.nRows; r++) {
        const v = [0, 1, 2].map((s) => d.values[s]?.[r]);
        if (v.every((x) => x == null)) continue;
        const lead = t.kind === "xy" ? [t.x[r] == null ? "" : numText(t.x[r] as number)] : hasRows ? [rowName(r)] : [];
        out.push([...lead, d.title || `Group ${di + 1}`, ...v.map((x) => (x == null ? "" : numText(x)))]);
      }
    });
    return out;
  }
  switch (t.kind) {
    case "multivar": {
      out.push(t.datasets.map((d) => d.title));
      for (let r = 0; r < t.nRows; r++) {
        const row = t.datasets.map((d, di) => (d.values[0]?.[r] == null || excluded.has(`${di}:0:${r}`) ? "" : numText(d.values[0][r] as number)));
        if (row.some((c) => c !== "")) out.push(row);
      }
      return out;
    }
    case "contingency": {
      out.push(["Outcome", "Group", "Count"]);
      t.datasets.forEach((d, di) => {
        for (let r = 0; r < t.nRows; r++) {
          const v = d.values[0]?.[r];
          if (v == null || excluded.has(`${di}:0:${r}`)) continue;
          out.push([rowName(r), d.title || `Group ${di + 1}`, numText(v)]);
        }
      });
      return out;
    }
    case "survival": {
      const subj = t.rowTitles.some((s) => (s ?? "").trim() !== "");
      out.push([...(subj ? ["Subject"] : []), t.xTitle || "Time", "Event", "Group"]);
      for (let r = 0; r < t.nRows; r++) {
        if (t.x[r] == null || excluded.has(`-1:0:${r}`)) continue;
        t.datasets.forEach((d, di) => {
          const v = d.values[0]?.[r];
          if (v == null || excluded.has(`${di}:0:${r}`)) return;
          out.push([...(subj ? [t.rowTitles[r] ?? ""] : []), numText(t.x[r] as number), numText(v), d.title || `Group ${di + 1}`]);
        });
      }
      return out;
    }
    case "column": {
      const subj = t.rowTitles.some((s) => (s ?? "").trim() !== "");
      out.push(["Subject", "Group", "Value"]);
      t.datasets.forEach((d, di) => {
        for (let r = 0; r < t.nRows; r++) {
          const v = d.values[0]?.[r];
          if (v == null || excluded.has(`${di}:0:${r}`)) continue;
          out.push([subj ? (t.rowTitles[r] ?? "").trim() || `${r + 1}` : `${r + 1}`, d.title || `Group ${di + 1}`, numText(v)]);
        }
      });
      return out;
    }
    case "nested": {
      out.push(["Group", "Subject", "Value"]);
      t.datasets.forEach((d, di) => {
        const g = d.title || `Group ${di + 1}`;
        for (let s = 0; s < nSub; s++)
          for (let r = 0; r < t.nRows; r++) {
            const v = d.values[s]?.[r];
            if (v == null || excluded.has(`${di}:${s}:${r}`)) continue;
            out.push([g, `${g} ${s + 1}`, numText(v)]);
          }
      });
      return out;
    }
    default: {
      // xy and grouped: subcolumn = replicate / subject (numbered within each data set)
      const xy = t.kind === "xy";
      out.push([xy ? t.xTitle || "X" : "Row", "Group", "Subject", "Value"]);
      t.datasets.forEach((d, di) => {
        const g = d.title || `Group ${di + 1}`;
        for (let r = 0; r < t.nRows; r++) {
          if (xy && (t.x[r] == null || excluded.has(`-1:0:${r}`))) continue;
          for (let s = 0; s < nSub; s++) {
            const v = d.values[s]?.[r];
            if (v == null || excluded.has(`${di}:${s}:${r}`)) continue;
            out.push([xy ? numText(t.x[r] as number) : rowName(r), g, `${g} ${s + 1}`, numText(v)]);
          }
        }
      });
      return out;
    }
  }
}
