/**
 * Categorical data: exact and Monte Carlo Fisher test for r×c tables, McNemar,
 * binomial test and confidence intervals for a proportion, chi-square test for
 * trend, diagnostic-test summaries, 2×2 epidemiology (risk difference, NNT,
 * relative risk, odds ratio), Mantel-Haenszel with Breslow-Day, and the
 * expected-count check for chi-square tests. Pure functions, no UI.
 *
 * Conventions for 2×2 tables: `[[a, b], [c, d]]`, rows are groups (exposure,
 * treatment or test result) and columns are outcomes.
 */
import { betaInv, binomCdf, binomPmf, chi2Sf, logGamma, normInv } from "./distributions";

export type Table2x2 = [[number, number], [number, number]];
export type Alternative = "two.sided" | "less" | "greater";
export type ProportionCIMethod = "clopper-pearson" | "wilson" | "wald";

const zOf = (confidence: number) => normInv(1 - (1 - confidence) / 2);
const lfact = (n: number) => logGamma(n + 1);

// ------------------------------------------------------------------ proportions

/**
 * Confidence interval for a proportion k/n.
 * - "clopper-pearson": exact (as R binom.test).
 * - "wilson": score interval without continuity correction (as R prop.test(correct = FALSE)).
 * - "wald": p ± z·sqrt(p(1-p)/n), clipped to [0, 1].
 */
export function proportionCI(k: number, n: number, method: ProportionCIMethod = "clopper-pearson", confidence = 0.95): [number, number] {
  if (!(n > 0)) return [NaN, NaN];
  const p = k / n;
  if (method === "clopper-pearson") {
    const a = 1 - confidence;
    return [k === 0 ? 0 : betaInv(a / 2, k, n - k + 1), k === n ? 1 : betaInv(1 - a / 2, k + 1, n - k)];
  }
  const z = zOf(confidence);
  if (method === "wald") {
    const h = z * Math.sqrt((p * (1 - p)) / n);
    return [Math.max(0, p - h), Math.min(1, p + h)];
  }
  const den = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / den;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export interface BinomialTestResult {
  successes: number;
  n: number;
  /** Observed proportion. */
  estimate: number;
  /** Hypothesized proportion. */
  p0: number;
  p: number;
  alternative: Alternative;
  /** Clopper-Pearson interval (one-sided when the alternative is one-sided, as R). */
  ci: [number, number];
  wilsonCI: [number, number];
  waldCI: [number, number];
}

/** Exact binomial test of H0: proportion = p0 (as R binom.test, including its two-sided P). */
export function binomialTest(k: number, n: number, p0 = 0.5, alternative: Alternative = "two.sided", confidence = 0.95): BinomialTestResult {
  let p: number;
  if (alternative === "less") p = binomCdf(k, n, p0);
  else if (alternative === "greater") p = 1 - binomCdf(k - 1, n, p0);
  else {
    // R: sum the probabilities of all outcomes no more likely than the observed one
    const relErr = 1 + 1e-7;
    const d = binomPmf(k, n, p0);
    const m = n * p0;
    if (k === m) p = 1;
    else if (k < m) {
      let y = 0;
      for (let i = Math.ceil(m); i <= n; i++) if (binomPmf(i, n, p0) <= d * relErr) y++;
      p = binomCdf(k, n, p0) + (1 - binomCdf(n - y, n, p0));
    } else {
      let y = 0;
      for (let i = 0; i <= Math.floor(m); i++) if (binomPmf(i, n, p0) <= d * relErr) y++;
      p = binomCdf(y - 1, n, p0) + (1 - binomCdf(k - 1, n, p0));
    }
  }
  let ci: [number, number];
  if (alternative === "two.sided") ci = proportionCI(k, n, "clopper-pearson", confidence);
  else if (alternative === "less") ci = [0, k === n ? 1 : betaInv(confidence, k + 1, n - k)];
  else ci = [k === 0 ? 0 : betaInv(1 - confidence, k, n - k + 1), 1];
  return {
    successes: k,
    n,
    estimate: k / n,
    p0,
    p: Math.min(1, Math.max(0, p)),
    alternative,
    ci,
    wilsonCI: proportionCI(k, n, "wilson", confidence),
    waldCI: proportionCI(k, n, "wald", confidence),
  };
}

// ------------------------------------------------------------------ McNemar

export interface McNemarResult {
  /** Discordant counts: b = table[0][1], c = table[1][0]. */
  b: number;
  c: number;
  /** Chi-square with continuity correction (R mcnemar.test default). */
  chi2Corrected: number;
  pCorrected: number;
  /** Chi-square without continuity correction (R mcnemar.test(correct = FALSE)). */
  chi2: number;
  p: number;
  df: 1;
  /** Exact P: two-sided binomial test of b out of b + c with p = 0.5. */
  pExact: number;
  /** Conditional odds ratio b/c with an exact CI (Clopper-Pearson interval for b/(b+c), transformed). */
  oddsRatio: number;
  oddsRatioCI: [number, number];
}

/**
 * McNemar's test for paired binary data. `table` is [[both +, first + second −], [first − second +, both −]].
 */
export function mcnemar(table: Table2x2, confidence = 0.95): McNemarResult {
  const b = table[0][1];
  const c = table[1][0];
  const s = b + c;
  const chi2 = s > 0 ? (b - c) ** 2 / s : NaN;
  const chi2Corrected = s > 0 ? (Math.abs(b - c) - 1) ** 2 / s : NaN;
  const pExact = s > 0 ? binomialTest(b, s, 0.5).p : 1;
  const [lo, hi] = s > 0 ? proportionCI(b, s, "clopper-pearson", confidence) : [NaN, NaN];
  const toOR = (q: number) => (q >= 1 ? Infinity : q / (1 - q));
  return {
    b,
    c,
    chi2Corrected,
    pCorrected: chi2Sf(chi2Corrected, 1),
    chi2,
    p: chi2Sf(chi2, 1),
    df: 1,
    pExact,
    oddsRatio: c > 0 ? b / c : b > 0 ? Infinity : NaN,
    oddsRatioCI: [toOR(lo), toOR(hi)],
  };
}

// ------------------------------------------------------------------ Fisher r×c

export interface FisherRxCResult {
  /** Two-sided P (tables no more probable than the observed one, relative tolerance 1e-7, as R). */
  p: number;
  method: "exact" | "monte-carlo";
  /** Number of simulated tables (Monte Carlo only). */
  replicates?: number;
}

/** Log of the hypergeometric probability of a table given its margins. */
function tableLogProb(table: number[][]): number {
  const rows = table.map((r) => r.reduce((a, b) => a + b, 0));
  const cols = table[0].map((_, j) => table.reduce((s, r) => s + r[j], 0));
  const n = rows.reduce((a, b) => a + b, 0);
  let lp = -lfact(n);
  for (const r of rows) lp += lfact(r);
  for (const c of cols) lp += lfact(c);
  for (const r of table) for (const x of r) lp -= lfact(x);
  return lp;
}

const TOO_BIG = new Error("Fisher network too large");

/** Call `cb(x, −Σ log x_i!)` for every split x of `c` with 0 ≤ x_i ≤ rem_i. */
function forEachSplit(rem: number[], c: number, cb: (x: number[], lv: number) => void) {
  const R = rem.length;
  const x = new Array(R).fill(0);
  const suffix = new Array(R + 1).fill(0);
  for (let i = R - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + rem[i];
  const rec = (i: number, left: number, lv: number) => {
    if (i === R - 1) {
      if (left > rem[i]) return;
      x[i] = left;
      cb(x, lv - lfact(left));
      return;
    }
    const lo = Math.max(0, left - suffix[i + 1]);
    const hi = Math.min(rem[i], left);
    for (let v = lo; v <= hi; v++) {
      x[i] = v;
      rec(i + 1, left - v, lv - lfact(v));
    }
  };
  rec(0, c, 0);
}

/**
 * Exact longest and shortest remaining paths of the network: the maximum and
 * minimum of −Σ log x! over all ways to fill columns j… given the remaining row
 * margins `rem` (sorted), memoized by state; plus the log of the sum over all
 * completions of exp(−Σ log x!) = N'! / (Π rem! Π col!).
 */
function makeFutureBounds(cols: number[], limit: number, deadline: number) {
  const memo = new Map<string, { maxB: number; minB: number }>();
  const extremes = (rem: number[], j: number): { maxB: number; minB: number } => {
    if (j === cols.length) return { maxB: 0, minB: 0 };
    if (j === cols.length - 1) {
      const v = -rem.reduce((s, r) => s + lfact(r), 0);
      return { maxB: v, minB: v };
    }
    const key = j + "|" + rem.join(",");
    const hit = memo.get(key);
    if (hit) return hit;
    let maxB = -Infinity;
    let minB = Infinity;
    forEachSplit(rem, cols[j], (x, lv) => {
      const nr = rem.map((r, k) => r - x[k]).sort((a, b) => a - b);
      const f = extremes(nr, j + 1);
      if (lv + f.maxB > maxB) maxB = lv + f.maxB;
      if (lv + f.minB < minB) minB = lv + f.minB;
    });
    const out = { maxB, minB };
    memo.set(key, out);
    if (memo.size > limit || (memo.size % 256 === 0 && Date.now() > deadline)) throw TOO_BIG;
    return out;
  };
  return (rem: number[], j: number) => {
    let logTotal = 0;
    let nLeft = 0;
    for (let k = j; k < cols.length; k++) {
      nLeft += cols[k];
      logTotal -= lfact(cols[k]);
    }
    logTotal += lfact(nLeft);
    for (const r of rem) logTotal -= lfact(r);
    return { ...extremes(rem, j), logTotal };
  };
}

/**
 * Fisher's exact test for an r×c table (as R fisher.test). Uses a column-by-column
 * network: tables that share the same remaining row margins are merged, keyed by
 * their partial probability. Returns null when the work exceeds `maxWork`
 * (stored nodes) or takes longer than `maxMillis` (default 2000 ms); use
 * `fisherMonteCarlo` then.
 */
export function fisherExactRxC(tableIn: number[][], opts: { maxWork?: number; maxMillis?: number } = {}): FisherRxCResult | null {
  const maxWork = opts.maxWork ?? 2_000_000;
  const deadline = Date.now() + (opts.maxMillis ?? 2000);
  // Drop empty rows/columns; put the shorter dimension in the rows.
  let t = tableIn.filter((r) => r.some((x) => x > 0));
  if (t.length === 0) return { p: 1, method: "exact" };
  const keepCols = t[0].map((_, j) => t.some((r) => r[j] > 0));
  t = t.map((r) => r.filter((_, j) => keepCols[j]));
  if (t.length > t[0].length) t = t[0].map((_, j) => t.map((r) => r[j]));
  if (t.length < 2 || t[0].length < 2) return { p: 1, method: "exact" };
  const rows = t.map((r) => r.reduce((a, b) => a + b, 0));
  const cols = t[0].map((_, j) => t.reduce((s, r) => s + r[j], 0));
  // Order columns largest first: the last ones are then cheap and determined.
  cols.sort((a, b) => b - a);
  const n = rows.reduce((a, b) => a + b, 0);
  let lconst = -lfact(n);
  for (const r of rows) lconst += lfact(r);
  for (const c of cols) lconst += lfact(c);
  const lObs = tableLogProb(t);
  const target = lObs + Math.log1p(1e-7);
  // states: key = sorted remaining row margins; value = Map<rounded partial log value, {lv, count}>
  type Entry = { lv: number; w: number };
  let states = new Map<string, { rem: number[]; paths: Map<number, Entry> }>();
  const startRem = [...rows].sort((a, b) => a - b);
  states.set(startRem.join(","), {
    rem: startRem,
    paths: new Map([[0, { lv: 0, w: 1 }]]),
  });
  let work = 0;
  let pAcc = 0;
  const bounds = makeFutureBounds(cols, maxWork, deadline);
  try {
    for (let j = 0; j < cols.length; j++) {
      const next = new Map<string, { rem: number[]; paths: Map<number, Entry> }>();
      const cj = cols[j];
      for (const { rem, paths: allPaths } of states.values()) {
        // Prune with bounds on the rest of the path: if even the most probable
        // completion is no more probable than the observed table, every completion
        // counts (their total has a closed form); if even the least probable one is
        // more probable, none does.
        const { maxB, minB, logTotal } = bounds(rem, j);
        const paths = new Map<number, Entry>();
        for (const [k, e] of allPaths) {
          if (lconst + e.lv + maxB <= target) pAcc += e.w * Math.exp(lconst + e.lv + logTotal);
          else if (lconst + e.lv + minB <= target) paths.set(k, e);
        }
        if (!paths.size) continue;
        forEachSplit(rem, cj, (x, add) => {
          const nr = rem.map((r, k) => r - x[k]).sort((a, b) => a - b);
          const nb = bounds(nr, j + 1);
          let st: { rem: number[]; paths: Map<number, Entry> } | undefined;
          for (const e of paths.values()) {
            const v = e.lv + add;
            // resolve the path right away when the bounds decide it
            if (lconst + v + nb.maxB <= target) {
              pAcc += e.w * Math.exp(lconst + v + nb.logTotal);
              continue;
            }
            if (lconst + v + nb.minB > target) continue;
            if (!st) {
              const key = nr.join(",");
              st = next.get(key);
              if (!st) {
                st = { rem: nr, paths: new Map() };
                next.set(key, st);
              }
            }
            const k = Math.round(v * 1e9);
            const cur = st.paths.get(k);
            if (cur) cur.w += e.w;
            else {
              st.paths.set(k, { lv: v, w: e.w });
              work++;
            }
          }
        });
        if (work > maxWork || Date.now() > deadline) return null;
      }
      states = next;
    }
  } catch (e) {
    if (e === TOO_BIG) return null;
    throw e;
  }
  let p = pAcc;
  for (const { paths } of states.values()) for (const e of paths.values()) if (lconst + e.lv <= target) p += e.w * Math.exp(lconst + e.lv);
  return { p: Math.min(1, p), method: "exact" };
}

/** Small seeded PRNG (mulberry32): reproducible Monte Carlo results. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Monte Carlo P for Fisher's test on an r×c table: random tables with the same
 * margins (random permutation of the column labels), P = (1 + #{sim ≤ obs}) / (B + 1)
 * as R fisher.test(simulate.p.value = TRUE). Seeded, so results are reproducible
 * (but not identical to R, whose random number stream differs).
 */
export function fisherMonteCarlo(table: number[][], opts: { replicates?: number; seed?: number } = {}): FisherRxCResult {
  const B = opts.replicates ?? 10000;
  const rand = seededRandom(opts.seed ?? 12345);
  const R = table.length;
  const C = table[0].length;
  const rows = table.map((r) => r.reduce((a, b) => a + b, 0));
  const labels: number[] = [];
  table[0].forEach((_, j) => {
    const cj = table.reduce((s, r) => s + r[j], 0);
    for (let k = 0; k < cj; k++) labels.push(j);
  });
  const n = labels.length;
  const maxN = n + 1;
  const lf = new Float64Array(maxN + 1);
  for (let i = 2; i <= maxN; i++) lf[i] = lf[i - 1] + Math.log(i);
  const stat = (tab: number[][]) => {
    let s = 0;
    for (const r of tab) for (const x of r) s -= lf[x];
    return s;
  };
  const obs = stat(table);
  const almost1 = 1 + 64 * Number.EPSILON;
  let count = 0;
  const cell = Array.from({ length: R }, () => new Array(C).fill(0));
  for (let b = 0; b < B; b++) {
    // Fisher-Yates shuffle
    for (let i = n - 1; i > 0; i--) {
      const k = Math.floor(rand() * (i + 1));
      const tmp = labels[i];
      labels[i] = labels[k];
      labels[k] = tmp;
    }
    for (const r of cell) r.fill(0);
    let pos = 0;
    for (let i = 0; i < R; i++) for (let k = 0; k < rows[i]; k++) cell[i][labels[pos++]]++;
    if (stat(cell) <= obs / almost1) count++;
  }
  return { p: (1 + count) / (B + 1), method: "monte-carlo", replicates: B };
}

/** Fisher's test for any r×c table: exact when feasible, otherwise Monte Carlo. */
export function fisherRxC(
  table: number[][],
  opts: {
    maxWork?: number;
    maxMillis?: number;
    replicates?: number;
    seed?: number;
    simulate?: boolean;
  } = {},
): FisherRxCResult {
  if (!opts.simulate) {
    const ex = fisherExactRxC(table, opts);
    if (ex) return ex;
  }
  return fisherMonteCarlo(table, opts);
}

// ------------------------------------------------------------------ trend

export interface TrendTestResult {
  /** Chi-square for linear trend (Cochran-Armitage, as R prop.trend.test), df = 1. */
  chi2: number;
  p: number;
  /** Signed z = sqrt(chi2) with the sign of the slope (positive: proportion rises with the score). */
  z: number;
  /** Chi-square for departure from linear trend (overall chi-square minus trend), df = k − 2. */
  departure: { chi2: number; df: number; p: number };
}

/**
 * Chi-square test for trend in proportions (Cochran-Armitage).
 * `successes[i]` out of `totals[i]` in ordered group i, with scores (default 1, 2, …).
 */
export function trendTest(successes: number[], totals: number[], scores?: number[]): TrendTestResult {
  const k = successes.length;
  const s = scores ?? successes.map((_, i) => i + 1);
  const N = totals.reduce((a, b) => a + b, 0);
  const X = successes.reduce((a, b) => a + b, 0);
  const pbar = X / N;
  let T = 0;
  let sns = 0;
  let sns2 = 0;
  let overall = 0;
  for (let i = 0; i < k; i++) {
    T += s[i] * (successes[i] - totals[i] * pbar);
    sns += totals[i] * s[i];
    sns2 += totals[i] * s[i] * s[i];
    const e = totals[i] * pbar;
    if (totals[i] > 0) overall += (successes[i] - e) ** 2 / (e * (1 - pbar));
  }
  const v = pbar * (1 - pbar) * (sns2 - (sns * sns) / N);
  const chi2 = (T * T) / v;
  const dep = Math.max(0, overall - chi2);
  return {
    chi2,
    p: chi2Sf(chi2, 1),
    z: Math.sign(T) * Math.sqrt(chi2),
    departure: { chi2: dep, df: k - 2, p: k > 2 ? chi2Sf(dep, k - 2) : NaN },
  };
}

// ------------------------------------------------------------------ expected counts

export interface ExpectedCountCheck {
  expected: number[][];
  minExpected: number;
  /** Number and share of cells with expected count < 5. */
  cellsBelow5: number;
  fractionBelow5: number;
  /** Any expected count < 1. */
  anyBelow1: boolean;
  /** Cochran's rule failed: more than 20% of cells below 5 or any below 1. */
  warn: boolean;
}

/** Expected counts under independence and Cochran's rule of thumb, so the UI can warn. */
export function expectedCountCheck(table: number[][]): ExpectedCountCheck {
  const rows = table.map((r) => r.reduce((a, b) => a + b, 0));
  const cols = table[0].map((_, j) => table.reduce((s, r) => s + r[j], 0));
  const n = rows.reduce((a, b) => a + b, 0);
  const expected = rows.map((r) => cols.map((c) => (r * c) / n));
  const flat = expected.flat();
  const cellsBelow5 = flat.filter((e) => e < 5).length;
  const minExpected = Math.min(...flat);
  const fractionBelow5 = cellsBelow5 / flat.length;
  return {
    expected,
    minExpected,
    cellsBelow5,
    fractionBelow5,
    anyBelow1: minExpected < 1,
    warn: fractionBelow5 > 0.2 || minExpected < 1,
  };
}

// ------------------------------------------------------------------ diagnostic tests

export interface EstimateCI {
  estimate: number;
  ci: [number, number];
}

export interface DiagnosticResult {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  /** Method used for the CIs of sensitivity, specificity, PPV, NPV and accuracy. */
  ciMethod: ProportionCIMethod;
  sensitivity: EstimateCI;
  specificity: EstimateCI;
  /** From the table, or at `prevalence` when given (then with a logit CI, Mercaldo et al. 2007). */
  ppv: EstimateCI;
  npv: EstimateCI;
  /** Prevalence used for PPV/NPV (the sample prevalence when none was given). */
  prevalence: number;
  /** LR+ = sens/(1 − spec), LR− = (1 − sens)/spec, log-method CI (Simel et al. 1991). */
  lrPositive: EstimateCI;
  lrNegative: EstimateCI;
  accuracy: EstimateCI;
  /** Youden J = sens + spec − 1, Wald CI. */
  youden: EstimateCI;
  /** Diagnostic odds ratio (tp·tn)/(fp·fn), Woolf logit CI. */
  diagnosticOddsRatio: EstimateCI;
}

/**
 * Diagnostic test summary from a 2×2 table: test result (rows: positive,
 * negative) by true condition (columns: present, absent), i.e. [[tp, fp], [fn, tn]].
 */
export function diagnosticTest(
  table: Table2x2,
  opts: {
    prevalence?: number;
    ciMethod?: ProportionCIMethod;
    confidence?: number;
  } = {},
): DiagnosticResult {
  const [[tp, fp], [fn, tn]] = table;
  const method = opts.ciMethod ?? "clopper-pearson";
  const conf = opts.confidence ?? 0.95;
  const z = zOf(conf);
  const prop = (k: number, n: number): EstimateCI => ({
    estimate: n > 0 ? k / n : NaN,
    ci: proportionCI(k, n, method, conf),
  });
  const nD = tp + fn;
  const nN = fp + tn;
  const N = nD + nN;
  const sens = tp / nD;
  const spec = tn / nN;
  const logCI = (est: number, se: number): [number, number] =>
    Number.isFinite(se) && est > 0 && Number.isFinite(est) ? [Math.exp(Math.log(est) - z * se), Math.exp(Math.log(est) + z * se)] : [NaN, NaN];
  let ppv: EstimateCI;
  let npv: EstimateCI;
  let prevalence = nD / N;
  if (opts.prevalence != null) {
    prevalence = opts.prevalence;
    const pr = prevalence;
    const expit = (x: number) => 1 / (1 + Math.exp(-x));
    const lp = Math.log((sens * pr) / ((1 - spec) * (1 - pr)));
    const vp = (1 - sens) / (sens * nD) + spec / ((1 - spec) * nN);
    const ln = Math.log((spec * (1 - pr)) / ((1 - sens) * pr));
    const vn = (1 - spec) / (spec * nN) + sens / ((1 - sens) * nD);
    const ciL = (l: number, v: number): [number, number] =>
      Number.isFinite(l) && Number.isFinite(v) ? [expit(l - z * Math.sqrt(v)), expit(l + z * Math.sqrt(v))] : [NaN, NaN];
    ppv = {
      estimate: (sens * pr) / (sens * pr + (1 - spec) * (1 - pr)),
      ci: ciL(lp, vp),
    };
    npv = {
      estimate: (spec * (1 - pr)) / (spec * (1 - pr) + (1 - sens) * pr),
      ci: ciL(ln, vn),
    };
  } else {
    ppv = prop(tp, tp + fp);
    npv = prop(tn, tn + fn);
  }
  const lrp = sens / (1 - spec);
  const lrn = (1 - sens) / spec;
  const j = sens + spec - 1;
  const seJ = Math.sqrt((sens * (1 - sens)) / nD + (spec * (1 - spec)) / nN);
  const dor = (tp * tn) / (fp * fn);
  return {
    tp,
    fp,
    fn,
    tn,
    ciMethod: method,
    sensitivity: prop(tp, nD),
    specificity: prop(tn, nN),
    ppv,
    npv,
    prevalence,
    lrPositive: {
      estimate: lrp,
      ci: logCI(lrp, Math.sqrt(1 / tp - 1 / nD + 1 / fp - 1 / nN)),
    },
    lrNegative: {
      estimate: lrn,
      ci: logCI(lrn, Math.sqrt(1 / fn - 1 / nD + 1 / tn - 1 / nN)),
    },
    accuracy: prop(tp + tn, N),
    youden: { estimate: j, ci: [j - z * seJ, j + z * seJ] },
    diagnosticOddsRatio: {
      estimate: dor,
      ci: logCI(dor, Math.sqrt(1 / tp + 1 / fp + 1 / fn + 1 / tn)),
    },
  };
}

// ------------------------------------------------------------------ epidemiology

export interface Orientation {
  /** Row index (0 or 1) of the reference (control/unexposed) group. Default 1: the second row. */
  referenceRow?: 0 | 1;
  /** Column index (0 or 1) of the outcome of interest (the event). Default 0: the first column. */
  eventColumn?: 0 | 1;
}

/** Reorder a 2×2 table to [[comparison event, comparison no-event], [reference event, reference no-event]]. */
export function orient2x2(table: Table2x2, o: Orientation = {}): Table2x2 {
  const refRow = o.referenceRow ?? 1;
  const ev = o.eventColumn ?? 0;
  const row = (i: number): [number, number] => [table[i][ev], table[i][1 - ev]];
  return [row(1 - refRow), row(refRow)];
}

export interface NNTResult {
  /** 1/|risk difference|. */
  value: number;
  /** "benefit": the comparison group has fewer events (NNTB); "harm": more events (NNTH). */
  type: "benefit" | "harm" | "none";
  /** CI when the risk-difference CI excludes 0: [low, high] of the same type. */
  ci: [number, number] | null;
  /**
   * When the risk-difference CI includes 0, the NNT CI runs from NNTH `nnth`
   * through infinity to NNTB `nntb` (Altman 1998).
   */
  crossing: { nnth: number; nntb: number } | null;
}

export interface Epi2x2Result {
  /** The table after orientation: [[a, b], [c, d]], row 1 comparison, row 2 reference, column 1 event. */
  table: Table2x2;
  riskComparison: number;
  riskReference: number;
  /** Risk difference (attributable risk) comparison − reference. */
  riskDifference: number;
  /** Newcombe hybrid score CI (method 10, from Wilson intervals without continuity correction). */
  riskDifferenceCI: [number, number];
  /** Wald CI for the risk difference. */
  riskDifferenceWaldCI: [number, number];
  /** Number needed to treat (event taken as the bad outcome), from the Newcombe CI. */
  nnt: NNTResult;
  /** Relative risk with the Katz log CI. */
  relativeRisk: number;
  relativeRiskCI: [number, number];
  /** Odds ratio with the Woolf logit CI. */
  oddsRatio: number;
  oddsRatioCI: [number, number];
  /** True when a zero cell made us add 0.5 to every cell for the RR and OR (not for risks/RD). */
  haldane: boolean;
}

/** Number needed to treat from a risk difference (comparison − reference) and its CI. */
export function numberNeededToTreat(rd: number, ci: [number, number]): NNTResult {
  // Absolute risk reduction: positive when the comparison group has fewer events
  const arr = -rd;
  const [lo, hi] = [-ci[1], -ci[0]];
  const type = arr > 0 ? "benefit" : arr < 0 ? "harm" : "none";
  const value = 1 / Math.abs(arr);
  if (lo > 0) return { value, type, ci: [1 / hi, 1 / lo], crossing: null };
  if (hi < 0)
    return {
      value,
      type,
      ci: [1 / Math.abs(lo), 1 / Math.abs(hi)],
      crossing: null,
    };
  return {
    value,
    type,
    ci: null,
    crossing: {
      nnth: lo < 0 ? 1 / Math.abs(lo) : Infinity,
      nntb: hi > 0 ? 1 / hi : Infinity,
    },
  };
}

/** Risk difference, NNT, relative risk and odds ratio for a 2×2 table with a chosen orientation. */
export function epi2x2(tableIn: Table2x2, orientation: Orientation = {}, confidence = 0.95): Epi2x2Result {
  const table = orient2x2(tableIn, orientation);
  const [[a, b], [c, d]] = table;
  const n1 = a + b;
  const n2 = c + d;
  const p1 = a / n1;
  const p2 = c / n2;
  const z = zOf(confidence);
  const rd = p1 - p2;
  const [l1, u1] = proportionCI(a, n1, "wilson", confidence);
  const [l2, u2] = proportionCI(c, n2, "wilson", confidence);
  const rdCI: [number, number] = [rd - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2), rd + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2)];
  const seW = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2);
  const hz = a === 0 || b === 0 || c === 0 || d === 0 ? 0.5 : 0;
  const rr = (a + hz) / (n1 + 2 * hz) / ((c + hz) / (n2 + 2 * hz));
  const seRr = Math.sqrt(1 / (a + hz) - 1 / (n1 + 2 * hz) + 1 / (c + hz) - 1 / (n2 + 2 * hz));
  const or = ((a + hz) * (d + hz)) / ((b + hz) * (c + hz));
  const seOr = Math.sqrt(1 / (a + hz) + 1 / (b + hz) + 1 / (c + hz) + 1 / (d + hz));
  return {
    table,
    riskComparison: p1,
    riskReference: p2,
    riskDifference: rd,
    riskDifferenceCI: rdCI,
    riskDifferenceWaldCI: [rd - z * seW, rd + z * seW],
    nnt: numberNeededToTreat(rd, rdCI),
    relativeRisk: rr,
    relativeRiskCI: [rr * Math.exp(-z * seRr), rr * Math.exp(z * seRr)],
    oddsRatio: or,
    oddsRatioCI: [or * Math.exp(-z * seOr), or * Math.exp(z * seOr)],
    haldane: hz > 0,
  };
}

// ------------------------------------------------------------------ Mantel-Haenszel

export interface MantelHaenszelResult {
  /** Cochran-Mantel-Haenszel chi-square (df 1), with and without continuity correction (R default: with). */
  chi2Corrected: number;
  pCorrected: number;
  chi2: number;
  p: number;
  /** MH pooled odds ratio with the Robins-Breslow-Greenland CI (as R mantelhaen.test). */
  oddsRatio: number;
  oddsRatioCI: [number, number];
  /** MH pooled relative risk (row 1 vs row 2, column 1 = event) with the Greenland-Robins CI. */
  relativeRisk: number;
  relativeRiskCI: [number, number];
  /** Breslow-Day test of homogeneity of the odds ratios across strata (df = K − 1), and with Tarone's correction. */
  breslowDay: { chi2: number; df: number; p: number };
  breslowDayTarone: { chi2: number; df: number; p: number };
}

/**
 * Mantel-Haenszel analysis of K 2×2 strata, each [[a, b], [c, d]] (rows: groups,
 * columns: event / no event). Apply `orient2x2` first to change the orientation.
 * Strata with n < 2 are skipped.
 */
export function mantelHaenszel(strataIn: Table2x2[], confidence = 0.95): MantelHaenszelResult {
  const strata = strataIn.filter(([[a, b], [c, d]]) => a + b + c + d >= 2);
  const z = zOf(confidence);
  let sA = 0;
  let sE = 0;
  let sV = 0;
  let R = 0;
  let S = 0;
  let PR = 0;
  let PS_QR = 0;
  let QS = 0;
  let rrNum = 0;
  let rrDen = 0;
  let rrVar = 0;
  for (const [[a, b], [c, d]] of strata) {
    const n = a + b + c + d;
    const r1 = a + b;
    const r2 = c + d;
    const c1 = a + c;
    const c2 = b + d;
    sA += a;
    sE += (r1 * c1) / n;
    sV += (r1 * r2 * c1 * c2) / (n * n * (n - 1));
    const Ri = (a * d) / n;
    const Si = (b * c) / n;
    const Pi = (a + d) / n;
    const Qi = (b + c) / n;
    R += Ri;
    S += Si;
    PR += Pi * Ri;
    PS_QR += Pi * Si + Qi * Ri;
    QS += Qi * Si;
    rrNum += (a * r2) / n;
    rrDen += (c * r1) / n;
    rrVar += (r1 * r2 * c1 - a * c * n) / (n * n);
  }
  const chi2 = (sA - sE) ** 2 / sV;
  const chi2c = Math.max(0, Math.abs(sA - sE) - 0.5) ** 2 / sV;
  const or = R / S;
  const seLogOr = Math.sqrt(PR / (2 * R * R) + PS_QR / (2 * R * S) + QS / (2 * S * S));
  const rr = rrNum / rrDen;
  const seLogRr = Math.sqrt(rrVar / (rrNum * rrDen));
  // Breslow-Day: expected a in each stratum under the common OR_MH
  let bd = 0;
  let sDiff = 0;
  let sVar = 0;
  for (const [[a, b], [c, d]] of strata) {
    const r1 = a + b;
    const r2 = c + d;
    const c1 = a + c;
    const lo = Math.max(0, c1 - r2);
    const hi = Math.min(r1, c1);
    // solve (x)(r2 − c1 + x) = OR (r1 − x)(c1 − x) on [lo, hi]
    const A = 1 - or;
    const B = r2 - c1 + or * (r1 + c1);
    const C = -or * r1 * c1;
    let x: number;
    if (Math.abs(A) < 1e-12) x = -C / B;
    else {
      const disc = Math.sqrt(B * B - 4 * A * C);
      const x1 = (-B + disc) / (2 * A);
      const x2 = (-B - disc) / (2 * A);
      x = x1 >= lo - 1e-9 && x1 <= hi + 1e-9 ? x1 : x2;
    }
    const eb = r1 - x;
    const ec = c1 - x;
    const ed = r2 - c1 + x;
    const v = 1 / (1 / x + 1 / eb + 1 / ec + 1 / ed);
    bd += (a - x) ** 2 / v;
    sDiff += a - x;
    sVar += v;
  }
  const df = strata.length - 1;
  const tarone = bd - (sDiff * sDiff) / sVar;
  return {
    chi2Corrected: chi2c,
    pCorrected: chi2Sf(chi2c, 1),
    chi2,
    p: chi2Sf(chi2, 1),
    oddsRatio: or,
    oddsRatioCI: [or * Math.exp(-z * seLogOr), or * Math.exp(z * seLogOr)],
    relativeRisk: rr,
    relativeRiskCI: [rr * Math.exp(-z * seLogRr), rr * Math.exp(z * seLogRr)],
    breslowDay: { chi2: bd, df, p: chi2Sf(bd, df) },
    breslowDayTarone: { chi2: tarone, df, p: chi2Sf(tarone, df) },
  };
}

// ------------------------------------------------------------------ logistic regression extras

export interface ClassificationTable {
  cutoff: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  sensitivity: number;
  specificity: number;
  ppv: number;
  npv: number;
  accuracy: number;
}

/** Classify fitted probabilities at a cutoff (predicted 1 when p ≥ cutoff). */
export function classificationTable(y: ReadonlyArray<number>, prob: ReadonlyArray<number>, cutoff = 0.5): ClassificationTable {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  prob.forEach((p, i) => {
    if (p >= cutoff) y[i] ? tp++ : fp++;
    else y[i] ? fn++ : tn++;
  });
  return {
    cutoff,
    tp,
    fp,
    tn,
    fn,
    sensitivity: tp / (tp + fn),
    specificity: tn / (tn + fp),
    ppv: tp / (tp + fp),
    npv: tn / (tn + fn),
    accuracy: (tp + tn) / y.length,
  };
}

/** Cox-Snell and Nagelkerke R² from the model and null deviances. */
export function pseudoR2(deviance: number, nullDeviance: number, n: number): { coxSnell: number; nagelkerke: number; mcFadden: number } {
  const coxSnell = 1 - Math.exp((deviance - nullDeviance) / n);
  return {
    coxSnell,
    nagelkerke: coxSnell / (1 - Math.exp(-nullDeviance / n)),
    mcFadden: 1 - deviance / nullDeviance,
  };
}

/** Tjur's coefficient of discrimination: mean fitted p among 1s minus among 0s. */
export function tjurR2(y: ReadonlyArray<number>, prob: ReadonlyArray<number>): number {
  let s1 = 0;
  let n1 = 0;
  let s0 = 0;
  let n0 = 0;
  prob.forEach((p, i) => {
    if (y[i]) {
      s1 += p;
      n1++;
    } else {
      s0 += p;
      n0++;
    }
  });
  return s1 / n1 - s0 / n0;
}

/**
 * Hosmer-Lemeshow test with g groups cut at the quantiles of the fitted
 * probabilities (R: cut(p, quantile(p, 0:g/g), include.lowest = TRUE)); χ² sums
 * (O − E)²/E over both outcome columns, df = g − 2. Ties at a quantile share a group,
 * so groups can be unequal in size (unlike the equal-count grouping in logisticRegression).
 */
export function hosmerLemeshowTest(
  y: ReadonlyArray<number>,
  prob: ReadonlyArray<number>,
  g = 10,
): {
  chi2: number;
  df: number;
  p: number;
  groups: Array<{ n: number; observed: number; expected: number }>;
} {
  const sorted = [...prob].sort((a, b) => a - b);
  const n = sorted.length;
  const q = (pp: number) => {
    // R quantile type 7
    const h = (n - 1) * pp;
    const lo = Math.floor(h);
    return sorted[lo] + (h - lo) * ((sorted[Math.min(lo + 1, n - 1)] ?? sorted[lo]) - sorted[lo]);
  };
  const breaks = [...new Set(Array.from({ length: g + 1 }, (_, i) => q(i / g)))];
  const groups = breaks.slice(1).map(() => ({ n: 0, observed: 0, expected: 0 }));
  prob.forEach((p, i) => {
    let k = 0;
    while (k < groups.length - 1 && p > breaks[k + 1]) k++;
    groups[k].n++;
    groups[k].observed += y[i] ? 1 : 0;
    groups[k].expected += p;
  });
  let chi2 = 0;
  for (const gr of groups) {
    if (gr.n === 0) continue;
    chi2 += (gr.observed - gr.expected) ** 2 / gr.expected + (gr.n - gr.observed - (gr.n - gr.expected)) ** 2 / (gr.n - gr.expected);
  }
  const df = g - 2;
  return { chi2, df, p: chi2Sf(chi2, df), groups };
}
