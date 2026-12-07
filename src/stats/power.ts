/**
 * Power and sample size.
 *
 * Every function takes the design parameters and solves for whichever one of
 * power, n or effect size is left undefined (exactly one must be missing).
 * Results match R's power.t.test, power.anova.test and power.prop.test (with
 * their default strict = FALSE), and textbook formulas for correlation
 * (Fisher z) and the log-rank test (Schoenfeld).
 *
 * n is always the continuous solution; round it up (nCeiling) for a design.
 */
import { normCdf, normInv, tInv } from "./distributions";
import { brentSolve, fInvUpper, pfNoncentralUpper, ptNoncentral } from "./noncentral";

export type PowerTails = "two" | "one";

function checkOneMissing(vals: Record<string, number | undefined>): string {
  const missing = Object.entries(vals).filter(([, v]) => v == null || Number.isNaN(v));
  if (missing.length !== 1) throw new Error(`exactly one of ${Object.keys(vals).join(", ")} must be left blank`);
  return missing[0][0];
}

function solveIncreasing(f: (x: number) => number, target: number, lo: number, hi: number): number {
  // expand the bracket upward like R's uniroot(extendInt = "upX")
  let h = hi;
  for (let i = 0; i < 60 && f(h) < target; i++) h *= 2;
  return brentSolve((x) => f(x) - target, lo, h, 1e-10 * Math.max(1, Math.abs(h)));
}

// ------------------------------------------------------------------ t tests

export interface PowerTTestInput {
  /** "two" = two independent groups (n per group); "paired" or "one" = one sample of n (differences for paired). */
  design: "two" | "paired" | "one";
  /** Sample size (per group for two groups; number of pairs for paired). */
  n?: number;
  /** True difference in means (for paired: mean of the differences). */
  delta?: number;
  /** Standard deviation (for paired: SD of the differences). Default 1. */
  sd?: number;
  power?: number;
  alpha?: number;
  tails?: PowerTails;
  /** Count the rejection probability in the opposite tail too (two-tailed only), as R's strict = TRUE. */
  strict?: boolean;
}

export interface PowerTTestResult {
  design: "two" | "paired" | "one";
  n: number;
  nCeiling: number;
  delta: number;
  sd: number;
  power: number;
  alpha: number;
  tails: PowerTails;
  solvedFor: "n" | "delta" | "power";
}

/** Power of a t test (as R power.t.test). Leave exactly one of n, delta, power undefined. */
export function powerTTest(input: PowerTTestInput): PowerTTestResult {
  const sd = input.sd ?? 1;
  const alpha = input.alpha ?? 0.05;
  const tails = input.tails ?? "two";
  const tside = tails === "two" ? 2 : 1;
  const tsample = input.design === "two" ? 2 : 1;
  const powerAt = (n: number, delta: number) => {
    const nu = (n - 1) * tsample;
    const qu = tInv(1 - alpha / tside, nu);
    const ncp = (Math.sqrt(n / tsample) * delta) / sd;
    let p = 1 - ptNoncentral(qu, nu, ncp);
    if (input.strict && tside === 2) p += ptNoncentral(-qu, nu, ncp);
    return p;
  };
  const which = checkOneMissing({ n: input.n, delta: input.delta, power: input.power }) as "n" | "delta" | "power";
  let { n, delta, power } = input;
  if (which === "power") power = powerAt(n!, delta!);
  else if (which === "n") n = solveIncreasing((x) => powerAt(x, delta!), power!, 2, 1e3);
  else delta = solveIncreasing((x) => powerAt(n!, x), power!, sd * 1e-7, sd);
  return { design: input.design, n: n!, nCeiling: Math.ceil(n! - 1e-9), delta: delta!, sd, power: power!, alpha, tails, solvedFor: which };
}

// ------------------------------------------------------------------ one-way ANOVA

export interface PowerAnovaInput {
  groups: number;
  /** n per group */
  n?: number;
  /** Variance of the true group means (R's between.var, var() of the means with divisor k - 1). */
  betweenVar?: number;
  /** Within-group variance. */
  withinVar: number;
  power?: number;
  alpha?: number;
}

export interface PowerAnovaResult {
  groups: number;
  n: number;
  nCeiling: number;
  betweenVar: number;
  withinVar: number;
  power: number;
  alpha: number;
  /** Cohen's f = sqrt(((k-1)/k) · betweenVar / withinVar). */
  cohenF: number;
  solvedFor: "n" | "betweenVar" | "power";
}

/** Power of one-way ANOVA (as R power.anova.test). Leave exactly one of n, betweenVar, power undefined. */
export function powerAnova(input: PowerAnovaInput): PowerAnovaResult {
  const k = input.groups;
  const alpha = input.alpha ?? 0.05;
  const wv = input.withinVar;
  const powerAt = (n: number, bv: number) => {
    const lambda = (k - 1) * n * (bv / wv);
    const df1 = k - 1;
    const df2 = (n - 1) * k;
    return pfNoncentralUpper(fInvUpper(alpha, df1, df2), df1, df2, lambda);
  };
  const which = checkOneMissing({ n: input.n, betweenVar: input.betweenVar, power: input.power }) as PowerAnovaResult["solvedFor"];
  let { n, betweenVar, power } = input;
  if (which === "power") power = powerAt(n!, betweenVar!);
  else if (which === "n") n = solveIncreasing((x) => powerAt(x, betweenVar!), power!, 2, 100);
  else betweenVar = solveIncreasing((x) => powerAt(n!, x), power!, wv * 1e-7, wv);
  return {
    groups: k,
    n: n!,
    nCeiling: Math.ceil(n! - 1e-9),
    betweenVar: betweenVar!,
    withinVar: wv,
    power: power!,
    alpha,
    cohenF: Math.sqrt((((k - 1) / k) * betweenVar!) / wv),
    solvedFor: which,
  };
}

// ------------------------------------------------------------------ two proportions

export interface PowerPropInput {
  /** n per group */
  n?: number;
  p1: number;
  p2?: number;
  power?: number;
  alpha?: number;
  tails?: PowerTails;
  strict?: boolean;
}

export interface PowerPropResult {
  n: number;
  nCeiling: number;
  p1: number;
  p2: number;
  power: number;
  alpha: number;
  tails: PowerTails;
  solvedFor: "n" | "p2" | "power";
}

/** Power for comparing two proportions (as R power.prop.test). When solving for p2, the answer is above p1. */
export function powerTwoProportions(input: PowerPropInput): PowerPropResult {
  const alpha = input.alpha ?? 0.05;
  const tails = input.tails ?? "two";
  const tside = tails === "two" ? 2 : 1;
  const p1 = input.p1;
  const powerAt = (n: number, p2: number) => {
    const qu = normInv(1 - alpha / tside);
    const d = Math.abs(p1 - p2);
    const q1 = 1 - p1;
    const q2 = 1 - p2;
    const pbar = (p1 + p2) / 2;
    const qbar = 1 - pbar;
    const sdAlt = Math.sqrt(p1 * q1 + p2 * q2);
    const sdNull = Math.sqrt(2 * pbar * qbar);
    let p = normCdf((Math.sqrt(n) * d - qu * sdNull) / sdAlt);
    if (input.strict && tside === 2) p += normCdf((-Math.sqrt(n) * d - qu * sdNull) / sdAlt);
    return p;
  };
  const which = checkOneMissing({ n: input.n, p2: input.p2, power: input.power }) as PowerPropResult["solvedFor"];
  let { n, p2, power } = input;
  if (which === "power") power = powerAt(n!, p2!);
  else if (which === "n") n = solveIncreasing((x) => powerAt(x, p2!), power!, 2, 1e3);
  else p2 = brentSolve((x) => powerAt(n!, x) - power!, p1, 1, 1e-12);
  return { n: n!, nCeiling: Math.ceil(n! - 1e-9), p1, p2: p2!, power: power!, alpha, tails, solvedFor: which };
}

// ------------------------------------------------------------------ correlation

export interface PowerCorrelationInput {
  n?: number;
  /** True correlation coefficient (the sign is ignored). */
  r?: number;
  power?: number;
  alpha?: number;
  tails?: PowerTails;
}

export interface PowerCorrelationResult {
  n: number;
  nCeiling: number;
  r: number;
  power: number;
  alpha: number;
  tails: PowerTails;
  solvedFor: "n" | "r" | "power";
}

/**
 * Power to detect a correlation r ≠ 0 with Fisher's z approximation:
 * power = Φ(atanh|r| · sqrt(n − 3) − z₁₋α/tails), so n = ((z₁₋α/tails + z_power) / atanh r)² + 3.
 * (The tiny chance of rejecting in the wrong direction is ignored.)
 */
export function powerCorrelation(input: PowerCorrelationInput): PowerCorrelationResult {
  const alpha = input.alpha ?? 0.05;
  const tails = input.tails ?? "two";
  const za = normInv(1 - alpha / (tails === "two" ? 2 : 1));
  const which = checkOneMissing({ n: input.n, r: input.r, power: input.power }) as PowerCorrelationResult["solvedFor"];
  let { n, r, power } = input;
  if (which === "power") power = normCdf(Math.atanh(Math.abs(r!)) * Math.sqrt(n! - 3) - za);
  else if (which === "n") n = ((za + normInv(power!)) / Math.atanh(Math.abs(r!))) ** 2 + 3;
  else r = Math.tanh((za + normInv(power!)) / Math.sqrt(n! - 3));
  return { n: n!, nCeiling: Math.ceil(n! - 1e-9), r: r!, power: power!, alpha, tails, solvedFor: which };
}

// ------------------------------------------------------------------ log-rank

export interface PowerLogRankInput {
  /** Total number of events (deaths) needed in both groups together. */
  events?: number;
  /** Hazard ratio to detect (values below and above 1 are treated symmetrically). */
  hazardRatio?: number;
  power?: number;
  alpha?: number;
  tails?: PowerTails;
  /** Fraction of subjects in group 1 (default 0.5). */
  allocation?: number;
  /** Overall probability that a subject has an event during the study, to turn events into subjects (default 1). */
  eventProbability?: number;
}

export interface PowerLogRankResult {
  events: number;
  eventsCeiling: number;
  /** Subjects needed in total: events / eventProbability. */
  subjects: number;
  subjectsCeiling: number;
  /** Detectable hazard ratio (reported > 1 when solved for; 1/HR is equally detectable). */
  hazardRatio: number;
  power: number;
  alpha: number;
  tails: PowerTails;
  allocation: number;
  eventProbability: number;
  solvedFor: "events" | "hazardRatio" | "power";
}

/**
 * Log-rank test power by Schoenfeld's formula:
 * events = (z₁₋α/tails + z_power)² / (p (1 − p) (ln HR)²), with allocation fraction p.
 */
export function powerLogRank(input: PowerLogRankInput): PowerLogRankResult {
  const alpha = input.alpha ?? 0.05;
  const tails = input.tails ?? "two";
  const p = input.allocation ?? 0.5;
  const pe = input.eventProbability ?? 1;
  const za = normInv(1 - alpha / (tails === "two" ? 2 : 1));
  const which = checkOneMissing({ events: input.events, hazardRatio: input.hazardRatio, power: input.power }) as PowerLogRankResult["solvedFor"];
  let { events, hazardRatio, power } = input;
  if (which === "power") power = normCdf(Math.sqrt(events! * p * (1 - p)) * Math.abs(Math.log(hazardRatio!)) - za);
  else if (which === "events") events = (za + normInv(power!)) ** 2 / (p * (1 - p) * Math.log(hazardRatio!) ** 2);
  else hazardRatio = Math.exp((za + normInv(power!)) / Math.sqrt(events! * p * (1 - p)));
  const subjects = events! / pe;
  return {
    events: events!,
    eventsCeiling: Math.ceil(events! - 1e-9),
    subjects,
    subjectsCeiling: Math.ceil(subjects - 1e-9),
    hazardRatio: hazardRatio!,
    power: power!,
    alpha,
    tails,
    allocation: p,
    eventProbability: pe,
    solvedFor: which,
  };
}
