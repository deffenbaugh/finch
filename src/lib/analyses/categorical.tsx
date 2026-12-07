/**
 * Analysis family: counts, diagnostics and survival.
 *
 * - New analyses (CATEGORICAL_ANALYSES): McNemar's test, binomial test / CI of a proportion,
 *   Mantel-Haenszel stratified 2×2 analysis, comparison of two ROC curves.
 * - Result sheets of the existing contingency, survival, Cox and ROC analyses (runContingency,
 *   runSurvival, runCox, runRoc), called from analyses.ts, plus their Analyze-dialog options
 *   (ContingencyOptions, SurvivalOptions, RocOptions).
 *
 * Built on the shared helpers in ../analysisKit (never import from ../analyses: that would be a cycle).
 */
import React from "react";
import type { AnalysisOptions, AnalysisSpec, DataTable } from "../../types";
import * as S from "../../stats";
import { columnValues, contingencyMatrix, usable, usedRows, isSummaryMode } from "../tableData";
import { letter } from "../factory";
import { dsHasValues, dsTitle, empty, fmt, fmtCI, formatP, mvRows, pairProblem, type AnalysisInfo, type AnalysisOptionsProps, type AssumptionCheck, type ResultSection, type ResultSheet } from "../analysisKit";
import type { ForestData, ForestRow } from "../../graph/forest";
import { Check, Field, Select, TextInput } from "../../components/common";

// ---------------------------------------------------------------- shared helpers

const levelOf = (o: AnalysisOptions) => (o.confidenceLevel && o.confidenceLevel > 0 && o.confidenceLevel < 1 ? o.confidenceLevel : 0.95);
const alphaOf = (o: AnalysisOptions) => (o.alpha && o.alpha > 0 && o.alpha < 1 ? o.alpha : 0.05);
/** "95%" for a level of 0.95. */
const pctText = (level: number) => `${fmt(100 * level, 3)}%`;
const ciHead = (level: number) => `${pctText(level)} CI`;
const zOf = (level: number) => S.normInv(1 - (1 - level) / 2);

/** "P = 0.0123", "P < 0.0001" for sentences. */
export function pText(p: number): string {
  const s = formatP(p);
  return s.startsWith("<") ? `P < ${s.slice(1)}` : s.startsWith(">") ? `P > ${s.slice(1)}` : `P = ${s}`;
}

function pRows(p: number, alpha: number): Array<[string, string]> {
  return [
    ["P value", formatP(p)],
    ["P value summary", S.stars(p)],
    [`Significant (alpha = ${fmt(alpha)})?`, !Number.isFinite(p) ? "— (can't be computed)" : p < alpha ? "Yes" : "No"],
  ];
}

const pct = (x: number, digits = 3) => `${fmt(100 * x, digits)}%`;
const fmtCIp = (ci: [number, number]) => `${fmt(100 * ci[0], 3)}% to ${fmt(100 * ci[1], 3)}%`;
const ratioCI = (est: number, ci: [number, number], level: number) => `${fmt(est, 3)} [${ciHead(level)} ${fmt(ci[0], 3)} to ${fmt(ci[1], 3)}]`;

/** Counts must be whole numbers ≥ 0: an error message for the first bad cell, or null. */
function countProblem(t: DataTable): string | null {
  for (let r = 0, n = usedRows(t); r < n; r++)
    for (let j = 0; j < t.datasets.length; j++) {
      const v = usable(t, j, 0, r);
      if (v != null && (v < 0 || !Number.isInteger(v))) return `Counts must be whole numbers of zero or more; ${dsTitle(t, j)}, ${t.rowTitles[r] || `row ${r + 1}`} contains ${fmt(v)}.`;
    }
  return null;
}

/** Contingency counts without all-zero rows and columns (they carry no information). */
function readCounts(t: DataTable) {
  const full = contingencyMatrix(t);
  const keepR = full.map((row, i) => (row.some((v) => v > 0) ? i : -1)).filter((i) => i >= 0);
  const keepC = t.datasets.map((_, j) => (full.some((row) => (row[j] ?? 0) > 0) ? j : -1)).filter((j) => j >= 0);
  const m = keepR.map((i) => keepC.map((j) => full[i][j]));
  return { m, keepR, keepC, colTitle: (k: number) => dsTitle(t, keepC[k]), rowTitle: (k: number) => t.rowTitles[keepR[k]] || `Row ${keepR[k] + 1}` };
}

/**
 * Survival subjects of one group: rows with a time ≥ 0 and an event code of 0 (censored) or 1 (event).
 * `skipped` counts rows that have both a time and a code but are not valid (other codes or negative time).
 */
function survivalGroup(t: DataTable, ds: number, nRows: number): { subjects: S.SurvivalSubject[]; skipped: number } {
  const subjects: S.SurvivalSubject[] = [];
  let skipped = 0;
  for (let r = 0; r < nRows; r++) {
    const time = usable(t, -1, 0, r);
    const code = usable(t, ds, 0, r);
    if (time == null || code == null) continue;
    if (time < 0 || (code !== 0 && code !== 1)) {
      skipped++;
      continue;
    }
    subjects.push({ time, event: code as 0 | 1 });
  }
  return { subjects, skipped };
}

function survivalSkippedNote(skipped: number): ResultSection | null {
  if (!skipped) return null;
  return { title: "Note", note: `${skipped} row${skipped === 1 ? " was" : "s were"} skipped (event code not 0 or 1, or negative time). Use 1 for an event and 0 for a censored subject.` };
}

/** Parse "1, 2.5; 10" into numbers (blank and text are ignored). */
export function parseNumberList(s: string | undefined): number[] {
  return (s ?? "")
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter((x) => x !== "")
    .map(Number)
    .filter((v) => Number.isFinite(v));
}

/** About `n` round times from 0 to max (0, 10, 20, …) for number-at-risk tables. */
export function niceTimes(max: number, n = 5): number[] {
  if (!(max > 0)) return [0];
  const raw = max / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = 0; v <= max + 1e-9 * max; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** The two-group orientation chosen in the options: reference group (column) and event outcome (row), as positions 0/1. */
function orientation(o: AnalysisOptions): { ref: 0 | 1; ev: 0 | 1 } {
  return { ref: o.refGroup === 0 ? 0 : 1, ev: o.eventOutcome === 1 ? 1 : 0 };
}

/** A 2×2 block of the grid (rows = outcomes, columns = groups) as groups × outcomes, comparison group first, event column first. */
function groupsByOutcome(m: number[][], ref: 0 | 1, ev: 0 | 1): S.Table2x2 {
  const transposed: S.Table2x2 = [
    [m[0][0], m[1][0]],
    [m[0][1], m[1][1]],
  ];
  return S.orient2x2(transposed, { referenceRow: ref, eventColumn: ev });
}

function nntText(n: S.NNTResult, cmp: string, ref: string): { value: string; ci: string } {
  if (n.type === "none") return { value: "∞ (no difference in risk)", ci: n.crossing ? `NNTH ${fmt(n.crossing.nnth, 3)} to ∞ to NNTB ${fmt(n.crossing.nntb, 3)}` : "—" };
  const tag = n.type === "benefit" ? "NNTB" : "NNTH";
  const value = `${fmt(n.value, 3)} (${tag}: ${n.type === "benefit" ? `fewer events with ${cmp} than ${ref}` : `more events with ${cmp} than ${ref}`})`;
  if (n.ci) return { value, ci: `${tag} ${fmt(n.ci[0], 3)} to ${fmt(n.ci[1], 3)}` };
  if (n.crossing) return { value, ci: `NNTH ${fmt(n.crossing.nnth, 3)} to ∞ to NNTB ${fmt(n.crossing.nntb, 3)}` };
  return { value, ci: "—" };
}

// ---------------------------------------------------------------- contingency (existing analysis)

export function runContingency(spec: AnalysisSpec, t: DataTable, label: string): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const alpha = alphaOf(o);
  const res = empty(label, `Data table: ${t.name}`);
  const bad = countProblem(t);
  if (bad) return empty(res.title, res.subtitle, bad);
  const { m, keepC, colTitle, rowTitle } = readCounts(t);
  if (m.length < 2 || (m[0]?.length ?? 0) < 2) return empty(res.title, res.subtitle, "Enter at least a 2×2 table of counts.");
  const is2x2 = m.length === 2 && m[0].length === 2;
  const test = o.test ?? "fisher";
  const N = m.flat().reduce((x, y) => x + y, 0);
  const ec = S.expectedCountCheck(m);
  const cs = S.chiSquare(m, { yates: test === "chi2yates" && is2x2 });
  const { ref, ev } = orientation(o);
  const cmp = (1 - ref) as 0 | 1;
  let mainP: number;
  let testText: string;

  if (test === "fisher") {
    res.title = "Fisher's exact test";
    if (is2x2) {
      // fisherExact wants groups in rows: risk of outcome 1 in group 1 vs. group 2
      const r = S.fisherExact([
        [m[0][0], m[1][0]],
        [m[0][1], m[1][1]],
      ]);
      mainP = r.p;
      testText = "Fisher's exact test";
      res.sections.push({ title: "P value and statistical significance", rows: [["Test", testText], ...pRows(r.p, alpha), ["One- or two-sided", "Two-sided"]] });
      res.brackets.push({ keyA: String(keepC[0]), keyB: String(keepC[1]), p: r.p, label: "Fisher's exact" });
    } else {
      const r = S.fisherRxC(m, { maxMillis: 1000, replicates: 20000, seed: 20261207 });
      mainP = r.p;
      testText = r.method === "exact" ? `Fisher's exact test (${m.length}×${m[0].length})` : `Fisher's test, Monte Carlo P (${r.replicates} random tables)`;
      res.sections.push({
        title: "P value and statistical significance",
        rows: [["Test", testText], ["Method", r.method === "exact" ? "Exact (every table with the same row and column totals)" : `Monte Carlo: ${r.replicates} random tables with the same totals`], ...pRows(r.p, alpha), ["One- or two-sided", "Two-sided"]],
        note: r.method === "monte-carlo" ? "The table is too large for the exact calculation in reasonable time, so the P value is estimated by simulation (fixed random seed, so the result is reproducible)." : undefined,
      });
    }
  } else {
    res.title = "Chi-square test";
    mainP = cs.p;
    testText = cs.yates ? "Chi-square with Yates' continuity correction" : "Chi-square test";
    res.sections.push({
      title: "P value and statistical significance",
      rows: [["Test", testText], ["Chi-square, df", `${fmt(cs.chi2)}, ${cs.df}`], ...pRows(cs.p, alpha)],
      note: test === "chi2yates" && !is2x2 ? "Yates' correction applies only to 2×2 tables; the uncorrected chi-square is shown." : undefined,
    });
    if (ec.warn) res.warning = `${ec.cellsBelow5} of ${ec.expected.flat().length} cells have an expected count below 5${ec.anyBelow1 ? " (and at least one below 1)" : ""}: the chi-square P value may be inaccurate. Fisher's exact test is more reliable here.`;
  }
  const main = res.sections[0];

  if (is2x2) {
    const e = S.epi2x2(groupsByOutcome(m, ref, ev), {}, level);
    const evName = rowTitle(ev);
    const cmpName = colTitle(cmp);
    const refName = colTitle(ref);
    const [[a, b], [c, d]] = e.table;
    const nnt = nntText(e.nnt, cmpName, refName);
    res.sections.push({
      title: "Effect size",
      table: {
        headers: ["", "Value", ciHead(level)],
        rows: [
          [`Relative risk of ${evName}: ${cmpName} vs. ${refName} (Katz log)`, fmt(e.relativeRisk), fmtCI(e.relativeRiskCI[0], e.relativeRiskCI[1])],
          [`Odds ratio of ${evName}: ${cmpName} vs. ${refName} (Woolf logit)`, fmt(e.oddsRatio), fmtCI(e.oddsRatioCI[0], e.oddsRatioCI[1])],
          [`Risk of ${evName} in ${cmpName}`, fmt(e.riskComparison), fmtCI(...S.proportionCI(a, a + b, "wilson", level))],
          [`Risk of ${evName} in ${refName}`, fmt(e.riskReference), fmtCI(...S.proportionCI(c, c + d, "wilson", level))],
          [`Risk difference: ${cmpName} − ${refName} (Newcombe)`, fmt(e.riskDifference), fmtCI(e.riskDifferenceCI[0], e.riskDifferenceCI[1])],
          ["Number needed to treat", nnt.value, nnt.ci],
        ],
      },
      note:
        `Rows are outcomes and columns are groups; ${refName} is the reference group and ${evName} the event. Relative risk = (fraction of ${cmpName} with ${evName}) / (fraction of ${refName} with ${evName}). ` +
        `Risks have Wilson intervals. The number needed to treat treats ${evName} as the unwanted outcome: NNTB is the number of subjects given ${cmpName} instead of ${refName} for one fewer event, NNTH for one more. ` +
        `When the interval of the risk difference includes 0, the NNT interval runs through infinity (Altman 1998).` +
        (e.haldane ? " One count is zero, so 0.5 was added to every cell to compute the relative risk, the odds ratio and their confidence intervals." : ""),
    });
    res.sections.push({ title: "Association", rows: [["Phi coefficient (φ)", fmt(Math.sqrt(S.chiSquare(m).chi2 / N))]] });
    main.reportSentence =
      `${evName} occurred in ${a} of ${a + b} (${pct(e.riskComparison)}) in ${cmpName} and ${c} of ${c + d} (${pct(e.riskReference)}) in ${refName}; ` +
      `${test === "fisher" ? "Fisher's exact test" : `chi-square test${cs.yates ? " with Yates' correction" : ""}, χ²(1) = ${fmt(cs.chi2, 3)}`}, ${pText(mainP)}; ` +
      `relative risk ${ratioCI(e.relativeRisk, e.relativeRiskCI, level)}, risk difference ${fmt(e.riskDifference, 3)} [${ciHead(level)} ${fmt(e.riskDifferenceCI[0], 3)} to ${fmt(e.riskDifferenceCI[1], 3)}].`;

    if (o.diagnostic) {
      // columns: true condition (present = comparison group, absent = reference); rows: test result (positive = event row)
      const tp = m[ev][cmp];
      const fp = m[ev][ref];
      const fn = m[1 - ev][cmp];
      const tn = m[1 - ev][ref];
      const prev = o.prevalence != null && o.prevalence > 0 && o.prevalence < 1 ? o.prevalence : undefined;
      const dt = S.diagnosticTest(
        [
          [tp, fp],
          [fn, tn],
        ],
        { prevalence: prev, ciMethod: o.ciMethod ?? "clopper-pearson", confidence: level },
      );
      const line = (name: string, x: S.EstimateCI, asPct = true): string[] => [name, asPct ? pct(x.estimate) : fmt(x.estimate), asPct ? fmtCIp(x.ci) : fmtCI(x.ci[0], x.ci[1])];
      res.sections.push({
        title: "Diagnostic test",
        table: {
          headers: ["", "Value", ciHead(level)],
          rows: [
            line("Sensitivity", dt.sensitivity),
            line("Specificity", dt.specificity),
            line(prev != null ? `Positive predictive value (prevalence ${pct(prev)})` : "Positive predictive value", dt.ppv),
            line(prev != null ? `Negative predictive value (prevalence ${pct(prev)})` : "Negative predictive value", dt.npv),
            line("Likelihood ratio, positive test", dt.lrPositive, false),
            line("Likelihood ratio, negative test", dt.lrNegative, false),
            line("Youden's index (J)", dt.youden, false),
            line("Accuracy", dt.accuracy),
            line("Diagnostic odds ratio", dt.diagnosticOddsRatio, false),
          ],
        },
        note:
          `True condition: ${cmpName} = present, ${refName} = absent. Test result: ${evName} = positive. TP = ${tp}, FP = ${fp}, FN = ${fn}, TN = ${tn}. ` +
          `Proportions have ${dt.ciMethod === "clopper-pearson" ? "exact (Clopper-Pearson)" : dt.ciMethod === "wilson" ? "Wilson" : "Wald"} intervals; likelihood ratios a log-method interval. ` +
          (prev != null ? `Predictive values are computed for a prevalence of ${pct(prev)} (logit intervals).` : `Predictive values use the prevalence in this table (${pct(dt.prevalence)}); set a prevalence if the sample was not drawn at random from the population.`),
        reportSentence: `Sensitivity was ${pct(dt.sensitivity.estimate)} (${ciHead(level)} ${fmtCIp(dt.sensitivity.ci)}) and specificity ${pct(dt.specificity.estimate)} (${fmtCIp(dt.specificity.ci)}); positive and negative likelihood ratios were ${fmt(dt.lrPositive.estimate, 3)} and ${fmt(dt.lrNegative.estimate, 3)}.`,
      });
    }
  } else {
    const k = Math.min(m.length, m[0].length) - 1;
    const V = Math.sqrt(S.chiSquare(m).chi2 / (N * k));
    res.sections.push({ title: "Effect size", rows: [["Cramér's V", fmt(V)]] });
    main.reportSentence = `${test === "fisher" ? testText : `Chi-square test of independence, χ²(${cs.df}) = ${fmt(cs.chi2, 3)}`}, ${pText(mainP)} (${m.length}×${m[0].length} table, N = ${N}); Cramér's V = ${fmt(V, 3)}.`;
  }

  if (o.trendTest && m.length === 2 && m[0].length >= 3) {
    const succ = m[ev];
    const totals = m[0].map((_, j) => m[0][j] + m[1][j]);
    const scores = keepC.map((j) => j + 1);
    const tr = S.trendTest(succ, totals, scores);
    res.sections.push({
      title: "Chi-square test for trend",
      rows: [["Chi-square for trend, df", `${fmt(tr.chi2)}, 1`], ...pRows(tr.p, alpha), ["Direction", tr.z > 0 ? `The fraction with ${rowTitle(ev)} rises across the columns` : tr.z < 0 ? `The fraction with ${rowTitle(ev)} falls across the columns` : "No trend"], ["Departure from linear trend: chi-square, df", `${fmt(tr.departure.chi2)}, ${tr.departure.df}`], ["Departure from linear trend: P value", formatP(tr.departure.p)]],
      note: `Cochran-Armitage test: the columns are taken in their table order with scores ${scores.join(", ")}. Only meaningful when the columns have a natural order (e.g. doses or age bands).`,
      reportSentence: `The proportion with ${rowTitle(ev)} ${tr.z > 0 ? "increased" : "decreased"} across the ordered groups (chi-square test for trend, χ²(1) = ${fmt(tr.chi2, 3)}, ${pText(tr.p)}).`,
    });
  }

  res.sections.push({ title: "Expected counts", table: { headers: ["", ...keepC.map((_, k) => colTitle(k))], rows: ec.expected.map((row, i) => [rowTitle(i), ...row.map((x) => fmt(x))]) } });
  res.assumptions = [
    {
      name: "Expected counts (chi-square approximation)",
      ok: test === "fisher" ? true : !ec.warn,
      detail:
        test === "fisher"
          ? `Fisher's test is exact, so small expected counts are not a problem (smallest expected count ${fmt(ec.minExpected, 3)}).`
          : ec.warn
            ? `${ec.cellsBelow5} of ${ec.expected.flat().length} cells have an expected count below 5 (smallest ${fmt(ec.minExpected, 3)}). Use Fisher's exact test.`
            : `All expected counts are at least 5 or nearly so (smallest ${fmt(ec.minExpected, 3)}).`,
    },
    { name: "Independent observations", ok: null, detail: "Each subject must be counted in exactly one cell. For paired yes/no outcomes (the same subjects measured twice) use McNemar's test." },
  ];
  return res;
}

export function ContingencyOptions({ t, opts, set }: AnalysisOptionsProps) {
  const groups = [0, 1].map((i) => ({ value: i as 0 | 1, label: t.datasets[i]?.title || letter(i) }));
  const outcomes = [0, 1].map((i) => ({ value: i as 0 | 1, label: t.rowTitles[i] || `Row ${i + 1}` }));
  const nCols = t.datasets.filter((_, i) => dsHasValues(t, i)).length;
  return (
    <>
      <Field label="Test">
        <Select
          value={opts.test ?? "fisher"}
          onChange={(v) => set({ test: v })}
          width={280}
          options={[
            { value: "fisher", label: "Fisher's exact test (any table size)" },
            { value: "chi2", label: "Chi-square" },
            { value: "chi2yates", label: "Chi-square with Yates' correction (2×2)" },
          ]}
        />
      </Field>
      <div className="mt-2 text-[12px] font-semibold text-[#23405f]">2×2 tables</div>
      <Field label="Reference group (column)">
        <Select value={opts.refGroup === 0 ? 0 : 1} onChange={(v) => set({ refGroup: v })} options={groups} width={220} />
      </Field>
      <Field label="Event (outcome of interest, row)">
        <Select value={opts.eventOutcome === 1 ? 1 : 0} onChange={(v) => set({ eventOutcome: v })} options={outcomes} width={220} />
      </Field>
      <Check label="Diagnostic test: columns = condition present / absent, rows = test positive / negative" checked={!!opts.diagnostic} onChange={(v) => set({ diagnostic: v })} />
      {opts.diagnostic && (
        <Field label="Prevalence for predictive values (%; blank = from the table)">
          <NumberText value={opts.prevalence != null ? 100 * opts.prevalence : null} onChange={(v) => set({ prevalence: v != null && v > 0 && v < 100 ? v / 100 : null })} />
        </Field>
      )}
      {nCols >= 3 && <Check label="Columns are in a meaningful order: test for trend (2-row tables)" checked={!!opts.trendTest} onChange={(v) => set({ trendTest: v })} />}
    </>
  );
}

/** A number typed as text (blank = null), committed when the field loses focus or Enter is pressed. */
function NumberText({ value, onChange, width = 120, placeholder = "automatic" }: { value: number | null | undefined; onChange: (v: number | null) => void; width?: number; placeholder?: string }) {
  const [text, setText] = React.useState(value != null ? String(value) : "");
  React.useEffect(() => setText(value != null ? String(Number(value.toPrecision(10))) : ""), [value]);
  const commit = () => {
    const s = text.trim();
    const v = Number(s);
    onChange(s === "" || !Number.isFinite(v) ? null : v);
  };
  return <input className="insp-input" style={{ width }} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />;
}

// ---------------------------------------------------------------- survival (existing analysis)

const WEIGHT_LABEL: Record<NonNullable<AnalysisOptions["survWeight"]>, string> = {
  logrank: "Log-rank (Mantel-Cox) test",
  "gehan-breslow": "Gehan-Breslow-Wilcoxon test",
  "tarone-ware": "Tarone-Ware test",
  "peto-peto": "Peto-Peto (Peto-Peto-Prentice) test",
};

const medText = (v: number) => (Number.isNaN(v) ? "Undefined" : fmt(v));
const limText = (v: number) => (Number.isNaN(v) ? "Not reached" : fmt(v));

export function runSurvival(spec: AnalysisSpec, t: DataTable, label: string): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const alpha = alphaOf(o);
  const res = empty(label, `Data table: ${t.name}`);
  const nRows = usedRows(t);
  const sg = t.datasets.map((_, i) => survivalGroup(t, i, nRows));
  const groups = sg.map((g) => g.subjects);
  const skipped = sg.reduce((a, g) => a + g.skipped, 0);
  if (!groups.some((g) => g.length)) return empty(res.title, res.subtitle, skipped ? `No valid subjects: ${skipped} row${skipped === 1 ? "" : "s"} skipped (event code not 0 or 1, or negative time).` : "Enter survival times (X column) and event codes (1 = event, 0 = censored).");
  const kms = groups.map((g) => S.kaplanMeier(g, level));
  const meds = groups.map((g) => (g.length ? S.medianSurvival(g, { confType: "log-log", confidence: level }) : null));
  res.title = "Survival analysis (Kaplan-Meier)";
  res.sections.push({
    title: "Data summary",
    table: {
      headers: ["", ...t.datasets.map((_, i) => dsTitle(t, i))],
      rows: [
        ["Number of subjects", ...kms.map((k) => String(k.n))],
        ["Number of events", ...kms.map((k) => String(k.events))],
        ["Number censored", ...kms.map((k) => String(k.n - k.events))],
        ["Median survival", ...meds.map((m) => (m ? medText(m.median) : "—"))],
        [`Median survival, lower ${ciHead(level)}`, ...meds.map((m) => (m ? limText(m.lower) : "—"))],
        [`Median survival, upper ${ciHead(level)}`, ...meds.map((m) => (m ? limText(m.upper) : "—"))],
      ],
    },
    note: `Median survival: the first time the Kaplan-Meier curve drops below 50%. Its confidence interval (Brookmeyer-Crowley) is where the curve's log-log confidence band crosses 50% ("Not reached" when the band never drops that low).`,
  });
  {
    const note = survivalSkippedNote(skipped);
    if (note) res.sections.push(note);
  }
  // groups with subjects, by their position in the table (so labels match after skipping empty groups)
  const idx = groups.map((_, i) => i).filter((i) => groups[i].length > 0);
  const assumptions: AssumptionCheck[] = [];
  if (idx.length >= 2) {
    const weight = o.survWeight ?? "logrank";
    const wr = S.weightedLogRank(
      idx.map((i) => groups[i]),
      weight,
    );
    const ref = idx.includes(o.control ?? -1) ? o.control! : idx[0];
    const refName = dsTitle(t, ref);
    const others = idx.filter((i) => i !== ref);
    const hrs = others.map((i) => ({ i, h: S.hazardRatio(groups[i], groups[ref], level) }));
    const medSentence = idx.map((i) => `${medText(meds[i]!.median)} (${ciHead(level)} ${limText(meds[i]!.lower)} to ${limText(meds[i]!.upper)}) in ${dsTitle(t, i)}`).join(", ");
    const hrSentence = hrs.map(({ i, h }) => `hazard ratio ${dsTitle(t, i)} vs. ${refName} ${ratioCI(h.mantelHaenszel.hr, h.mantelHaenszel.ci, level)}`).join("; ");
    res.sections.push({
      title: WEIGHT_LABEL[weight],
      rows: [["Chi square", fmt(wr.chi2)], ["df", String(wr.df)], ...pRows(wr.p, alpha), ["Are the survival curves significantly different?", wr.p < alpha ? "Yes" : "No"]],
      note: weight === "logrank" ? undefined : `Weights at each event time: ${weight === "gehan-breslow" ? "the number at risk (emphasizes early differences)" : weight === "tarone-ware" ? "the square root of the number at risk" : "the pooled Kaplan-Meier survival just before that time"}.`,
      reportSentence: `Median survival was ${medSentence}; ${WEIGHT_LABEL[weight]}, χ²(${wr.df}) = ${fmt(wr.chi2, 3)}, ${pText(wr.p)}${hrSentence ? `; ${hrSentence} (Mantel-Haenszel)` : ""}.`,
    });
    {
      const all: Array<NonNullable<AnalysisOptions["survWeight"]>> = ["logrank", "gehan-breslow", "tarone-ware", "peto-peto"];
      res.sections.push({
        title: "Tests with other weightings (for reference)",
        table: {
          headers: ["Test", "Chi square", "df", "P value"],
          rows: all.map((w) => {
            const r = w === weight ? wr : S.weightedLogRank(
              idx.map((i) => groups[i]),
              w,
            );
            return [WEIGHT_LABEL[w], fmt(r.chi2), String(r.df), formatP(r.p)];
          }),
        },
        note: "Choose the test before looking at the data; the log-rank test is the most powerful when hazards are proportional.",
      });
    }
    res.sections.push({
      title: "Observed vs. expected events",
      table: { headers: ["Group", "Observed", "Expected"], rows: wr.observed.map((ob, k) => [dsTitle(t, idx[k]), fmt(ob), fmt(wr.expected[k])]) },
    });
    res.sections.push({
      title: `Hazard ratios (reference group: ${refName})`,
      table: {
        headers: ["Group vs. reference", "Hazard ratio (Mantel-Haenszel)", ciHead(level), "Hazard ratio (log-rank)", ciHead(level)],
        rows: hrs.map(({ i, h }) => [`${dsTitle(t, i)} / ${refName}`, fmt(h.mantelHaenszel.hr), fmtCI(h.mantelHaenszel.ci[0], h.mantelHaenszel.ci[1]), fmt(h.logRank.hr), fmtCI(h.logRank.ci[0], h.logRank.ci[1])]),
      },
      note: `A hazard ratio above 1 means a higher event rate than in ${refName}.${others.length > 1 ? " Each ratio uses only the two groups compared." : ""}`,
    });
    const forest: ForestData = {
      rows: hrs
        .map(({ i, h }) => ({ label: `${dsTitle(t, i)} vs. ${refName}`, estimate: h.mantelHaenszel.hr, lower: h.mantelHaenszel.ci[0], upper: h.mantelHaenszel.ci[1] }))
        .filter((x) => [x.estimate, x.lower, x.upper].every(Number.isFinite)),
      ratio: true,
      nullValue: 1,
      axisTitle: `Hazard ratio vs. ${refName} (${ciHead(level)})`,
      level: 100 * level,
    };
    if (forest.rows.length) res.forest = forest;
    res.sections.push({
      title: "Ratio of median survival times",
      table: {
        headers: ["Group vs. reference", "Median", `Median (${refName})`, "Ratio", ciHead(level)],
        rows: others.map((i) => {
          const r = S.medianRatio(groups[i], groups[ref], level);
          return [`${dsTitle(t, i)} / ${refName}`, medText(r.median1), medText(r.median2), Number.isFinite(r.ratio) ? fmt(r.ratio) : "—", Number.isFinite(r.ci[0]) ? fmtCI(r.ci[0], r.ci[1]) : "—"];
        }),
      },
      note: "The interval assumes exponential survival in each group (log ratio ± z·√(1/events₁ + 1/events₂)). It cannot be computed when a median is not reached.",
    });
    if (idx.length >= 3) {
      const adjust = o.pairAdjust ?? "holm";
      const pw = S.pairwiseLogRank(
        idx.map((i) => groups[i]),
        idx.map((i) => dsTitle(t, i)),
        { adjust, weight },
      );
      res.sections.push({
        title: `Pairwise comparisons (${WEIGHT_LABEL[weight].replace(/ test$/, "")})`,
        table: {
          headers: ["Comparison", "Chi square", "P value", adjust === "none" ? "P value (not adjusted)" : `Adjusted P value (${adjust === "holm" ? "Holm" : "Bonferroni"})`, "Significant?"],
          rows: pw.map((r) => [`${r.labelI} vs. ${r.labelJ}`, fmt(r.chi2), formatP(r.p), formatP(r.pAdjusted), r.pAdjusted < alpha ? "Yes" : "No"]),
        },
      });
      const tr = S.logRankTrend(
        idx.map((i) => groups[i]),
        undefined,
        weight,
      );
      res.sections.push({
        title: "Log-rank test for trend",
        rows: [["Chi square", fmt(tr.chi2)], ["df", "1"], ...pRows(tr.p, alpha), ["Direction", tr.statistic > 0 ? "Later groups have more events than expected" : "Later groups have fewer events than expected"]],
        note: `Scores ${idx.map((_, k) => k + 1).join(", ")} follow the order of the groups in the table (${idx.map((i) => dsTitle(t, i)).join(", ")}). Only meaningful when the groups have a natural order (e.g. doses or stages).`,
      });
    }
    // restricted mean survival time
    const maxTimes = idx.map((i) => Math.max(...groups[i].map((s) => s.time)));
    const tau = o.rmstTau != null && o.rmstTau > 0 ? o.rmstTau : Math.min(...maxTimes);
    if (tau > 0) {
      const rm = idx.map((i) => ({ i, r: S.restrictedMeanSurvival(groups[i], tau, level) }));
      const z = zOf(level);
      const rRef = rm.find((x) => x.i === ref)!.r;
      const beyond = idx.filter((_, k) => maxTimes[k] < tau).map((i) => dsTitle(t, i));
      res.sections.push({
        title: `Restricted mean survival time (up to τ = ${fmt(tau)})`,
        table: {
          headers: ["Group", "RMST", "SE", ciHead(level), `Difference vs. ${refName}`, ciHead(level)],
          rows: rm.map(({ i, r }) => {
            const diff = r.rmst - rRef.rmst;
            const se = Math.sqrt(r.se ** 2 + rRef.se ** 2);
            return [dsTitle(t, i), fmt(r.rmst), fmt(r.se), fmtCI(r.ci[0], r.ci[1]), i === ref ? "—" : fmt(diff), i === ref ? "—" : fmtCI(diff - z * se, diff + z * se)];
          }),
        },
        note:
          `The average event-free time during the first ${fmt(tau)} time units (area under the Kaplan-Meier curve up to τ). ${o.rmstTau ? "" : "τ is the shortest of the groups' longest follow-up times; choose another τ in the analysis options."}` +
          (beyond.length ? ` τ is beyond the last follow-up of ${beyond.join(", ")}, whose curve${beyond.length > 1 ? "s are" : " is"} extended flat.` : ""),
      });
    }
    // proportional hazards (Cox model with group indicators)
    try {
      const time: number[] = [];
      const event: number[] = [];
      const zz: number[][] = [];
      idx.forEach((i) =>
        groups[i].forEach((s) => {
          time.push(s.time);
          event.push(s.event);
          zz.push(others.map((g) => (g === i ? 1 : 0)));
        }),
      );
      const ph = S.coxZph(time, event, zz, { names: others.map((i) => dsTitle(t, i)) });
      const g = ph.rows[ph.rows.length - 1];
      assumptions.push({
        name: "Proportional hazards",
        ok: Number.isFinite(g.p) ? g.p >= alpha : null,
        detail: Number.isFinite(g.p)
          ? `Test of proportional hazards (scaled Schoenfeld residuals): χ²(${g.df}) = ${fmt(g.chi2, 3)}, ${pText(g.p)}. ${g.p < alpha ? "The hazard ratio seems to change over time (curves may cross): the log-rank test loses power; consider a weighted test or the restricted mean survival time." : "No evidence that the hazard ratio changes over time."}`
          : "Could not be tested (too few events).",
      });
    } catch {
      assumptions.push({ name: "Proportional hazards", ok: null, detail: "Could not be tested (too few events)." });
    }
  }
  // number at risk
  {
    const maxT = Math.max(...groups.flat().map((s) => s.time));
    const custom = parseNumberList(o.riskTimes).filter((v) => v >= 0);
    const times = custom.length ? [...new Set(custom)].sort((a, b) => a - b) : niceTimes(maxT);
    const nar = S.numberAtRisk(groups, times);
    res.sections.push({
      title: "Number at risk",
      table: { headers: ["Group", ...times.map((x) => fmt(x))], rows: t.datasets.map((_, i) => [dsTitle(t, i), ...nar[i].map(String)]).filter((_, i) => groups[i].length > 0) },
      note: "Subjects still followed (no event and not censored before) at each time.",
    });
  }
  kms.forEach((k, i) =>
    res.sections.push({
      title: `Survival proportions: ${dsTitle(t, i)}`,
      table: {
        headers: ["Time", "At risk", "Events", "Censored", "% Survival", "SE", `Lower ${ciHead(level)}`, `Upper ${ciHead(level)}`],
        rows: k.steps.map((s) => [fmt(s.time), String(s.atRisk), String(s.events), String(s.censored), fmt(100 * s.survival), fmt(100 * s.se), fmt(100 * s.lower), fmt(100 * s.upper)]),
      },
    }),
  );
  {
    const ev = idx.map((i) => kms[i].events);
    const few = idx.filter((i) => kms[i].events < 5);
    assumptions.push({
      name: "Enough events",
      ok: few.length === 0,
      detail: few.length ? `Few events in ${few.map((i) => `${dsTitle(t, i)} (${kms[i].events})`).join(", ")}: tests and intervals are imprecise.` : `Events per group: ${ev.join(", ")}.`,
    });
  }
  assumptions.push({ name: "Non-informative censoring", ok: null, detail: "Subjects lost to follow-up must have the same outlook as those still followed (censoring unrelated to the outcome)." });
  res.assumptions = assumptions;
  return res;
}

export function SurvivalOptions({ t, opts, set }: AnalysisOptionsProps) {
  const dsOptions = t.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }));
  return (
    <>
      <Field label="Test">
        <Select
          value={opts.survWeight ?? "logrank"}
          onChange={(v) => set({ survWeight: v })}
          width={280}
          options={[
            { value: "logrank", label: "Log-rank (Mantel-Cox)" },
            { value: "gehan-breslow", label: "Gehan-Breslow-Wilcoxon (early differences)" },
            { value: "tarone-ware", label: "Tarone-Ware" },
            { value: "peto-peto", label: "Peto-Peto" },
          ]}
        />
      </Field>
      <Field label="Reference group (hazard ratio = 1)">
        <Select value={opts.control ?? 0} onChange={(v) => set({ control: v })} options={dsOptions} width={220} />
      </Field>
      {t.datasets.length >= 3 && (
        <Field label="Pairwise comparisons: correction">
          <Select
            value={opts.pairAdjust ?? "holm"}
            onChange={(v) => set({ pairAdjust: v })}
            width={220}
            options={[
              { value: "holm", label: "Holm" },
              { value: "bonferroni", label: "Bonferroni" },
              { value: "none", label: "None" },
            ]}
          />
        </Field>
      )}
      <Field label="Restricted mean survival up to time τ">
        <NumberText value={opts.rmstTau ?? null} onChange={(v) => set({ rmstTau: v != null && v > 0 ? v : null })} />
      </Field>
      <Field label="Number at risk at times">
        <TextInput value={opts.riskTimes ?? ""} onChange={(v) => set({ riskTimes: v })} width={220} placeholder="automatic, e.g. 0, 10, 20" />
      </Field>
    </>
  );
}

// ---------------------------------------------------------------- Cox regression (existing analysis)

export function runCox(spec: AnalysisSpec, t: DataTable, label: string): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const alpha = alphaOf(o);
  const z = zOf(level);
  const res = empty(label, `Data table: ${t.name}`);
  let time: number[];
  let event: number[];
  let X: number[][];
  let names: string[];
  let what: "covariates" | "groups";
  let skippedNote: ResultSection | null = null;
  let dropped = 0;
  let refName = "";
  if (t.kind === "multivar") {
    const tv = o.yVar ?? 0;
    const ev = o.eventVar ?? 1;
    const xs = (o.xVars ?? []).filter((i) => i !== tv && i !== ev && i < t.datasets.length);
    res.title = "Cox proportional hazards regression";
    if (!xs.length) return empty(res.title, res.subtitle, "Choose at least one covariate.");
    const rows = mvRows(t, tv, xs, ev);
    if (rows.extra.some((v) => v !== 0 && v !== 1)) return empty(res.title, res.subtitle, `The event variable (${dsTitle(t, ev)}) must be 1 (event) or 0 (censored).`);
    if (rows.y.length < xs.length + 2 || !rows.extra.some((v) => v === 1)) return empty(res.title, res.subtitle, `Cox regression needs more complete rows (time, event and every covariate filled in) and at least one event; ${rows.y.length} complete row${rows.y.length === 1 ? "" : "s"} found.`);
    time = rows.y;
    event = rows.extra;
    X = rows.X;
    dropped = rows.dropped;
    names = xs.map((i) => dsTitle(t, i));
    what = "covariates";
    res.subtitle = `Time = ${dsTitle(t, tv)} · Event = ${dsTitle(t, ev)} · Covariates = ${names.join(", ")}`;
  } else {
    const nRows = usedRows(t);
    const sg = t.datasets.map((_, i) => survivalGroup(t, i, nRows));
    const groups = sg.map((g) => g.subjects);
    skippedNote = survivalSkippedNote(sg.reduce((a, g) => a + g.skipped, 0));
    const present = groups.map((g, i) => ({ g, i })).filter((x) => x.g.length > 0);
    if (present.length < 2) return empty(res.title, res.subtitle, "At least two groups with subjects are required.");
    const ref = present.some((x) => x.i === (o.control ?? 0)) ? (o.control ?? 0) : present[0].i;
    refName = dsTitle(t, ref);
    const others = present.filter((x) => x.i !== ref).map((x) => x.i);
    time = [];
    event = [];
    X = [];
    present.forEach(({ g, i }) =>
      g.forEach((s) => {
        time.push(s.time);
        event.push(s.event);
        X.push(others.map((o2) => (o2 === i ? 1 : 0)));
      }),
    );
    names = others.map((i) => dsTitle(t, i));
    what = "groups";
    res.title = "Cox proportional hazards regression";
  }
  const r = S.coxRegression(time, event, X);
  const ci = r.coef.map((b, k): [number, number] => [Math.exp(b - z * r.se[k]), Math.exp(b + z * r.se[k])]);
  res.sections.push({
    title: what === "groups" ? `Hazard ratios (reference group: ${refName})` : "Hazard ratios",
    table: {
      headers: [what === "groups" ? "Group" : "Covariate", "β (log hazard ratio)", "SE", "Hazard ratio", `${ciHead(level)} of HR`, "|Z|", "P value", "Summary"],
      rows: names.map((nm, k) => [nm, fmt(r.coef[k]), fmt(r.se[k]), fmt(r.hr[k]), fmtCI(ci[k][0], ci[k][1]), fmt(Math.abs(r.z[k])), formatP(r.p[k]), S.stars(r.p[k])]),
    },
    note: what === "covariates" ? "Hazard ratio per one-unit increase of the covariate, adjusted for the other covariates." : undefined,
    reportSentence:
      `Cox proportional-hazards regression (${r.n} ${what === "groups" ? "subjects" : "rows"}, ${r.events} events): ` +
      names.map((nm, k) => `${nm}${what === "groups" ? ` vs. ${refName}` : ""} hazard ratio ${ratioCI(r.hr[k], ci[k], level)}, ${pText(r.p[k])}`).join("; ") +
      `; likelihood-ratio test χ²(${r.lr.df}) = ${fmt(r.lr.chi2, 3)}, ${pText(r.lr.p)}.`,
  });
  res.sections.push({
    title: what === "groups" ? "Model tests (is any group different?)" : "Model tests (does any covariate matter?)",
    table: {
      headers: ["Test", "Chi-square", "df", "P value"],
      rows: [
        ["Likelihood ratio", fmt(r.lr.chi2), String(r.lr.df), formatP(r.lr.p)],
        ["Wald", fmt(r.wald.chi2), String(r.wald.df), formatP(r.wald.p)],
        [what === "groups" ? "Score (log-rank)" : "Score", fmt(r.score.chi2), String(r.score.df), formatP(r.score.p)],
      ],
    },
  });
  res.sections.push({
    title: "Data summary",
    rows:
      what === "covariates"
        ? [["Rows analyzed", String(r.n)], ["Number of events", String(r.events)], ["Rows skipped (missing or excluded values)", String(dropped)], ["Ties", "Efron"], ["Converged", r.converged ? "Yes" : "No"]]
        : [["Number of subjects", String(r.n)], ["Number of events", String(r.events)], ["Ties", "Efron"], ["Converged", r.converged ? "Yes" : "No"]],
  });
  const assumptions: AssumptionCheck[] = [];
  if (r.converged && !r.warning) {
    try {
      const ph = S.coxZph(time, event, X, { names });
      res.sections.push({
        title: "Proportional-hazards test",
        table: { headers: ["Term", "Chi-square", "df", "P value"], rows: ph.rows.map((x) => [x.name === "GLOBAL" ? "Global" : x.name, fmt(x.chi2), String(x.df), formatP(x.p)]) },
        note: "Score test of scaled Schoenfeld residuals against time (Kaplan-Meier time scale). A small P value means the hazard ratio changes over time.",
      });
      const g = ph.rows[ph.rows.length - 1];
      const badTerms = ph.rows.slice(0, -1).filter((x) => x.p < alpha).map((x) => x.name);
      assumptions.push({
        name: "Proportional hazards",
        ok: Number.isFinite(g.p) ? g.p >= alpha : null,
        detail: Number.isFinite(g.p) ? `Global test χ²(${g.df}) = ${fmt(g.chi2, 3)}, ${pText(g.p)}.${badTerms.length ? ` Hazard ratio may change over time for: ${badTerms.join(", ")}.` : ""}` : "Could not be tested.",
      });
    } catch {
      assumptions.push({ name: "Proportional hazards", ok: null, detail: "Could not be tested." });
    }
  } else assumptions.push({ name: "Proportional hazards", ok: null, detail: "Not tested because the model did not converge." });
  assumptions.push({
    name: "Enough events per term",
    ok: r.events >= 10 * names.length,
    detail: `${r.events} events for ${names.length} ${what === "groups" ? "group comparison" : "covariate"}${names.length === 1 ? "" : "s"} (rule of thumb: at least 10 per term).`,
  });
  res.assumptions = assumptions;
  res.forest = {
    rows: names.map((nm, k): ForestRow => ({ label: what === "groups" ? `${nm} vs. ${refName}` : nm, estimate: r.hr[k], lower: ci[k][0], upper: ci[k][1] })).filter((x) => Number.isFinite(x.estimate) && Number.isFinite(x.lower) && Number.isFinite(x.upper)),
    ratio: true,
    nullValue: 1,
    axisTitle: `Hazard ratio (${ciHead(level)})`,
    level: 100 * level,
  };
  if (!res.forest.rows.length) delete res.forest;
  if (what === "covariates" && r.events < 10 * names.length) res.warning = `Fewer than 10 events per covariate (${r.events} events for ${names.length} covariates): estimates may be unstable.`;
  if (r.warning) res.warning = r.warning;
  if (skippedNote) res.sections.push(skippedNote);
  return res;
}

// ---------------------------------------------------------------- ROC curve (existing analysis)

export function runRoc(spec: AnalysisSpec, t: DataTable, label: string): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const z = zOf(level);
  const res = empty(label, `Data table: ${t.name}`);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "ROC analysis requires raw values.");
  const a = o.a ?? 0;
  const b = o.b ?? 1;
  const bad = pairProblem(t, a, b);
  if (bad) return empty(res.title, res.subtitle, bad);
  const ctrl = S.clean(columnValues(t, a));
  const pat = S.clean(columnValues(t, b));
  if (ctrl.length < 2 || pat.length < 2) return empty(res.title, res.subtitle, "Enter at least two values in both columns.");
  const r = S.rocCurve(ctrl, pat);
  const ci: [number, number] = Number.isFinite(r.se) ? [Math.max(0, r.auc - z * r.se), Math.min(1, r.auc + z * r.se)] : [NaN, NaN];
  const sign = r.direction === "higher" ? ">" : "<";
  res.title = "ROC curve";
  res.subtitle = `Controls: ${dsTitle(t, a)} · Patients: ${dsTitle(t, b)} — ${res.subtitle}`;
  const yd = S.youdenCutoff(ctrl, pat, r.direction);
  res.sections.push({
    title: "Area under the ROC curve",
    rows: [
      ["Area", fmt(r.auc)],
      ["Std. Error (DeLong)", fmt(r.se)],
      [`${pctText(level)} confidence interval (DeLong)`, fmtCI(ci[0], ci[1])],
      ["P value (area = 0.5?)", formatP(r.p)],
      ["P value method", r.pMethod === "exact" ? "Mann-Whitney, exact" : "Mann-Whitney, normal approximation"],
      ["Direction", r.direction === "higher" ? `${dsTitle(t, b)} values are higher` : `${dsTitle(t, b)} values are lower`],
      ["Number of controls, patients", `${r.nControls}, ${r.nPatients}`],
    ],
    note: "SE and confidence interval by the method of DeLong et al. (1988). The P value tests whether the area differs from 0.5, which is equivalent to a Mann-Whitney test.",
    reportSentence:
      `The area under the ROC curve was ${fmt(r.auc, 3)} (${ciHead(level)} ${fmt(ci[0], 3)} to ${fmt(ci[1], 3)}; ${r.nControls} controls, ${r.nPatients} patients; ${pText(r.p)} vs. 0.5). ` +
      `The cutoff maximizing Youden's index was ${sign} ${fmt(yd.cutoff)} (sensitivity ${pct(yd.sensitivity)}, specificity ${pct(yd.specificity)}).`,
  });
  res.sections.push({
    title: "Optimal cutoff (Youden's index)",
    rows: [
      ["Cutoff", `${sign} ${fmt(yd.cutoff)}`],
      ["Sensitivity", pct(yd.sensitivity)],
      ["Specificity", pct(yd.specificity)],
      ["Youden's index J (sensitivity + specificity − 1)", fmt(yd.youden)],
      ...(yd.ties.length > 1 ? ([["Other cutoffs with the same J", yd.ties.slice(1).map((c) => `${sign} ${fmt(c)}`).join(", ")]] as Array<[string, string]>) : []),
    ],
    note: "The best cutoff depends on the costs of false positives and false negatives; Youden's index weighs them equally.",
  });
  if (o.paucLow != null && o.paucHigh != null) {
    const lo = Math.max(0, Math.min(100, Math.min(o.paucLow, o.paucHigh))) / 100;
    const hi = Math.max(0, Math.min(100, Math.max(o.paucLow, o.paucHigh))) / 100;
    if (hi > lo) {
      const pa = S.partialAuc(ctrl, pat, [lo, hi], r.direction);
      res.sections.push({
        title: `Partial area (specificity ${fmt(100 * lo)}% to ${fmt(100 * hi)}%)`,
        rows: [
          ["Partial area", fmt(pa.pauc)],
          ["Largest possible partial area", fmt(hi - lo)],
          ["Standardized partial area (McClish)", fmt(pa.corrected)],
        ],
        note: "Area under the ROC curve over the chosen specificity range only. The standardized value is 0.5 for a useless test and 1 for a perfect one.",
      });
    }
  }
  const nP = r.nPatients;
  const nC = r.nControls;
  res.sections.push({
    title: "Sensitivity and specificity at each cutoff",
    table: {
      headers: ["Cutoff", "Sensitivity%", ciHead(level), "Specificity%", ciHead(level), "Likelihood ratio"],
      rows: r.points.map((q) => {
        const sCI = S.proportionCI(Math.round(q.sensitivity * nP), nP, "wilson", level);
        const pCI = S.proportionCI(Math.round(q.specificity * nC), nC, "wilson", level);
        return [`${sign} ${fmt(q.cutoff)}`, fmt(100 * q.sensitivity, 3), `${fmt(100 * sCI[0], 3)} to ${fmt(100 * sCI[1], 3)}`, fmt(100 * q.specificity, 3), `${fmt(100 * pCI[0], 3)} to ${fmt(100 * pCI[1], 3)}`, fmt(q.lr)];
      }),
    },
    note: "Intervals for sensitivity and specificity: Wilson score method.",
  });
  res.assumptions = [
    { name: "Enough subjects", ok: nC >= 10 && nP >= 10, detail: `${nC} controls and ${nP} patients${nC < 10 || nP < 10 ? ": with fewer than 10 in a group the AUC interval is unreliable." : "."}` },
    { name: "Correct reference diagnosis", ok: null, detail: "Controls and patients must be classified by a reference method that does not use this marker." },
  ];
  return res;
}

export function RocOptions({ t, opts, set }: AnalysisOptionsProps) {
  const dsOptions = t.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }));
  const on = opts.paucLow != null && opts.paucHigh != null;
  return (
    <>
      <Field label="Controls (normal)">
        <Select value={opts.a ?? 0} onChange={(v) => set({ a: v })} options={dsOptions} width={200} />
      </Field>
      <Field label="Patients (abnormal)">
        <Select value={opts.b ?? 1} onChange={(v) => set({ b: v })} options={dsOptions} width={200} />
      </Field>
      <Check label="Partial area over a range of specificity" checked={on} onChange={(v) => set(v ? { paucLow: 80, paucHigh: 100 } : { paucLow: null, paucHigh: null })} />
      {on && (
        <>
          <Field label="Specificity from (%)">
            <NumberText value={opts.paucLow} onChange={(v) => set({ paucLow: v ?? 0 })} width={80} placeholder="80" />
          </Field>
          <Field label="Specificity to (%)">
            <NumberText value={opts.paucHigh} onChange={(v) => set({ paucHigh: v ?? 100 })} width={80} placeholder="100" />
          </Field>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- McNemar's test (new)

function runMcNemar(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const alpha = alphaOf(o);
  const res = empty("McNemar's test", `Data table: ${t.name}`);
  const bad = countProblem(t);
  if (bad) return empty(res.title, res.subtitle, bad);
  const full = contingencyMatrix(t);
  const usedCols = t.datasets.map((_, j) => j).filter((j) => full.some((r) => (r[j] ?? 0) > 0));
  const usedRowsIdx = full.map((_, i) => i).filter((i) => full[i].some((v) => v > 0));
  if (full.length < 2 || t.datasets.length < 2 || usedCols.some((j) => j > 1) || usedRowsIdx.some((i) => i > 1))
    return empty(res.title, res.subtitle, "McNemar's test needs a 2×2 table: rows = result of the first test or time point (positive, negative), columns = result of the second (positive, negative).");
  const tab: S.Table2x2 = [
    [full[0][0], full[0][1]],
    [full[1][0], full[1][1]],
  ];
  const n = tab[0][0] + tab[0][1] + tab[1][0] + tab[1][1];
  if (n === 0) return empty(res.title, res.subtitle, "Enter the number of pairs in each cell.");
  const r = S.mcnemar(tab, level);
  const s = r.b + r.c;
  const pos1 = t.rowTitles[0] || "Row 1";
  const neg1 = t.rowTitles[1] || "Row 2";
  const pos2 = dsTitle(t, 0);
  const neg2 = dsTitle(t, 1);
  const useExact = s < 25;
  const pMain = useExact ? r.pExact : r.pCorrected;
  const p1 = (tab[0][0] + tab[0][1]) / n;
  const p2 = (tab[0][0] + tab[1][0]) / n;
  res.sections.push({
    title: "McNemar's test",
    rows: [
      ["Discordant pairs", `${r.b} (${pos1} then ${neg2}) and ${r.c} (${neg1} then ${pos2})`],
      ["Exact P value (binomial)", formatP(r.pExact)],
      ["Chi-square with continuity correction, df", `${fmt(r.chi2Corrected)}, 1`],
      ["P value (continuity corrected)", formatP(r.pCorrected)],
      ["Chi-square without correction, df", `${fmt(r.chi2)}, 1`],
      ["P value (no correction)", formatP(r.p)],
      ...pRows(pMain, alpha).slice(1),
      ["P value used", useExact ? "Exact (fewer than 25 discordant pairs)" : "Chi-square with continuity correction"],
    ],
    note: "Only the discordant pairs (changed from one result to the other) carry information about a difference. The exact P value is a binomial test of the discordant pairs against a 50:50 split.",
    reportSentence:
      `Of ${n} pairs, ${fmt(100 * p1, 3)}% were ${pos1} at the first measurement and ${fmt(100 * p2, 3)}% at the second (${r.b} vs. ${r.c} discordant pairs); ` +
      `McNemar's test${useExact ? " (exact)" : `, χ²(1) = ${fmt(r.chi2Corrected, 3)}`}, ${pText(pMain)}; conditional odds ratio ${Number.isFinite(r.oddsRatio) ? fmt(r.oddsRatio, 3) : "∞"} [${ciHead(level)} ${fmt(r.oddsRatioCI[0], 3)} to ${fmt(r.oddsRatioCI[1], 3)}].`,
  });
  res.sections.push({
    title: "Effect size",
    table: {
      headers: ["", "Value", ciHead(level)],
      rows: [
        [`Conditional odds ratio (${r.b}/${r.c})`, Number.isFinite(r.oddsRatio) ? fmt(r.oddsRatio) : "∞", fmtCI(r.oddsRatioCI[0], r.oddsRatioCI[1])],
        [`Fraction ${pos1}: first measurement`, fmt(p1), fmtCI(...S.proportionCI(tab[0][0] + tab[0][1], n, "wilson", level))],
        [`Fraction ${pos2}: second measurement`, fmt(p2), fmtCI(...S.proportionCI(tab[0][0] + tab[1][0], n, "wilson", level))],
        ["Difference (first − second)", fmt(p1 - p2), "—"],
      ],
    },
    note: "The conditional odds ratio is b/c with an exact interval (from the Clopper-Pearson interval of b/(b + c)).",
  });
  res.assumptions = [
    { name: "Enough discordant pairs for the chi-square P value", ok: s >= 25, detail: s >= 25 ? `${s} discordant pairs.` : `Only ${s} discordant pairs, so the exact P value is used.` },
    { name: "Paired data", ok: null, detail: "Each count is a pair (one subject measured twice, or matched subjects), counted once." },
  ];
  return res;
}

// ---------------------------------------------------------------- binomial test / CI of a proportion (new)

function runBinomial(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const alpha = alphaOf(o);
  const res = empty("Proportion: binomial test and confidence interval", `Data table: ${t.name}`);
  const p0 = o.p0 != null && o.p0 > 0 && o.p0 < 1 ? o.p0 : 0.5;
  const alt: S.Alternative = o.tails === "greater" ? "greater" : o.tails === "less" ? "less" : "two.sided";
  const method = o.ciMethod ?? "clopper-pearson";
  const items: Array<{ name: string; k: number; n: number }> = [];
  const bad = countProblem(t);
  if (bad) return empty(res.title, res.subtitle, bad);
  const full = contingencyMatrix(t);
  const ev = o.eventOutcome === 1 ? 1 : 0;
  if (full.length < 2) return empty(res.title, res.subtitle, "Enter the number of successes in the first row and failures in the second row of each column.");
  const successName = t.rowTitles[ev] || `Row ${ev + 1}`;
  t.datasets.forEach((_, j) => {
    const n = full.reduce((s, r) => s + (r[j] ?? 0), 0);
    if (n > 0) items.push({ name: dsTitle(t, j), k: full[ev][j] ?? 0, n });
  });
  if (!items.length) return empty(res.title, res.subtitle, "Enter some data first.");
  const mName = method === "clopper-pearson" ? "Clopper-Pearson (exact)" : method === "wilson" ? "Wilson" : "Wald";
  const results = items.map((it) => ({ ...it, bt: S.binomialTest(it.k, it.n, p0, alt, level), ci: S.proportionCI(it.k, it.n, method, level) }));
  const altText = alt === "two.sided" ? "two-sided" : alt === "greater" ? `one-sided (proportion > ${fmt(p0)})` : `one-sided (proportion < ${fmt(p0)})`;
  res.sections.push({
    title: "Proportion of " + successName,
    table: {
      headers: ["Group", "Successes", "Total", "Proportion", `${ciHead(level)} (${mName})`, `P value (vs. ${fmt(p0)})`, "Summary", `Significant (alpha = ${fmt(alpha)})?`],
      rows: results.map((r) => [r.name, String(r.k), String(r.n), fmt(r.k / r.n), fmtCI(r.ci[0], r.ci[1]), formatP(r.bt.p), S.stars(r.bt.p), r.bt.p < alpha ? "Yes" : "No"]),
    },
    note: `Exact binomial test (${altText}) of the hypothesis that the proportion is ${fmt(p0)}. Each column is one group: the "${successName}" row counts successes, the other rows failures.`,
    reportSentence: results.map((r) => `In ${r.name}, ${r.k} of ${r.n} (${pct(r.k / r.n)}, ${ciHead(level)} ${fmtCIp(r.ci)}, ${mName.replace(" (exact)", "")}) were ${successName}; exact binomial test vs. ${pct(p0)}, ${pText(r.bt.p)}.`).join(" "),
  });
  res.sections.push({
    title: "Confidence intervals by method",
    table: {
      headers: ["Group", "Clopper-Pearson (exact)", "Wilson", "Wald"],
      rows: results.map((r) => [r.name, ...(["clopper-pearson", "wilson", "wald"] as const).map((m) => fmtCI(...S.proportionCI(r.k, r.n, m, level)))]),
    },
    note: "Clopper-Pearson never undercovers but is wide; Wilson is recommended for most uses; Wald is poor for small samples or proportions near 0 or 1.",
  });
  if (method === "wald") {
    const small = results.filter((r) => r.k < 5 || r.n - r.k < 5);
    res.assumptions = [{ name: "Large enough sample for the Wald interval", ok: small.length === 0, detail: small.length ? `Fewer than 5 successes or failures in ${small.map((r) => r.name).join(", ")}: use the Wilson or Clopper-Pearson interval.` : "At least 5 successes and 5 failures in every group." }];
  }
  return res;
}

function BinomialOptions({ t, opts, set }: AnalysisOptionsProps) {
  return (
    <>
      <Field label="Row counting successes">
        <Select value={opts.eventOutcome === 1 ? 1 : 0} onChange={(v) => set({ eventOutcome: v })} options={[0, 1].map((i) => ({ value: i as 0 | 1, label: t.rowTitles[i] || `Row ${i + 1}` }))} width={200} />
      </Field>
      <Field label="Hypothetical proportion (0 to 1)">
        <NumberText value={opts.p0 ?? 0.5} onChange={(v) => set({ p0: v != null && v > 0 && v < 1 ? v : 0.5 })} width={80} placeholder="0.5" />
      </Field>
      <Field label="P value">
        <Select
          value={opts.tails ?? "two"}
          onChange={(v) => set({ tails: v })}
          width={220}
          options={[
            { value: "two", label: "Two-sided" },
            { value: "greater", label: "One-sided (proportion higher)" },
            { value: "less", label: "One-sided (proportion lower)" },
          ]}
        />
      </Field>
      <Field label="Confidence interval method">
        <Select
          value={opts.ciMethod ?? "clopper-pearson"}
          onChange={(v) => set({ ciMethod: v })}
          width={220}
          options={[
            { value: "clopper-pearson", label: "Clopper-Pearson (exact)" },
            { value: "wilson", label: "Wilson score" },
            { value: "wald", label: "Wald" },
          ]}
        />
      </Field>
    </>
  );
}

// ---------------------------------------------------------------- Mantel-Haenszel (new)

/** Stratum name from the two row titles of its pair ("Young: event" + "Young: none" → "Young"). */
export function stratumName(a: string, b: string, k: number): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const common = a.slice(0, i).replace(/[\s:,;/|–—-]+$/, "").trim();
  return common || a.trim() || `Stratum ${k + 1}`;
}

function runMantelHaenszel(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const alpha = alphaOf(o);
  const res = empty("Stratified 2×2 analysis (Mantel-Haenszel)", `Data table: ${t.name}`);
  const bad = countProblem(t);
  if (bad) return empty(res.title, res.subtitle, bad);
  const full = contingencyMatrix(t);
  const cols = t.datasets.map((_, j) => j).filter((j) => full.some((r) => (r[j] ?? 0) > 0));
  if (cols.length !== 2 || cols[0] !== 0 || cols[1] !== 1) return empty(res.title, res.subtitle, "Enter the two groups in the first two columns (for example Exposed, Unexposed).");
  if (full.length < 4 || full.length % 2 !== 0) return empty(res.title, res.subtitle, "Enter two rows per stratum (event, no event), one pair of rows after another: at least two strata.");
  const { ref, ev } = orientation(o);
  const cmp = (1 - ref) as 0 | 1;
  const strata: Array<{ name: string; tab: S.Table2x2 }> = [];
  for (let s = 0; s * 2 < full.length; s++) {
    const block = [full[2 * s].slice(0, 2), full[2 * s + 1].slice(0, 2)];
    if (block.flat().every((v) => v === 0)) continue;
    strata.push({ name: stratumName(t.rowTitles[2 * s] ?? "", t.rowTitles[2 * s + 1] ?? "", s), tab: groupsByOutcome(block, ref, ev) });
  }
  const usable2 = strata.filter((x) => x.tab.flat().reduce((a, b) => a + b, 0) >= 2);
  if (usable2.length < 2) return empty(res.title, res.subtitle, "At least two strata with two or more subjects are required.");
  const mh = S.mantelHaenszel(
    usable2.map((x) => x.tab),
    level,
  );
  const cmpName = dsTitle(t, cmp);
  const refName = dsTitle(t, ref);
  const evRowName = (t.rowTitles[ev] ?? "").replace(/^.*?[:–—-]\s*/, "") || (ev === 0 ? "the event (first row of each pair)" : "the event (second row of each pair)");
  const per = usable2.map((x) => ({ ...x, e: S.epi2x2(x.tab, {}, level) }));
  res.sections.push({
    title: "Strata",
    table: {
      headers: ["Stratum", `${cmpName}: events / total`, `${refName}: events / total`, "Odds ratio", ciHead(level), "Relative risk", ciHead(level)],
      rows: per.map(({ name, tab, e }) => [name, `${tab[0][0]} / ${tab[0][0] + tab[0][1]}`, `${tab[1][0]} / ${tab[1][0] + tab[1][1]}`, fmt(e.oddsRatio), fmtCI(e.oddsRatioCI[0], e.oddsRatioCI[1]), fmt(e.relativeRisk), fmtCI(e.relativeRiskCI[0], e.relativeRiskCI[1])]),
    },
    note: per.some((x) => x.e.haldane) ? "Strata with a zero count have 0.5 added to every cell for their own odds ratio and relative risk (not for the pooled estimates)." : undefined,
  });
  res.sections.push({
    title: "Pooled estimates (Mantel-Haenszel)",
    table: {
      headers: ["", "Value", ciHead(level)],
      rows: [
        [`Odds ratio: ${cmpName} vs. ${refName}`, fmt(mh.oddsRatio), fmtCI(mh.oddsRatioCI[0], mh.oddsRatioCI[1])],
        [`Relative risk: ${cmpName} vs. ${refName}`, fmt(mh.relativeRisk), fmtCI(mh.relativeRiskCI[0], mh.relativeRiskCI[1])],
      ],
    },
    note: "Odds ratio interval: Robins-Breslow-Greenland; relative risk interval: Greenland-Robins.",
  });
  res.sections.push({
    title: "Cochran-Mantel-Haenszel test (common odds ratio = 1?)",
    rows: [["Chi-square (continuity corrected), df", `${fmt(mh.chi2Corrected)}, 1`], ...pRows(mh.pCorrected, alpha), ["Chi-square without correction", fmt(mh.chi2)], ["P value without correction", formatP(mh.p)]],
    reportSentence:
      `Across ${usable2.length} strata, the Mantel-Haenszel odds ratio of ${evRowName} for ${cmpName} vs. ${refName} was ${ratioCI(mh.oddsRatio, mh.oddsRatioCI, level)} ` +
      `(Cochran-Mantel-Haenszel χ²(1) = ${fmt(mh.chi2Corrected, 3)}, ${pText(mh.pCorrected)}); Breslow-Day test of homogeneity χ²(${mh.breslowDay.df}) = ${fmt(mh.breslowDay.chi2, 3)}, ${pText(mh.breslowDay.p)}.`,
  });
  res.sections.push({
    title: "Do the odds ratios differ between strata?",
    table: {
      headers: ["Test", "Chi-square", "df", "P value"],
      rows: [
        ["Breslow-Day", fmt(mh.breslowDay.chi2), String(mh.breslowDay.df), formatP(mh.breslowDay.p)],
        ["Breslow-Day with Tarone's correction", fmt(mh.breslowDayTarone.chi2), String(mh.breslowDayTarone.df), formatP(mh.breslowDayTarone.p)],
      ],
    },
    note: "A small P value means the odds ratio differs between strata (effect modification); the pooled odds ratio then summarizes unlike effects.",
  });
  const hom = mh.breslowDay.p;
  res.assumptions = [
    { name: "Homogeneous odds ratios", ok: Number.isFinite(hom) ? hom >= alpha : null, detail: `Breslow-Day test ${pText(hom)}.` },
    { name: "Enough subjects per stratum", ok: strata.length === usable2.length, detail: strata.length === usable2.length ? `${usable2.length} strata analyzed.` : `${strata.length - usable2.length} stratum (strata) with fewer than 2 subjects left out.` },
  ];
  const w = per.map(({ tab }) => (tab[0][1] * tab[1][0]) / tab.flat().reduce((a, b) => a + b, 0));
  res.forest = {
    rows: [
      ...per.map(({ name, e }, k): ForestRow => ({ label: name, estimate: e.oddsRatio, lower: e.oddsRatioCI[0], upper: e.oddsRatioCI[1], weight: w[k] })),
      { label: "Mantel-Haenszel", estimate: mh.oddsRatio, lower: mh.oddsRatioCI[0], upper: mh.oddsRatioCI[1], summary: true },
    ].filter((r) => [r.estimate, r.lower, r.upper].every(Number.isFinite)),
    ratio: true,
    nullValue: 1,
    axisTitle: `Odds ratio, ${cmpName} vs. ${refName} (${ciHead(level)})`,
    level: 100 * level,
  };
  return res;
}

function MantelHaenszelOptions({ t, opts, set }: AnalysisOptionsProps) {
  const groups = [0, 1].map((i) => ({ value: i as 0 | 1, label: t.datasets[i]?.title || letter(i) }));
  return (
    <>
      <Field label="Reference group (column)">
        <Select value={opts.refGroup === 0 ? 0 : 1} onChange={(v) => set({ refGroup: v })} options={groups} width={220} />
      </Field>
      <Field label="Event row in each pair">
        <Select
          value={opts.eventOutcome === 1 ? 1 : 0}
          onChange={(v) => set({ eventOutcome: v })}
          options={[
            { value: 0 as const, label: "First row" },
            { value: 1 as const, label: "Second row" },
          ]}
          width={220}
        />
      </Field>
      <div className="mt-2 text-[11.5px] text-[#607d8b]">Layout: two columns (the groups) and two rows per stratum (event, no event). Name each stratum in its row titles, e.g. "Age &lt; 50: died" and "Age &lt; 50: survived".</div>
    </>
  );
}

// ---------------------------------------------------------------- comparing two ROC curves (new)

function binaryColumns(t: DataTable): number[] {
  return t.datasets
    .map((_, i) => i)
    .filter((i) => {
      const v = S.clean(columnValues(t, i));
      return v.length > 0 && v.every((x) => x === 0 || x === 1);
    });
}

function runRocCompare(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const level = levelOf(o);
  const alpha = alphaOf(o);
  const z = zOf(level);
  const res = empty("Comparing two ROC curves", `Data table: ${t.name}`);
  let r: S.RocComparisonResult;
  let rocs: [S.RocResult, S.RocResult];
  let detail: string;
  let name1: string;
  let name2: string;
  const st = o.eventVar ?? -1;
  const m1 = o.a ?? 0;
  const m2 = o.b ?? 1;
  const inRange = (k: number) => k >= 0 && k < t.datasets.length;
  if (!inRange(st)) return empty(res.title, res.subtitle, "Choose the status variable (1 = patient, 0 = control).");
  if (!inRange(m1) || !inRange(m2) || m1 === m2 || m1 === st || m2 === st) return empty(res.title, res.subtitle, "Choose two different markers and a separate status variable.");
  /** Complete rows of one marker and its status column: values of controls and patients, or an error. */
  const curve = (marker: number, status: number): { controls: number[]; patients: number[]; dropped: number } | string => {
    const rows = mvRows(t, status, [marker]);
    if (rows.y.some((v) => v !== 0 && v !== 1)) return `The status variable (${dsTitle(t, status)}) must be 1 (patient) or 0 (control).`;
    const controls = rows.X.filter((_, k) => rows.y[k] === 0).map((x) => x[0]);
    const patients = rows.X.filter((_, k) => rows.y[k] === 1).map((x) => x[0]);
    if (controls.length < 2 || patients.length < 2) return `At least two patients and two controls with a value of ${dsTitle(t, marker)} are required.`;
    return { controls, patients, dropped: rows.dropped };
  };
  name1 = dsTitle(t, m1);
  name2 = dsTitle(t, m2);
  if (!o.rocUnpaired) {
    const rows = mvRows(t, st, [m1, m2]);
    if (rows.y.some((v) => v !== 0 && v !== 1)) return empty(res.title, res.subtitle, `The status variable (${dsTitle(t, st)}) must be 1 (patient) or 0 (control).`);
    const status = rows.y;
    const nP = status.filter((v) => v === 1).length;
    const nC = status.length - nP;
    if (nP < 2 || nC < 2) return empty(res.title, res.subtitle, "At least two patients and two controls with both markers are required.");
    const x1 = rows.X.map((x) => x[0]);
    const x2 = rows.X.map((x) => x[1]);
    r = S.rocComparePaired(x1, x2, status, { confidence: level });
    const rocOf = (x: number[]) => S.rocCurve(x.filter((_, k) => !status[k]), x.filter((_, k) => !!status[k]));
    rocs = [rocOf(x1), rocOf(x2)];
    res.subtitle = `Paired: ${name1} and ${name2} measured on the same ${status.length} subjects (${nC} controls, ${nP} patients) · Status = ${dsTitle(t, st)}`;
    detail = `paired DeLong test, z = ${fmt(r.z, 3)}`;
    if (rows.dropped) res.sections.push({ title: "Note", note: `${rows.dropped} row${rows.dropped === 1 ? " was" : "s were"} left out because a marker or the status is missing.` });
  } else {
    const st2 = o.eventVar2 ?? st;
    if (!inRange(st2) || st2 === m1 || st2 === m2) return empty(res.title, res.subtitle, "Choose a status variable for curve 2 that is not one of the markers.");
    const c1 = curve(m1, st);
    if (typeof c1 === "string") return empty(res.title, res.subtitle, c1);
    const c2 = curve(m2, st2);
    if (typeof c2 === "string") return empty(res.title, res.subtitle, c2);
    r = S.rocCompareUnpaired(c1, c2, level);
    rocs = [S.rocCurve(c1.controls, c1.patients), S.rocCurve(c2.controls, c2.patients)];
    res.subtitle = `Unpaired: ${name1} (status ${dsTitle(t, st)}) and ${name2} (status ${dsTitle(t, st2)}) measured on different subjects`;
    detail = `unpaired DeLong test, D = ${fmt(r.z, 3)}, df = ${fmt(r.df!, 4)}`;
  }
  const aucCI = (x: S.RocResult): string => (Number.isFinite(x.se) ? fmtCI(Math.max(0, x.auc - z * x.se), Math.min(1, x.auc + z * x.se)) : "—");
  res.sections.push({
    title: "Areas under the curves",
    table: {
      headers: ["Curve", "Area", "Std. Error (DeLong)", ciHead(level), "Direction"],
      rows: [
        [name1, fmt(r.auc1), fmt(rocs[0].se), aucCI(rocs[0]), r.direction1 === "higher" ? "Patients higher" : "Patients lower"],
        [name2, fmt(r.auc2), fmt(rocs[1].se), aucCI(rocs[1]), r.direction2 === "higher" ? "Patients higher" : "Patients lower"],
      ],
    },
  });
  res.sections.push({
    title: "Difference between the areas",
    rows: [
      ["Difference (curve 1 − curve 2)", fmt(r.difference)],
      ["Std. Error", fmt(r.se)],
      [`${pctText(level)} confidence interval`, fmtCI(r.ci[0], r.ci[1])],
      [r.paired ? "z" : "D", fmt(r.z)],
      ...(r.paired ? [] : ([["df (Welch-Satterthwaite)", fmt(r.df!)]] as Array<[string, string]>)),
      ...pRows(r.p, alpha),
    ],
    note: r.paired
      ? "DeLong et al. (1988) test for two correlated ROC curves: it accounts for both markers being measured on the same subjects."
      : "DeLong test for two independent ROC curves; the P value uses a t distribution with Welch-Satterthwaite degrees of freedom.",
    reportSentence: `The area under the ROC curve was ${fmt(r.auc1, 3)} for ${name1} and ${fmt(r.auc2, 3)} for ${name2} (difference ${fmt(r.difference, 3)}, ${ciHead(level)} ${fmt(r.ci[0], 3)} to ${fmt(r.ci[1], 3)}; ${detail}, ${pText(r.p)}).`,
  });
  if (r.direction1 !== r.direction2) res.warning = "The two markers point in opposite directions (patients higher for one, lower for the other); each area is computed in its own direction.";
  res.assumptions = [
    {
      name: "Enough subjects",
      ok: rocs.every((x) => x.nControls >= 10 && x.nPatients >= 10),
      detail: `Curve 1: ${rocs[0].nControls} controls, ${rocs[0].nPatients} patients; curve 2: ${rocs[1].nControls} controls, ${rocs[1].nPatients} patients.`,
    },
  ];
  return res;
}

function RocCompareOptions({ t, opts, set }: AnalysisOptionsProps) {
  const dsOptions = t.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }));
  return (
    <>
      <Field label="Subjects">
        <Select
          value={opts.rocUnpaired ? "unpaired" : "paired"}
          onChange={(v) => set({ rocUnpaired: v === "unpaired" })}
          width={260}
          options={[
            { value: "paired", label: "Same subjects (both markers on each row)" },
            { value: "unpaired", label: "Different subjects (each marker with its own status)" },
          ]}
        />
      </Field>
      <Field label={opts.rocUnpaired ? "Status of curve 1 (1 = patient, 0 = control)" : "Status (1 = patient, 0 = control)"}>
        <Select value={opts.eventVar ?? 0} onChange={(v) => set({ eventVar: v })} options={dsOptions} width={220} />
      </Field>
      <Field label="Marker 1">
        <Select value={opts.a ?? 0} onChange={(v) => set({ a: v })} options={dsOptions} width={220} />
      </Field>
      <Field label="Marker 2">
        <Select value={opts.b ?? 1} onChange={(v) => set({ b: v })} options={dsOptions} width={220} />
      </Field>
      {opts.rocUnpaired && (
        <Field label="Status of curve 2 (1 = patient, 0 = control)">
          <Select value={opts.eventVar2 ?? opts.eventVar ?? 0} onChange={(v) => set({ eventVar2: v })} options={dsOptions} width={220} />
        </Field>
      )}
      <div className="mt-2 text-[11.5px] text-[#607d8b]">
        {opts.rocUnpaired
          ? "Each marker is analyzed on the rows where it and its status are filled in, e.g. study 1 in the first rows and study 2 below it."
          : "One row per subject with both markers and the status: a paired comparison."}
      </div>
    </>
  );
}

function rocCompareDefaults(t: DataTable): AnalysisOptions {
  const bin = binaryColumns(t);
  const titles = t.datasets.map((d) => d.title.toLowerCase());
  const st = bin.find((i) => /status|disease|case|outcome|patient|group|event/.test(titles[i])) ?? bin[bin.length - 1] ?? t.datasets.length - 1;
  const rest = t.datasets.map((_, i) => i).filter((i) => i !== st);
  return { eventVar: st, a: rest[0] ?? 0, b: rest[1] ?? 1 };
}

// ---------------------------------------------------------------- catalog

export const CATEGORICAL_ANALYSES: AnalysisInfo[] = [
  {
    type: "mcnemar",
    label: "McNemar's test (paired yes/no outcomes)",
    category: "Counts & diagnostics",
    kinds: ["contingency"],
    description: "Paired binary outcomes (the same subjects measured twice, or matched pairs) in a 2×2 table: rows = first result (positive, negative), columns = second result (positive, negative). Exact and chi-square P values and the conditional odds ratio.",
    defaults: () => ({}),
    run: runMcNemar,
  },
  {
    type: "binomial",
    label: "Proportion: binomial test and confidence interval",
    category: "Counts & diagnostics",
    kinds: ["contingency"],
    description: "Confidence interval of a proportion (Clopper-Pearson, Wilson or Wald) and an exact binomial test against a hypothetical proportion. Each column is a group: one row counts successes (e.g. Cured) and the other rows failures.",
    defaults: () => ({ p0: 0.5, tails: "two", ciMethod: "clopper-pearson" }),
    run: runBinomial,
    Options: BinomialOptions,
  },
  {
    type: "mantelhaenszel",
    label: "Stratified 2×2 tables (Mantel-Haenszel)",
    category: "Counts & diagnostics",
    kinds: ["contingency"],
    description: "Pooled odds ratio and relative risk over several strata (e.g. age bands or centers), the Cochran-Mantel-Haenszel test and the Breslow-Day test of equal odds ratios. Layout: two columns (the groups) and two rows per stratum (event, no event), the row titles naming the stratum (e.g. \"Age < 50: died\", \"Age < 50: survived\").",
    defaults: () => ({ refGroup: 1, eventOutcome: 0 }),
    run: runMantelHaenszel,
    Options: MantelHaenszelOptions,
  },
  {
    type: "roccompare",
    label: "Compare two ROC curves",
    category: "Counts & diagnostics",
    kinds: ["multivar"],
    description: "DeLong test of the difference between two areas under the ROC curve, on a multiple-variables table with a 0/1 status column (1 = patient). Paired: two markers measured on the same subjects (one row each). Unpaired: each marker with its own status column (different subjects).",
    defaults: rocCompareDefaults,
    run: runRocCompare,
    Options: RocCompareOptions,
  },
];
