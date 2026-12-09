/**
 * The mistake checker: common slips in analysis and reporting, found by looking over the whole
 * project (data tables, analyses and graphs) every time it changes.
 *
 * Each finding names what it is about (so the app can jump there), explains the problem in plain
 * words, and may offer a one-click fix. Findings the user dismisses are remembered in the project
 * (`project.dismissedChecks`, by finding id).
 */
import type { AnalysisSpec, DataTable, GraphSpec, Project, Selection } from "../types";
import { clean } from "../stats";
import { columnValues, groupedCells, isSummaryMode, usable, usedRows } from "./tableData";
import { subcolumnCount } from "./factory";
import { all, dsHasValues, dsTitle } from "./analysisKit";
import { uid } from "./ids";

export interface Finding {
  /** Stable id: rule plus the object it is about (used to dismiss it). */
  id: string;
  /** "warning": probably wrong; "tip": worth checking or reporting. */
  level: "warning" | "tip";
  title: string;
  detail: string;
  target: Selection;
  /** One-click fix, applied to a draft of the project. */
  fix?: { label: string; apply: (draft: Project) => void };
}

const PAIRED_WORDS = /\b(before|after|pre|post|baseline|follow[- ]?up|left|right|untreated|treated|day ?0|week ?0|time ?0|t0)\b/i;
const TIME_WORDS = /\b(day|days|week|weeks|wk|hour|hours|hr|h|min|minutes?|month|months|visit|time|baseline|t\d+|d\d+)\b|\d+\s*(h|hr|min|d|wk|mo)\b/i;

function nOf(t: DataTable, i: number): number {
  return clean(columnValues(t, i)).length;
}

function dsListOf(a: AnalysisSpec, t: DataTable): number[] {
  return (a.options.datasets ?? all(t)).filter((i) => i < t.datasets.length && dsHasValues(t, i));
}

/** Rows where two columns both have a value. */
function pairedRows(t: DataTable, a: number, b: number): number {
  const ca = columnValues(t, a);
  const cb = columnValues(t, b);
  let n = 0;
  for (let r = 0; r < Math.min(ca.length, cb.length); r++) if (ca[r] != null && cb[r] != null) n++;
  return n;
}

const hasRowTitles = (t: DataTable) => t.rowTitles.slice(0, usedRows(t)).filter((s) => s && s.trim()).length >= 2;

/** Every finding for a project, dismissed ones included (filter with `activeFindings`). */
export function findMistakes(p: Project): Finding[] {
  const out: Finding[] = [];
  const tableOf = (id: string) => p.tables.find((t) => t.id === id);
  const at = (a: AnalysisSpec): Selection => ({ type: "analysis", id: a.id });

  for (const a of p.analyses) {
    const t = tableOf(a.tableId);
    if (!t) continue;
    const o = a.options;
    const summary = isSummaryMode(t);

    // ---- paired data analyzed as independent groups
    if ((a.type === "ttest" && !o.paired) || a.type === "mannwhitney") {
      const ia = o.a ?? 0;
      const ib = o.b ?? 1;
      if (!summary && ia < t.datasets.length && ib < t.datasets.length) {
        const na = nOf(t, ia);
        const nb = nOf(t, ib);
        const titles = `${dsTitle(t, ia)} ${dsTitle(t, ib)}`;
        const looksPaired = na === nb && na >= 3 && pairedRows(t, ia, ib) === na && (PAIRED_WORDS.test(titles) || hasRowTitles(t));
        if (looksPaired)
          out.push({
            id: `paired:${a.id}`,
            level: "warning",
            title: "These look like paired measurements",
            detail: `"${dsTitle(t, ia)}" and "${dsTitle(t, ib)}" have the same number of values${hasRowTitles(t) ? " and named rows" : ""}. If each row is the same subject measured twice, a paired test is the right one and is usually more powerful. The ${a.type === "ttest" ? "unpaired t test" : "Mann-Whitney test"} treats the two columns as different subjects.`,
            target: at(a),
            fix: {
              label: a.type === "ttest" ? "Use a paired t test" : "Use the Wilcoxon matched-pairs test",
              apply: (d) => {
                const x = d.analyses.find((y) => y.id === a.id);
                if (!x) return;
                if (x.type === "ttest") x.options.paired = true;
                else x.type = "wilcoxon";
              },
            },
          });
      }
    }

    // ---- the same subjects over time analyzed as independent groups
    if (a.type === "oneway" && !summary) {
      const list = dsListOf(a, t);
      const ns = list.map((i) => nOf(t, i));
      const timeTitles = list.filter((i) => TIME_WORDS.test(dsTitle(t, i))).length >= Math.max(2, list.length - 1);
      const complete = list.length >= 3 && ns.every((n) => n === ns[0]) && ns[0] >= 3 && list.every((i) => pairedRows(t, list[0], i) === ns[0]);
      if (complete && (timeTitles || hasRowTitles(t)))
        out.push({
          id: `rm1:${a.id}`,
          level: "warning",
          title: "Are these the same subjects measured repeatedly?",
          detail: `Every column has ${ns[0]} values in the same rows${timeTitles ? " and the columns look like time points" : ""}. If each row is one subject, ordinary one-way ANOVA counts them as different subjects; repeated-measures ANOVA accounts for the pairing.`,
          target: at(a),
          fix: { label: "Use repeated-measures ANOVA", apply: (d) => void (d.analyses.find((y) => y.id === a.id)!.type = "rmanova") },
        });
    }
    if (a.type === "twoway" && !o.repeated && !summary && t.kind === "grouped" && subcolumnCount(t) >= 2) {
      const list = dsListOf(a, t);
      const rows = Array.from({ length: usedRows(t) }, (_, r) => r).filter((r) => list.some((i) => usable(t, i, 0, r) != null));
      const timeRows = rows.filter((r) => TIME_WORDS.test(t.rowTitles[r] ?? "")).length >= Math.max(2, rows.length - 1);
      // each replicate subcolumn has a value in (nearly) every row: it could be one subject followed over time
      const followed = list.every((i) => Array.from({ length: subcolumnCount(t) }, (_, s) => rows.filter((r) => usable(t, i, s, r) != null).length).filter((c) => c > 0).every((c) => c >= rows.length - 1));
      if (rows.length >= 3 && timeRows && followed)
        out.push({
          id: `rm2:${a.id}`,
          level: "warning",
          title: "Repeated measures over time?",
          detail: `The rows look like time points and each replicate subcolumn has a value at every time. If each subcolumn is one animal or person followed over time, its values are not independent: counting them as separate replicates overstates the evidence (pseudoreplication). Turn on repeated measures so each subcolumn is treated as one subject.`,
          target: at(a),
          fix: { label: "Turn on repeated measures", apply: (d) => void (d.analyses.find((y) => y.id === a.id)!.options.repeated = true) },
        });
    }

    // ---- uncorrected multiple comparisons
    const nGroups = ["oneway", "rmanova"].includes(a.type) ? dsListOf(a, t).length : 0;
    if (o.postHoc === "fisher" && (nGroups >= 3 || a.type === "twoway"))
      out.push({
        id: `lsd:${a.id}`,
        level: "warning",
        title: "Comparisons without correction",
        detail: "Fisher's LSD doesn't correct for making several comparisons, so the chance of at least one false positive grows with the number of comparisons. Use it only for a few comparisons planned in advance, and say so; otherwise choose Tukey, Holm-Šídák or Dunnett.",
        target: at(a),
        fix: { label: a.type === "twoway" ? "Use Šídák's correction" : "Use Tukey's test", apply: (d) => void (d.analyses.find((y) => y.id === a.id)!.options.postHoc = a.type === "twoway" ? "sidak" : "tukey") },
      });
    if (a.type === "kruskal" && o.dunnCorrection === "none" && dsListOf(a, t).length >= 3)
      out.push({
        id: `dunn:${a.id}`,
        level: "warning",
        title: "Dunn's comparisons without correction",
        detail: "The P values of Dunn's test are not adjusted for the number of comparisons.",
        target: at(a),
        fix: { label: "Use Holm-Šídák", apply: (d) => void (d.analyses.find((y) => y.id === a.id)!.options.dunnCorrection = "holmSidak") },
      });
    if (a.type === "multiplet" && o.fdr === "none" && groupedCells(t, [o.a ?? 0]).length >= 3)
      out.push({
        id: `mt:${a.id}`,
        level: "warning",
        title: "Many tests, no correction",
        detail: "Each row is tested separately and the P values are not corrected, so with many rows some will look significant by chance alone.",
        target: at(a),
        fix: { label: "Control the false discovery rate", apply: (d) => void (d.analyses.find((y) => y.id === a.id)!.options.fdr = "bky") },
      });

    // ---- normality tests on tiny samples
    if (a.type === "normality" && !summary) {
      const small = dsListOf(a, t).filter((i) => nOf(t, i) < 8);
      if (small.length)
        out.push({
          id: `normn:${a.id}`,
          level: "tip",
          title: "Too few values to judge normality",
          detail: `${small.map((i) => `${dsTitle(t, i)} (n = ${nOf(t, i)})`).join(", ")}: with fewer than about 8 values a normality test almost always "passes", so passing says little. Judge from what you know about this kind of measurement, or from a larger set of similar data.`,
          target: at(a),
        });
    }

    // ---- one-tailed P values
    if (o.tails === "greater" || o.tails === "less")
      out.push({
        id: `tail:${a.id}`,
        level: "tip",
        title: "One-tailed P value",
        detail: "A one-tailed test is only valid if the direction was decided before seeing the data, and the methods should say so. Most journals expect two-tailed P values.",
        target: at(a),
        fix: { label: "Use a two-tailed P value", apply: (d) => void (d.analyses.find((y) => y.id === a.id)!.options.tails = "two") },
      });
  }

  // ---- several two-group tests on one table
  for (const t of p.tables) {
    if (t.kind !== "column") continue;
    const tests = p.analyses.filter((a) => a.tableId === t.id && (a.type === "ttest" || a.type === "mannwhitney" || a.type === "wilcoxon"));
    const pairs = new Set(tests.map((a) => [a.options.a ?? 0, a.options.b ?? 1].sort().join("-")));
    if (pairs.size >= 2 && t.datasets.length >= 3)
      out.push({
        id: `multi:${t.id}`,
        level: "warning",
        title: "Several separate two-group tests on one table",
        detail: `"${t.name}" has ${pairs.size} different pairs of columns compared with separate tests. Each test adds a chance of a false positive. To compare three or more groups, use one analysis with corrected multiple comparisons (one-way ANOVA or Kruskal-Wallis).`,
        target: { type: "table", id: t.id },
      });
  }

  // ---- graphs
  for (const g of p.graphs) {
    const t = tableOf(g.tableId);
    if (!t) continue;
    const f = g.format;
    const usesErrorBars = g.kind === "bar" || g.kind === "scatter" || g.kind === "xy";
    if (f.errorBar === "sem" && usesErrorBars) {
      const text = [f.title, f.yAxis?.title, f.xAxis?.title, ...(g.annotations ?? []).map((x) => x.text)].join(" ").toLowerCase();
      if (!/\bsem\b|s\.e\.m|standard error|\bse\b/.test(text))
        out.push({
          id: `sem:${g.id}`,
          level: "tip",
          title: "Say that the error bars are SEM",
          detail: "Readers can't tell SEM bars from SD bars, and SEM bars look much smaller. State it (and n) on the graph or in its legend.",
          target: { type: "graph", id: g.id },
          fix: { label: "Add a note to the graph", apply: (d) => addNote(d.graphs.find((x) => x.id === g.id), `Mean ± SEM${nText(t)}`) },
        });
      const ns = columnNs(t);
      if (ns.length && Math.min(...ns) <= 3 && g.kind !== "scatter" && !f.showPoints)
        out.push({
          id: `semn:${g.id}`,
          level: "warning",
          title: "SEM bars with n ≤ 3",
          detail: "With three or fewer values, SEM bars are short and say little about the spread. Show the individual values, or use SD bars.",
          target: { type: "graph", id: g.id },
          fix: { label: "Show the individual values", apply: (d) => void (d.graphs.find((x) => x.id === g.id)!.format.showPoints = true) },
        });
    }
    if (g.kind === "bar" && !f.showPoints && t.kind === "column" && !isSummaryMode(t)) {
      const ns = columnNs(t);
      if (ns.length && Math.max(...ns) <= 12)
        out.push({
          id: `points:${g.id}`,
          level: "tip",
          title: "Show the data points",
          detail: "With small groups, a bar of the mean hides how many values there are and how they are spread. Many journals now ask for the individual points.",
          target: { type: "graph", id: g.id },
          fix: { label: "Show the individual values", apply: (d) => void (d.graphs.find((x) => x.id === g.id)!.format.showPoints = true) },
        });
    }
  }

  // ---- excluded values that analyses leave out
  for (const t of p.tables) {
    const n = t.excluded.filter((k) => !k.startsWith("-1:")).length;
    if (n && p.analyses.some((a) => a.tableId === t.id))
      out.push({
        id: `excl:${t.id}:${n}`,
        level: "tip",
        title: `${n} excluded value${n === 1 ? "" : "s"} in "${t.name}"`,
        detail: "Excluded values are left out of every analysis of this table. Report how many were excluded and why.",
        target: { type: "table", id: t.id },
      });
  }
  return out;
}

/** Findings that have not been dismissed. */
export function activeFindings(p: Project): Finding[] {
  const gone = new Set(p.dismissedChecks ?? []);
  return findMistakes(p).filter((f) => !gone.has(f.id));
}

function columnNs(t: DataTable): number[] {
  if (t.kind !== "column" || isSummaryMode(t)) return [];
  return t.datasets.map((_, i) => nOf(t, i)).filter((n) => n > 0);
}

function nText(t: DataTable): string {
  const ns = columnNs(t);
  if (!ns.length) return "";
  const lo = Math.min(...ns);
  const hi = Math.max(...ns);
  return lo === hi ? `, n = ${lo}` : `, n = ${lo}–${hi}`;
}

function addNote(g: GraphSpec | undefined, text: string) {
  if (!g) return;
  g.annotations ??= [];
  g.annotations.push({ id: uid("ann"), text, x: 4, y: 8, fontSize: Math.round(g.format.fontSize * 0.8), fontFamily: null, bold: false, italic: false, color: "#000000", rotate: 0, anchor: "start", box: false });
}
