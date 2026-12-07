/**
 * Logic of the two standalone tools that need no data table: power and sample size, and correcting a pasted
 * list of P values. The dialogs (PowerDialog.tsx, PValueTool.tsx) only collect input and show these results.
 */
import * as S from "../stats";
import type { PCorrectionMethod, PCorrectionResult, PowerTails } from "../stats";

// ---------------------------------------------------------------- power and sample size

export type PowerDesign = "unpaired" | "paired" | "oneSample" | "anova" | "proportions" | "correlation" | "logrank";
export type PowerSolveFor = "power" | "n" | "effect";

export const POWER_DESIGNS: Array<{ id: PowerDesign; label: string }> = [
  { id: "unpaired", label: "Two independent groups (unpaired t test)" },
  { id: "paired", label: "Paired measurements (paired t test)" },
  { id: "oneSample", label: "One group vs. a value (one-sample t test)" },
  { id: "anova", label: "Three or more groups (one-way ANOVA)" },
  { id: "proportions", label: "Two proportions" },
  { id: "correlation", label: "Correlation" },
  { id: "logrank", label: "Survival curves (log-rank test)" },
];

export interface PowerSpec {
  design: PowerDesign;
  solveFor: PowerSolveFor;
  alpha: number;
  /** Ignored for ANOVA (always an F test). */
  tails: PowerTails;
  /** 0–1; used unless solving for power. */
  power: number;
  /** Subjects per group (unpaired, ANOVA, proportions), pairs (paired), subjects (one sample, correlation) or events (log-rank). */
  n: number;
  /**
   * The effect: difference in means (t tests), SD of the group means (ANOVA), proportion in group 2
   * (proportions), correlation coefficient, or hazard ratio (log-rank).
   */
  effect: number;
  /** Standard deviation (t tests: of the values or of the differences; ANOVA: within groups). */
  sd: number;
  /** Number of groups (ANOVA). */
  groups: number;
  /** Proportion in group 1 (proportions). */
  p1: number;
  /** Log-rank: chance that a subject has an event during the study (to turn events into subjects). */
  eventProbability: number;
}

export const DEFAULT_POWER_SPEC: PowerSpec = {
  design: "unpaired",
  solveFor: "n",
  alpha: 0.05,
  tails: "two",
  power: 0.8,
  n: 12,
  effect: 1,
  sd: 1,
  groups: 3,
  p1: 0.3,
  eventProbability: 1,
};

/** Default effect for each design (used when the design changes). */
export const DEFAULT_EFFECT: Record<PowerDesign, number> = { unpaired: 1, paired: 1, oneSample: 1, anova: 0.5, proportions: 0.5, correlation: 0.3, logrank: 1.8 };

export interface PowerSolution {
  /** n as solved (continuous) or given. */
  n: number;
  /** n rounded up for a real study (equals n when n was given). */
  nCeiling: number;
  effect: number;
  power: number;
  /** Total number of subjects (both / all groups; log-rank: subjects needed for the events). */
  total: number;
  /** Cohen's f (ANOVA) or the effect in SD units (t tests). */
  standardized?: number;
  sentence: string;
}

/** Lowest n each design allows. */
export function minN(design: PowerDesign): number {
  return design === "correlation" ? 4 : design === "logrank" ? 1 : 2;
}

/** Power at a given n and effect (the other settings from spec). */
export function powerAt(spec: PowerSpec, n: number, effect: number): number {
  const { alpha, tails } = spec;
  switch (spec.design) {
    case "unpaired":
    case "paired":
    case "oneSample":
      return S.powerTTest({ design: spec.design === "unpaired" ? "two" : spec.design === "paired" ? "paired" : "one", n, delta: effect, sd: spec.sd, alpha, tails }).power;
    case "anova":
      return S.powerAnova({ groups: spec.groups, n, betweenVar: effect * effect, withinVar: spec.sd * spec.sd, alpha }).power;
    case "proportions":
      return S.powerTwoProportions({ n, p1: spec.p1, p2: effect, alpha, tails }).power;
    case "correlation":
      return S.powerCorrelation({ n, r: effect, alpha, tails }).power;
    case "logrank":
      return S.powerLogRank({ events: n, hazardRatio: effect, alpha, tails, eventProbability: spec.eventProbability }).power;
  }
}

/** Reasons the input can't be solved (empty when it can). */
export function powerInputProblems(spec: PowerSpec): string[] {
  const out: string[] = [];
  if (!(spec.alpha > 0 && spec.alpha < 1)) out.push("Alpha must be between 0 and 1.");
  if (spec.solveFor !== "power" && !(spec.power > spec.alpha && spec.power < 1)) out.push("Power must be above alpha and below 100%.");
  if (spec.solveFor !== "n" && !(spec.n >= minN(spec.design))) out.push(`The sample size must be at least ${minN(spec.design)}.`);
  const t = spec.design === "unpaired" || spec.design === "paired" || spec.design === "oneSample";
  if ((t || spec.design === "anova") && !(spec.sd > 0)) out.push("The standard deviation must be above 0.");
  if (spec.design === "anova" && !(Number.isInteger(spec.groups) && spec.groups >= 2)) out.push("Enter 2 or more groups.");
  if (spec.design === "proportions" && !(spec.p1 > 0 && spec.p1 < 1)) out.push("The proportion in group 1 must be between 0 and 1.");
  if (spec.design === "logrank" && !(spec.eventProbability > 0 && spec.eventProbability <= 1)) out.push("The chance of an event must be between 0 and 1.");
  if (spec.solveFor !== "effect") {
    const e = spec.effect;
    if ((t || spec.design === "anova") && !(e > 0)) out.push(spec.design === "anova" ? "The SD of the group means must be above 0." : "The difference must be above 0.");
    if (spec.design === "proportions" && !(e > 0 && e < 1 && e !== spec.p1)) out.push("The proportion in group 2 must be between 0 and 1 and differ from group 1.");
    if (spec.design === "correlation" && !(Math.abs(e) > 0 && Math.abs(e) < 1)) out.push("The correlation must be between −1 and 1, and not 0.");
    if (spec.design === "logrank" && !(e > 0 && e !== 1)) out.push("The hazard ratio must be above 0 and not 1.");
  }
  if (spec.solveFor === "effect" && spec.design === "proportions" && powerAt(spec, spec.n, 1 - 1e-9) < spec.power) out.push("Even a proportion of 100% in group 2 can't be detected with this sample size.");
  return out;
}

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const num = (x: number, digits = 3) => String(Number(x.toPrecision(digits)));

/** "subjects per group", "pairs"… for n of the design. */
export function nUnit(design: PowerDesign, n: number): string {
  const one = n === 1;
  switch (design) {
    case "unpaired":
    case "anova":
    case "proportions":
      return one ? "subject per group" : "subjects per group";
    case "paired":
      return one ? "pair" : "pairs";
    case "oneSample":
    case "correlation":
      return one ? "subject" : "subjects";
    case "logrank":
      return one ? "event" : "events";
  }
}

/** The effect in words: "a difference of 1.5 SD", "proportions of 30% vs. 50%", "a hazard ratio of 1.8"… */
export function effectWords(spec: PowerSpec, effect: number): string {
  switch (spec.design) {
    case "unpaired":
    case "paired":
    case "oneSample": {
      const what = spec.design === "paired" ? "a mean difference" : spec.design === "oneSample" ? "a difference from the hypothetical value" : "a difference";
      return spec.sd === 1 ? `${what} of ${num(effect)} SD` : `${what} of ${num(effect)} (${num(effect / spec.sd)} SD)`;
    }
    case "anova": {
      const f = Math.sqrt((((spec.groups - 1) / spec.groups) * effect * effect) / (spec.sd * spec.sd));
      return `group means with an SD of ${num(effect)} (Cohen's f = ${num(f)})`;
    }
    case "proportions":
      return `proportions of ${pct(spec.p1)} vs. ${pct(effect)}`;
    case "correlation":
      return `a correlation of ${num(effect)}`;
    case "logrank":
      return `a hazard ratio of ${num(effect)}`;
  }
}

/** Solve the power question and describe the answer in one plain sentence. Throws when the input is invalid. */
export function solvePower(spec: PowerSpec): PowerSolution {
  const problems = powerInputProblems(spec);
  if (problems.length) throw new Error(problems[0]);
  const { alpha, tails } = spec;
  const n = spec.solveFor === "n" ? undefined : spec.n;
  const eff = spec.solveFor === "effect" ? undefined : spec.effect;
  const pw = spec.solveFor === "power" ? undefined : spec.power;
  let r: { n: number; effect: number; power: number };
  switch (spec.design) {
    case "unpaired":
    case "paired":
    case "oneSample": {
      const x = S.powerTTest({ design: spec.design === "unpaired" ? "two" : spec.design === "paired" ? "paired" : "one", n, delta: eff, sd: spec.sd, power: pw, alpha, tails });
      r = { n: x.n, effect: x.delta, power: x.power };
      break;
    }
    case "anova": {
      const x = S.powerAnova({ groups: spec.groups, n, betweenVar: eff === undefined ? undefined : eff * eff, withinVar: spec.sd * spec.sd, power: pw, alpha });
      r = { n: x.n, effect: Math.sqrt(x.betweenVar), power: x.power };
      break;
    }
    case "proportions": {
      const x = S.powerTwoProportions({ n, p1: spec.p1, p2: eff, power: pw, alpha, tails });
      r = { n: x.n, effect: x.p2, power: x.power };
      break;
    }
    case "correlation": {
      const x = S.powerCorrelation({ n, r: eff, power: pw, alpha, tails });
      r = { n: x.n, effect: Math.abs(x.r), power: x.power };
      break;
    }
    case "logrank": {
      const x = S.powerLogRank({ events: n, hazardRatio: eff, power: pw, alpha, tails, eventProbability: spec.eventProbability });
      r = { n: x.events, effect: x.hazardRatio, power: x.power };
      break;
    }
  }
  const nCeiling = spec.solveFor === "n" ? Math.max(minN(spec.design), Math.ceil(r.n - 1e-9)) : r.n;
  const groupsTimes = spec.design === "unpaired" || spec.design === "proportions" ? 2 : spec.design === "anova" ? spec.groups : 1;
  const total = spec.design === "logrank" ? Math.ceil(nCeiling / spec.eventProbability - 1e-9) : nCeiling * groupsTimes;
  const standardized = spec.design === "anova" ? Math.sqrt((((spec.groups - 1) / spec.groups) * r.effect * r.effect) / (spec.sd * spec.sd)) : ["unpaired", "paired", "oneSample"].includes(spec.design) ? r.effect / spec.sd : undefined;

  const nText = Number.isInteger(nCeiling) ? String(nCeiling) : num(nCeiling);
  let who = `${nText} ${nUnit(spec.design, nCeiling)}`;
  if (spec.design === "anova") who += ` in ${spec.groups} groups`;
  if (groupsTimes > 1 && spec.solveFor === "n") who += ` (${total} in total)`;
  if (spec.design === "logrank" && spec.eventProbability < 1) who += ` (about ${total} subjects, if ${pct(spec.eventProbability)} have an event)`;
  const test = spec.design === "anova" ? "" : ` (${tails === "two" ? "two-sided" : "one-sided"})`;
  const powerText = spec.solveFor === "n" ? `at least ${pct(r.power)}` : pct(r.power);
  const sentence = `With ${who}, ${effectWords(spec, r.effect)} would be detected with ${powerText} power at alpha = ${num(alpha)}${test}.`;
  return { n: r.n, nCeiling, effect: r.effect, power: r.power, total, standardized, sentence };
}

/** Points of the power-vs-n curve at the given effect: from the smallest n to a bit beyond the one in the answer. */
export function powerCurve(spec: PowerSpec, effect: number, nAnswer: number, points = 41): Array<{ n: number; power: number }> {
  const lo = minN(spec.design);
  const hi = Math.max(lo + 8, Math.ceil(nAnswer * 2));
  const out: Array<{ n: number; power: number }> = [];
  for (let i = 0; i < points; i++) {
    const n = lo + ((hi - lo) * i) / (points - 1);
    const p = powerAt(spec, n, effect);
    if (Number.isFinite(p)) out.push({ n, power: Math.max(0, Math.min(1, p)) });
  }
  return out;
}

// ---------------------------------------------------------------- correcting a list of P values

export interface PValueEntry {
  name: string;
  p: number;
  /** The line as typed, for lines that hold no valid P value. */
  problem?: string;
}

const NUM = String.raw`[<≤]?\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;

/**
 * Read P values typed or pasted one per line, optionally with a name first: "name<TAB>P" (also "name, P",
 * "name; P" or "name P"). Blank lines are skipped; "<0.0001" is read as 0.0001; a line without a P value
 * between 0 and 1 is kept with a problem note and left out of the correction.
 */
export function parsePValueList(text: string): PValueEntry[] {
  const out: PValueEntry[] = [];
  let k = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    k++;
    let name = "";
    let val = line;
    const tab = line.lastIndexOf("\t");
    if (tab >= 0) {
      name = line.slice(0, tab).replace(/\t+/g, " ").trim();
      val = line.slice(tab + 1).trim();
    } else {
      const m = new RegExp(`^(.*?\\S)[\\s;,]+(${NUM})$`).exec(line);
      if (m) [name, val] = [m[1].trim(), m[2]];
    }
    const p = new RegExp(`^${NUM}$`).test(val) ? Number(val.replace(/^[<≤]\s*/, "")) : NaN;
    if (Number.isFinite(p) && p >= 0 && p <= 1) out.push({ name: name || `P${k}`, p });
    else out.push({ name: name || `Line ${k}`, p: NaN, problem: Number.isFinite(p) ? `${val} is not between 0 and 1` : `“${val}” is not a number` });
  }
  return out;
}

export interface PValueRow {
  name: string;
  p: number;
  adjusted: number;
  discovery: boolean;
  problem?: string;
}

/** Correct the list and pair each entry with its adjusted P value and whether it is a discovery. */
export function correctPValueList(entries: PValueEntry[], method: PCorrectionMethod, alpha: number): { rows: PValueRow[]; result: PCorrectionResult } {
  const result = S.correctPValues(entries.map((e) => e.p), method, alpha);
  return { result, rows: entries.map((e, i) => ({ name: e.name, p: e.p, adjusted: result.adjusted[i], discovery: result.discovery[i], problem: e.problem })) };
}

/** P values for display: 4 significant digits (scientific notation below 0.0001). */
export function formatP(p: number): string {
  if (!Number.isFinite(p)) return "";
  if (p < 0.0001) return p === 0 ? "0" : p.toExponential(2);
  return String(Number(p.toPrecision(4)));
}

/** The table as tab-separated text (for pasting into a spreadsheet). */
export function pValueRowsTsv(rows: PValueRow[], method: PCorrectionMethod): string {
  const fdr = S.isFdrMethod(method);
  const head = ["Name", "P value", fdr ? "q value" : "Adjusted P", "Discovery"];
  // 12 significant digits: no floating-point noise such as 0.049999999999999996
  const v = (x: number) => (Number.isFinite(x) ? String(Number(x.toPrecision(12))) : "");
  const body = rows.map((r) => [r.name, v(r.p), v(r.adjusted), r.problem ? r.problem : r.discovery ? "Yes" : "No"]);
  return [head, ...body].map((r) => r.join("\t")).join("\n");
}
