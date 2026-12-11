/**
 * Analysis family: groups. Each entry is a full AnalysisInfo with `run` (and optional `Options`),
 * built on the shared helpers in ../analysisKit (never import from ../analyses: that would be a cycle).
 *
 * New analyses: three-way ANOVA, two-way ANOVA with repeated measures on both factors,
 * equivalence / non-inferiority (TOST), two-sample Kolmogorov-Smirnov, and correcting a list of P values.
 */
import React from "react";
import type { AnalysisOptions, AnalysisSpec, DataTable } from "../../types";
import * as S from "../../stats";
import { stars } from "../../stats/descriptive";
import { all, rowFactorName, dsHasValues, dsTitle, empty, fmt, fmtCI, formatP, missingNMessage, pairProblem, tailText, type AnalysisInfo, type AnalysisOptionsProps, type ResultSection, type ResultSheet } from "../analysisKit";
import { columnValues, isSummaryMode, summarize, usable, usedRows } from "../tableData";
import { letter, subcolumnCount } from "../factory";
import { Check, Field, Select, TextInput } from "../../components/common";
import { alphaOf, equalSdCheck, normalityCheck, pRowA, pText, sigText, sphericityCheck, pct } from "./groupsKit";

// ------------------------------------------------------------------ shared bits

const sheet = (title: string, t: DataTable): ResultSheet => empty(title, `Data table: ${t.name}`);

/** Data sets chosen in the checklist that have values. */
const chosen = (t: DataTable, o: AnalysisOptions) => (o.datasets ?? all(t)).filter((i) => i < t.datasets.length && dsHasValues(t, i));

/** Rows of a grouped table that hold at least one value in the chosen data sets. */
function rowsWithValues(t: DataTable, dsList: number[]): number[] {
  const nSub = subcolumnCount(t);
  const out: number[] = [];
  for (let r = 0; r < usedRows(t); r++) if (dsList.some((ds) => Array.from({ length: nSub }, (_, s) => usable(t, ds, s, r)).some((v) => v != null))) out.push(r);
  return out;
}

const rowLabel = (t: DataTable, r: number) => t.rowTitles[r] || `Row ${r + 1}`;

/** A sheet that explains how to lay out the data (no result can be computed, but nothing is wrong with the table). */
function layoutHelp(res: ResultSheet, problem: string, how: string): ResultSheet {
  res.warning = problem;
  res.sections.push({ title: "How to arrange the data", note: how });
  return res;
}

/** Numeric input that allows a blank value. */
function NumBox({ value, onChange, width = 90 }: { value: number | null | undefined; onChange: (v: number | null) => void; width?: number }) {
  const [text, setText] = React.useState(value == null || !Number.isFinite(value) ? "" : String(value));
  return (
    <input
      className="rounded border border-sp-border bg-white px-2 py-0.5 text-[12px] outline-none focus:border-[#1a73e8]"
      style={{ width }}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const v = e.target.value.trim();
        if (v === "") onChange(null);
        else if (Number.isFinite(Number(v))) onChange(Number(v));
      }}
    />
  );
}

const dsOpts = (t: DataTable) => t.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }));

function TwoColumns({ t, opts, set, labels = ["Column A", "Column B"] }: AnalysisOptionsProps & { labels?: [string, string] }) {
  return (
    <>
      <Field label={labels[0]}>
        <Select value={opts.a ?? 0} onChange={(v) => set({ a: v })} options={dsOpts(t)} width={200} />
      </Field>
      <Field label={labels[1]}>
        <Select value={opts.b ?? 1} onChange={(v) => set({ b: v })} options={dsOpts(t)} width={200} />
      </Field>
    </>
  );
}

function FactorNames({ opts, set, names }: AnalysisOptionsProps & { names: string[] }) {
  const cur = names.map((n, i) => opts.factorNames?.[i] ?? n);
  return (
    <div className="flex flex-wrap gap-x-4">
      {cur.map((n, i) => (
        <Field key={i} label={`Factor ${i + 1} name`}>
          <TextInput value={n} width={130} onChange={(v) => set({ factorNames: cur.map((x, k) => (k === i ? v : x)) })} />
        </Field>
      ))}
    </div>
  );
}

const factorNames = (o: AnalysisOptions, defaults: string[]) => defaults.map((d, i) => (o.factorNames?.[i] ?? "").trim() || d);

// ------------------------------------------------------------------ three-way ANOVA

const THREEWAY_HOW =
  "Use a grouped table. Rows are the levels of the first factor (e.g. Drug, Vehicle). Name each data set with one level of the second and third factor separated by a slash, e.g. \"Male / Young\", \"Male / Old\", \"Female / Young\", \"Female / Old\", so that every combination appears once. Enter replicate values in the subcolumns.";

/** Split "B level / C level" data-set titles into a full factorial layout. */
export function parseThreeWayLayout(titles: string[]): { bLevels: string[]; cLevels: string[]; index: number[][] } | string {
  const parts = titles.map((s) => s.split("/").map((x) => x.trim()));
  const bad = parts.findIndex((p) => p.length !== 2 || !p[0] || !p[1]);
  if (bad >= 0) return `The data set title "${titles[bad]}" does not have the form "level of factor 2 / level of factor 3".`;
  const bLevels = [...new Set(parts.map((p) => p[0]))];
  const cLevels = [...new Set(parts.map((p) => p[1]))];
  if (bLevels.length < 2 || cLevels.length < 2) return "Factors 2 and 3 each need at least two levels.";
  const index = bLevels.map((b) => cLevels.map((c) => parts.findIndex((p) => p[0] === b && p[1] === c)));
  for (let i = 0; i < bLevels.length; i++)
    for (let j = 0; j < cLevels.length; j++) {
      if (index[i][j] < 0) return `No data set is titled "${bLevels[i]} / ${cLevels[j]}": every combination of factors 2 and 3 needs a data set.`;
      if (parts.filter((p) => p[0] === bLevels[i] && p[1] === cLevels[j]).length > 1) return `More than one data set is titled "${bLevels[i]} / ${cLevels[j]}".`;
    }
  return { bLevels, cLevels, index };
}

function runThreeWay(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = sheet("Three-way ANOVA", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "Three-way ANOVA needs raw replicate values.");
  const alpha = alphaOf(o);
  const dsList = chosen(t, o);
  const layout = parseThreeWayLayout(dsList.map((i) => t.datasets[i].title));
  if (typeof layout === "string") return layoutHelp(res, layout, THREEWAY_HOW);
  const rows = rowsWithValues(t, dsList);
  if (rows.length < 2) return layoutHelp(res, "The first factor (rows) needs at least two rows with values.", THREEWAY_HOW);
  const [fa, fb, fc] = factorNames(o, ["Factor A (rows)", "Factor B", "Factor C"]);
  const nSub = subcolumnCount(t);
  const cellValues = (r: number, ds: number) => Array.from({ length: nSub }, (_, s) => usable(t, ds, s, r)).filter((v): v is number => v != null);
  const data = rows.map((r) => layout.index.map((bRow) => bRow.map((k) => cellValues(r, dsList[k]))));
  const emptyCell = rows.flatMap((r, a) => layout.index.flatMap((bRow, b) => bRow.map((_, c) => (data[a][b][c].length ? null : `${rowLabel(t, r)} × ${layout.bLevels[b]} / ${layout.cLevels[c]}`)))).find((x) => x);
  if (emptyCell) return empty(res.title, res.subtitle, `Every cell needs at least one value; ${emptyCell} is empty.`);
  let r: S.ThreeWayAnovaResult;
  try {
    r = S.threeWayAnova(data, { factorNames: [fa, fb, fc] });
  } catch (e) {
    return empty(res.title, res.subtitle, `Three-way ANOVA needs replicate values in at least one cell (${(e as Error).message}).`);
  }
  const effects = r.table.slice(0, 7);
  const resid = r.table[7];
  const es = S.anovaEffectSizes(effects, resid, { totalSS: r.table[8].ss });
  const main: ResultSection = {
    title: "Source of Variation",
    table: {
      headers: ["Source of Variation", "% of total variation", "F (DFn, DFd)", "P value", "P value summary", `Significant (α = ${fmt(alpha)})?`, "Partial η²"],
      rows: effects.map((e, k) => [e.source, fmt(e.percentVariation), `${fmt(e.f)} (${e.df}, ${resid.df})`, formatP(e.p!), stars(e.p!), sigText(e.p!, alpha), fmt(es[k].partialEta2)]),
    },
    note: `Type III sums of squares (effect coding), so unbalanced designs are handled. ${r.balanced ? "The design is balanced." : "The design is unbalanced."}`,
    reportSentence: `Three-way ANOVA: ${effects.map((e, k) => `${e.source} F(${e.df}, ${resid.df}) = ${fmt(e.f)}, ${pText(e.p!)}, partial η² = ${fmt(es[k].partialEta2)}`).join("; ")}.`,
  };
  res.sections.push(main);
  res.sections.push({
    title: "ANOVA table",
    table: {
      headers: ["ANOVA table", "SS", "DF", "MS", "F", "P value"],
      rows: r.table.map((x) => [x.source, fmt(x.ss), fmt(x.df), Number.isNaN(x.ms) ? "" : fmt(x.ms), x.f !== undefined ? fmt(x.f) : "", x.p !== undefined ? formatP(x.p) : ""]),
    },
  });
  res.sections.push({
    title: "Cell means (n)",
    table: {
      headers: [fa, ...layout.bLevels.flatMap((b) => layout.cLevels.map((c) => `${b} / ${c}`))],
      rows: rows.map((row, a) => [rowLabel(t, row), ...layout.bLevels.flatMap((_, b) => layout.cLevels.map((__, c) => `${fmt(r.cellMeans[a][b][c])} (${r.cellNs[a][b][c]})`))]),
    },
  });
  res.sections.push({
    title: "Data summary",
    rows: [
      [`${fa}: levels`, rows.map((x) => rowLabel(t, x)).join(", ")],
      [`${fb}: levels`, layout.bLevels.join(", ")],
      [`${fc}: levels`, layout.cLevels.join(", ")],
      ["Number of values", String(r.cellNs.flat(2).reduce((s, n) => s + n, 0))],
    ],
  });
  const cells = data.flat(2);
  res.assumptions = [
    normalityCheck([{ label: "the residuals", values: cells.flatMap((c) => c.map((v) => v - S.mean(c))) }], alpha, "Normality of the residuals"),
    cells.every((c) => c.length >= 2) ? equalSdCheck(cells, alpha, "Consider transforming the data.") : { name: "Equal standard deviations (Brown-Forsythe)", ok: null, detail: "Needs at least two values in every cell." },
  ];
  return res;
}

function ThreeWayOptions(p: AnalysisOptionsProps) {
  return (
    <>
      <FactorNames {...p} names={["Factor A (rows)", "Factor B", "Factor C"]} />
      <div className="mt-1 text-[11.5px] text-[#607d8b]">{THREEWAY_HOW}</div>
    </>
  );
}

// ------------------------------------------------------------------ two-way RM on both factors

const RM2_HOW =
  "Use a grouped table. Rows are the levels of the first factor and data sets the levels of the second factor; every subject is measured in every row × data set combination. Each subcolumn is one subject: subcolumn 1 of every data set is the same subject, subcolumn 2 the next, and so on.";

function runRmTwoWayBoth(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = sheet("Two-way ANOVA, repeated measures on both factors", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "Repeated measures need raw values (one subcolumn per subject).");
  const alpha = alphaOf(o);
  const dsList = chosen(t, o);
  const rows = rowsWithValues(t, dsList);
  if (dsList.length < 2 || rows.length < 2) return layoutHelp(res, "Both factors need at least two levels (two rows and two data sets with values).", RM2_HOW);
  const [fa, fb] = factorNames(o, [rowFactorName({}, t), "Column factor"]);
  const nSub = subcolumnCount(t);
  const data: Array<Array<Array<number | null>>> = [];
  let partial = 0;
  for (let s = 0; s < nSub; s++) {
    const m = rows.map((r) => dsList.map((ds) => usable(t, ds, s, r)));
    const have = m.flat().filter((v) => v != null).length;
    if (!have) continue;
    if (have < rows.length * dsList.length) partial++;
    data.push(m);
  }
  let r: S.TwoWayRMBothResult;
  try {
    r = S.twoWayRMBothFactors(data, { factorNames: [fa, fb] });
  } catch {
    return layoutHelp(res, `At least two subjects (subcolumns) need a value in every cell; ${data.length - partial} found.`, RM2_HOW);
  }
  const mode = o.sphericity ?? "none";
  const effs: Array<[string, S.WithinEffect]> = [
    [fa, r.factorA],
    [fb, r.factorB],
    [`${fa} × ${fb}`, r.interaction],
  ];
  const chosenP = (w: S.WithinEffect) => {
    if (!w.sphericity) return { p: w.effect.p!, df1: w.effect.df, df2: w.error.df, how: "" };
    const useGG = mode === "gg" || (mode === "auto" && w.sphericity.mauchlyP < alpha);
    const c = useGG ? w.geisserGreenhouse : mode === "hf" ? w.huynhFeldt : null;
    return c ? { p: c.p, df1: c.df1, df2: c.df2, how: useGG ? "Geisser-Greenhouse" : "Huynh-Feldt" } : { p: w.effect.p!, df1: w.effect.df, df2: w.error.df, how: "" };
  };
  const peta = (w: S.WithinEffect) => w.effect.ss / (w.effect.ss + w.error.ss);
  res.sections.push({
    title: "Source of Variation",
    table: {
      headers: ["Source of Variation", "F (DFn, DFd)", "P value", "P value summary", `Significant (α = ${fmt(alpha)})?`, "Geisser-Greenhouse P", "Huynh-Feldt P", "Partial η²"],
      rows: effs.map(([name, w]) => {
        const c = chosenP(w);
        return [name + (c.how ? ` (${c.how})` : ""), `${fmt(w.effect.f)} (${fmt(c.df1)}, ${fmt(c.df2)})`, formatP(c.p), stars(c.p), sigText(c.p, alpha), w.sphericity ? formatP(w.geisserGreenhouse.p) : "—", w.sphericity ? formatP(w.huynhFeldt.p) : "—", fmt(peta(w))];
      }),
    },
    note: "Each effect is tested against its own subject × effect error term. Effects with two levels need no sphericity correction (—).",
    reportSentence: `Two-way repeated-measures ANOVA (both factors within subjects, n = ${r.n}): ${effs
      .map(([name, w]) => {
        const c = chosenP(w);
        return `${name} F(${fmt(c.df1)}, ${fmt(c.df2)}) = ${fmt(w.effect.f)}, ${pText(c.p)}${c.how ? ` (${c.how})` : ""}, partial η² = ${fmt(peta(w))}`;
      })
      .join("; ")}.`,
  });
  res.sections.push({
    title: "ANOVA table",
    table: {
      headers: ["ANOVA table", "SS", "DF", "MS", "F", "P value"],
      rows: r.table.map((x) => [x.source, fmt(x.ss), fmt(x.df), Number.isNaN(x.ms) ? "" : fmt(x.ms), x.f !== undefined ? fmt(x.f) : "", x.p !== undefined ? formatP(x.p) : ""]),
    },
  });
  const sphRows = effs.filter(([, w]) => w.sphericity);
  if (sphRows.length)
    res.sections.push({
      title: "Sphericity",
      table: {
        headers: ["Effect", "Mauchly's W", "P value", "Geisser-Greenhouse epsilon", "Huynh-Feldt epsilon"],
        rows: sphRows.map(([name, w]) => [name, fmt(w.sphericity!.mauchlyW), formatP(w.sphericity!.mauchlyP), fmt(w.sphericity!.ggEpsilon), fmt(w.sphericity!.hfEpsilon)]),
      },
    });
  res.sections.push({
    title: "Cell means",
    table: { headers: ["", ...dsList.map((i) => dsTitle(t, i))], rows: rows.map((row, a) => [rowLabel(t, row), ...dsList.map((_, b) => fmt(r.cellMeans[a][b]))]) },
  });
  res.sections.push({ title: "Data summary", rows: [["Complete subjects", String(r.n)], ["Subjects left out (missing values)", String(data.length - r.n)]] });
  res.assumptions = effs.map(([name, w]) => ({ ...sphericityCheck(w.sphericity, alpha), name: `Sphericity: ${name}` }));
  return res;
}

function RmTwoWayBothOptions(p: AnalysisOptionsProps) {
  const { opts, set } = p;
  return (
    <>
      <FactorNames {...p} names={["Row factor", "Column factor"]} />
      <Field label="Sphericity correction">
        <Select
          value={opts.sphericity ?? "none"}
          onChange={(v) => set({ sphericity: v })}
          width={260}
          options={[
            { value: "none", label: "None (assume sphericity)" },
            { value: "gg", label: "Geisser-Greenhouse" },
            { value: "hf", label: "Huynh-Feldt" },
            { value: "auto", label: "Automatic (Geisser-Greenhouse if Mauchly's test is significant)" },
          ]}
        />
      </Field>
      <div className="mt-1 text-[11.5px] text-[#607d8b]">{RM2_HOW}</div>
    </>
  );
}

// ------------------------------------------------------------------ equivalence / non-inferiority (TOST)

/** Default margins: ±20% of the mean of column A (rounded), only a starting point. */
function defaultMargin(t: DataTable, a: number): number {
  const m = isSummaryMode(t) ? summarize(t, a, 0)?.mean ?? NaN : S.mean(S.clean(columnValues(t, a)));
  const v = Math.abs(0.2 * m);
  if (!(v > 0) || !Number.isFinite(v)) return 1;
  return Number(v.toPrecision(2));
}

function runEquivalence(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = sheet("Equivalence test (two one-sided tests)", t);
  const a = o.a ?? 0;
  const b = o.b ?? 1;
  const bad = pairProblem(t, a, b);
  if (bad) return empty(res.title, res.subtitle, bad);
  const alpha = alphaOf(o);
  const nonInf = o.eqKind === "noninferiority";
  const m = defaultMargin(t, a);
  const lower = o.eqLower ?? -m;
  const upper = nonInf ? Infinity : o.eqUpper ?? m;
  if (!(lower < upper) || (!nonInf && !(lower < 0 && upper > 0))) return empty(res.title, res.subtitle, "The lower margin must be below zero and the upper margin above zero.");
  const summary = isSummaryMode(t);
  const nameA = dsTitle(t, a);
  const nameB = dsTitle(t, b);
  let r: S.EquivalenceResult;
  if (summary) {
    if (o.paired) return empty(res.title, res.subtitle, "A paired equivalence test needs raw values (matched rows).");
    const noN = missingNMessage(t, [a, b]);
    if (noN) return empty(res.title, res.subtitle, noN);
    const sa = summarize(t, a, 0);
    const sb = summarize(t, b, 0);
    if (!sa || !sb) return empty(res.title, res.subtitle, "Enter Mean, SD and N in the first row.");
    r = S.equivalenceUnpairedSummary(sa.mean, sa.sd, sa.n, sb.mean, sb.sd, sb.n, { lower, upper, welch: o.welch, alpha });
  } else if (o.paired) r = S.equivalencePaired(columnValues(t, a), columnValues(t, b), { lower, upper, alpha });
  else r = S.equivalenceUnpaired(columnValues(t, a), columnValues(t, b), { lower, upper, welch: o.welch, alpha });
  if (!Number.isFinite(r.se) || !(r.se > 0)) return empty(res.title, res.subtitle, "Each column needs at least two values that are not all identical.");
  res.title = nonInf ? "Non-inferiority test (one-sided t test against a margin)" : "Equivalence test (two one-sided tests)";
  const ciLevel = pct(1 - 2 * alpha);
  const design = o.paired ? "paired" : o.welch ? "unpaired, Welch" : "unpaired";
  const verdict = r.equivalent ? (nonInf ? "non-inferior" : "equivalent") : nonInf ? "not shown to be non-inferior" : "not shown to be equivalent";
  res.sections.push({ title: "Table Analyzed", rows: [["Column A", nameA], ["Column B", nameB], ["Design", design[0].toUpperCase() + design.slice(1)]] });
  res.sections.push({
    title: nonInf ? "Non-inferiority" : "Equivalence (TOST)",
    rows: [
      ["Difference (B - A)", fmt(r.difference)],
      ["SE of difference, df", `${fmt(r.se)}, ${fmt(r.df)}`],
      [nonInf ? "Non-inferiority margin (B - A must stay above)" : "Equivalence margins", nonInf ? fmt(lower) : `${fmt(lower)} to ${fmt(upper)}`],
      [`${ciLevel} CI of the difference (1 − 2α)`, fmtCI(r.ciLower, r.ciUpper)],
      ...(nonInf ? [] : ([["Test against the lower margin: t, P", `t=${fmt(r.tLower)}, P=${formatP(r.pLower)}`], ["Test against the upper margin: t, P", `t=${fmt(r.tUpper)}, P=${formatP(r.pUpper)}`]] as Array<[string, string]>)),
      [nonInf ? "P value (one-sided)" : "P value (the larger of the two)", formatP(r.p)],
      [`Conclusion (α = ${fmt(alpha)})`, `${nameB} is ${verdict} to ${nameA}`],
    ],
    note: nonInf
      ? `B is non-inferior when the lower limit of the ${ciLevel} CI of B - A lies above the margin (a one-sided test at alpha). Higher values are taken as better; for an outcome where lower is better, swap the columns.`
      : `Equivalence is shown when the ${ciLevel} CI of B - A lies entirely inside the margins, i.e. both one-sided tests are significant at alpha. Choose margins in advance: the largest difference you would consider unimportant.`,
    reportSentence: nonInf
      ? `${nameB} was ${verdict} to ${nameA} (margin ${fmt(lower)}): difference B − A = ${fmt(r.difference)}, ${ciLevel} CI ${fmtCI(r.ciLower, r.ciUpper)}; one-sided t test (${design}), t(${fmt(r.df)}) = ${fmt(r.tLower)}, ${pText(r.p)}.`
      : `${nameB} and ${nameA} were ${r.equivalent ? "equivalent" : "not shown to be equivalent"} within margins of ${fmt(lower)} to ${fmt(upper)}: difference B − A = ${fmt(r.difference)}, ${ciLevel} CI ${fmtCI(r.ciLower, r.ciUpper)}; two one-sided t tests (${design}), ${pText(r.p)}.`,
  });
  if (summary) res.assumptions = [{ name: "Normality of each group", ok: null, detail: "Can't be checked from summary data." }];
  else if (o.paired) {
    const ca = columnValues(t, a);
    const cb = columnValues(t, b);
    const d: number[] = [];
    for (let i = 0; i < Math.min(ca.length, cb.length); i++) if (ca[i] != null && cb[i] != null) d.push(cb[i]! - ca[i]!);
    res.assumptions = [normalityCheck([{ label: "the differences", values: d }], alpha, "Normality of the differences (B - A)")];
  } else {
    const A = S.clean(columnValues(t, a));
    const B = S.clean(columnValues(t, b));
    res.assumptions = [normalityCheck([{ label: nameA, values: A }, { label: nameB, values: B }], alpha), o.welch ? { name: "Equal standard deviations", ok: true, detail: "Not required (Welch's correction)." } : equalSdCheck([A, B], alpha)];
  }
  return res;
}

function EquivalenceOptions(p: AnalysisOptionsProps) {
  const { t, opts, set } = p;
  const m = defaultMargin(t, opts.a ?? 0);
  const nonInf = opts.eqKind === "noninferiority";
  return (
    <>
      <TwoColumns {...p} labels={["Column A (reference)", "Column B (test)"]} />
      <Field label="Question">
        <Select
          value={opts.eqKind ?? "equivalence"}
          onChange={(v) => set({ eqKind: v })}
          width={260}
          options={[
            { value: "equivalence", label: "Equivalence (B - A between two margins)" },
            { value: "noninferiority", label: "Non-inferiority (B - A above a margin)" },
          ]}
        />
      </Field>
      <Field label="Experimental design">
        <Select value={opts.paired ? "paired" : "unpaired"} onChange={(v) => set({ paired: v === "paired" })} options={[{ value: "unpaired", label: "Unpaired" }, { value: "paired", label: "Paired" }]} />
      </Field>
      {!opts.paired && <Check label="Welch's correction (do not assume equal SDs)" checked={!!opts.welch} onChange={(v) => set({ welch: v })} />}
      <Field label={nonInf ? "Non-inferiority margin (negative)" : "Lower margin for B - A"}>
        <NumBox value={opts.eqLower ?? -m} onChange={(v) => set({ eqLower: v ?? undefined })} />
      </Field>
      {!nonInf && (
        <Field label="Upper margin for B - A">
          <NumBox value={opts.eqUpper ?? m} onChange={(v) => set({ eqUpper: v ?? undefined })} />
        </Field>
      )}
      <div className="mt-1 text-[11.5px] text-[#607d8b]">The test uses the significance threshold below (alpha); the CI shown is the 1 − 2α interval. The suggested margins are ±20% of the mean of A: replace them with the smallest difference that matters in your field.</div>
    </>
  );
}

// ------------------------------------------------------------------ two-sample Kolmogorov-Smirnov

function runKs2(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = sheet("Kolmogorov-Smirnov test (two samples)", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "The Kolmogorov-Smirnov test needs raw values.");
  const a = o.a ?? 0;
  const b = o.b ?? 1;
  const bad = pairProblem(t, a, b);
  if (bad) return empty(res.title, res.subtitle, bad);
  const alpha = alphaOf(o);
  const alt = o.tails ?? "two";
  const r = S.ksTwoSample(columnValues(t, a), columnValues(t, b), { alternative: alt });
  const nameA = dsTitle(t, a);
  const nameB = dsTitle(t, b);
  res.sections.push({ title: "Table Analyzed", rows: [["Column A", nameA], ["Column B", nameB]] });
  res.sections.push({
    title: "Kolmogorov-Smirnov test",
    rows: [
      [alt === "two" ? "Kolmogorov-Smirnov D (largest gap between the cumulative distributions)" : "D (largest one-sided gap)", fmt(r.D)],
      ...pRowA(r.p, o),
      ["Exact or approximate P value?", r.exact ? "Exact" : "Approximate (asymptotic)"],
      ["One- or two-tailed P value?", alt === "two" ? "Two-tailed" : alt === "greater" ? "One-tailed (B tends to be larger)" : "One-tailed (B tends to be smaller)"],
      ["n (A, B)", `${r.nA}, ${r.nB}`],
      ["Ties", r.ties ? "Yes (the exact P accounts for them)" : "No"],
    ],
    note: "The test compares the whole distributions (location, spread and shape), not just medians.",
    reportSentence: `The distributions of ${nameA} (n = ${r.nA}) and ${nameB} (n = ${r.nB}) ${r.p < alpha ? "differed significantly" : "did not differ significantly"}; two-sample Kolmogorov-Smirnov test, D = ${fmt(r.D)}, ${pText(r.p)} (${tailText(alt).toLowerCase()}).`,
  });
  res.assumptions = [{ name: "Continuous data", ok: r.ties ? false : true, detail: r.ties ? "There are tied values; the exact P value counts them correctly, but the test is designed for continuous data." : "No tied values." }];
  res.brackets.push({ keyA: String(a), keyB: String(b), p: r.p, label: `${nameA} vs. ${nameB}` });
  return res;
}

function Ks2Options(p: AnalysisOptionsProps) {
  const { opts, set } = p;
  return (
    <>
      <TwoColumns {...p} />
      <Field label="P value">
        <Select
          value={opts.tails ?? "two"}
          onChange={(v) => set({ tails: v })}
          options={[
            { value: "two", label: "Two-tailed" },
            { value: "greater", label: "One-tailed (B tends to be larger)" },
            { value: "less", label: "One-tailed (B tends to be smaller)" },
          ]}
        />
      </Field>
    </>
  );
}

// ------------------------------------------------------------------ correct a list of P values

const P_METHODS: S.PCorrectionMethod[] = ["holmSidak", "holm", "hochberg", "bonferroni", "sidak", "bh", "by", "bky"];

function runPCorrect(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = sheet("Correct a list of P values", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "Enter the P values as single values (one per row).");
  const col = o.a ?? 0;
  if (!(col >= 0 && col < t.datasets.length)) return empty(res.title, res.subtitle, "Choose the column that holds the P values.");
  const alpha = alphaOf(o);
  const method = o.pMethod ?? "holmSidak";
  const fdr = S.isFdrMethod(method);
  const n = usedRows(t);
  const items: Array<{ row: number; label: string; p: number; raw: number | null }> = [];
  for (let r = 0; r < n; r++) {
    const v = usable(t, col, 0, r);
    if (v == null) continue;
    items.push({ row: r, label: t.rowTitles[r] || `Row ${r + 1}`, p: v, raw: v });
  }
  const invalid = items.filter((x) => !(x.p >= 0 && x.p <= 1));
  const valid = items.filter((x) => x.p >= 0 && x.p <= 1);
  res.subtitle = `${dsTitle(t, col)} — ${res.subtitle}`;
  if (!valid.length) {
    res.warning = `Column ${dsTitle(t, col)} has no values between 0 and 1, so there are no P values to correct.`;
    res.sections.push({ title: "How to enter the P values", note: "Put one P value per row in a single column of a column table, and type the name of each comparison as the row title." });
    return res;
  }
  const c = S.correctPValues(valid.map((x) => x.p), method, alpha);
  const nDisc = c.discovery.filter(Boolean).length;
  const order = valid.map((_, i) => i).sort((x, y) => valid[x].p - valid[y].p);
  const rankOf = new Array<number>(valid.length);
  order.forEach((i, k) => (rankOf[i] = k + 1));
  res.sections.push({
    title: "Method",
    rows: [
      ["Correction", S.P_CORRECTION_LABEL[method]],
      ["Controls", fdr ? "False discovery rate (FDR)" : "Family-wise error rate"],
      [fdr ? "Desired FDR (Q)" : "Alpha", fmt(alpha)],
      ["Number of P values", String(c.m)],
      [fdr ? "Number of discoveries" : "Number significant", String(nDisc)],
    ],
    reportSentence: `${c.m} P values were corrected for multiple comparisons with the ${S.P_CORRECTION_LABEL[method]} method (${fdr ? "Q" : "alpha"} = ${fmt(alpha)}); ${nDisc} ${nDisc === 1 ? "was" : "were"} ${fdr ? "discoveries" : "significant"}${nDisc ? ` (${valid.filter((_, i) => c.discovery[i]).map((x) => x.label).slice(0, 10).join(", ")}${nDisc > 10 ? ", …" : ""})` : ""}.`,
  });
  res.sections.push({
    title: fdr ? "Discoveries" : "Adjusted P values",
    table: {
      headers: ["Comparison", "P value", "Rank", fdr ? "q value" : "Adjusted P", fdr ? "Discovery?" : `Significant (α = ${fmt(alpha)})?`, "Summary"],
      rows: valid.map((x, i) => [x.label, formatP(x.p), String(rankOf[i]), formatP(c.adjusted[i]), c.discovery[i] ? "Yes" : "No", stars(c.adjusted[i])]),
    },
    note: method === "bky" ? "The two-stage method decides discoveries at Q directly; the q values are the smallest Q at which each P value becomes a discovery." : undefined,
  });
  if (invalid.length) res.sections.push({ title: "Left out", note: `${invalid.length} value${invalid.length === 1 ? " is" : "s are"} not between 0 and 1 and ${invalid.length === 1 ? "was" : "were"} left out: ${invalid.map((x) => `${x.label} (${fmt(x.p)})`).join(", ")}.` });
  res.assumptions = [
    {
      name: "Appropriate method for the P values",
      ok: null,
      detail: method === "by" ? "Benjamini-Yekutieli is valid under any dependence between the tests." : fdr ? "FDR methods assume independent or positively dependent tests." : method === "sidak" || method === "holmSidak" ? "Šídák-type methods assume independent (or positively dependent) tests; Bonferroni and Holm do not." : method === "hochberg" ? "Hochberg's step-up method assumes independent or positively dependent tests." : "Valid under any dependence between the tests.",
    },
  ];
  return res;
}

function PCorrectOptions({ t, opts, set }: AnalysisOptionsProps) {
  return (
    <>
      <Field label="Column with the P values">
        <Select value={opts.a ?? 0} onChange={(v) => set({ a: v })} options={dsOpts(t)} width={200} />
      </Field>
      <Field label="Method">
        <Select value={opts.pMethod ?? "holmSidak"} onChange={(v) => set({ pMethod: v })} width={300} options={P_METHODS.map((m) => ({ value: m, label: S.P_CORRECTION_LABEL[m] }))} />
      </Field>
      <div className="mt-1 text-[11.5px] text-[#607d8b]">One P value per row; the row titles name the comparisons. The significance threshold below is used as alpha (or as Q for the FDR methods).</div>
    </>
  );
}

// ------------------------------------------------------------------ catalog

export const GROUPS_ANALYSES: AnalysisInfo[] = [
  {
    type: "threeway",
    label: "Three-way ANOVA",
    category: "Compare groups",
    kinds: ["grouped"],
    description:
      "Three factors and all their interactions (Type III sums of squares, unbalanced designs allowed). Layout: a grouped table whose rows are the levels of factor A and whose data-set titles name a level of factor B and of factor C separated by a slash (e.g. \"Male / Young\"); replicates in subcolumns.",
    defaults: () => ({}),
    run: runThreeWay,
    Options: ThreeWayOptions,
    usesDatasetList: true,
  },
  {
    type: "rmtwowayboth",
    label: "Two-way ANOVA, repeated measures on both factors",
    category: "Compare groups",
    kinds: ["grouped"],
    description:
      "Every subject is measured at every combination of two factors (rows × data sets). Each subcolumn is one subject across all data sets. Each effect is tested against its own error term, with Mauchly's test and Geisser-Greenhouse / Huynh-Feldt corrections.",
    defaults: () => ({ sphericity: "none" }),
    run: runRmTwoWayBoth,
    Options: RmTwoWayBothOptions,
    usesDatasetList: true,
  },
  {
    type: "equivalence",
    label: "Equivalence / non-inferiority test",
    category: "Compare groups",
    kinds: ["column"],
    description: "Two one-sided t tests (TOST): is the difference between two columns (unpaired or paired) small enough to call them equivalent, or is B no worse than A by more than a margin?",
    defaults: (t) => ({ a: 0, b: 1, paired: false, welch: false, eqKind: "equivalence", eqLower: -defaultMargin(t, 0), eqUpper: defaultMargin(t, 0) }),
    run: runEquivalence,
    Options: EquivalenceOptions,
  },
  {
    type: "ks2",
    label: "Kolmogorov-Smirnov test (two samples)",
    category: "Compare groups",
    kinds: ["column"],
    description: "Nonparametric test of whether two unpaired columns come from the same distribution (any difference in location, spread or shape). Exact P values for small samples.",
    defaults: () => ({ a: 0, b: 1, tails: "two" }),
    run: runKs2,
    Options: Ks2Options,
  },
  {
    type: "pcorrect",
    label: "Correct a list of P values",
    category: "Compare groups",
    kinds: ["column"],
    description: "Adjust P values from several tests for multiple comparisons (Bonferroni, Šídák, Holm, Holm-Šídák, Hochberg, or FDR methods). Enter one P value per row in a column; row titles name the comparisons.",
    defaults: () => ({ a: 0, pMethod: "holmSidak" }),
    run: runPCorrect,
    Options: PCorrectOptions,
  },
];
