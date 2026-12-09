/**
 * "Show R code": a stand-alone R script that repeats an analysis on exactly the data Finch used
 * (excluded values left out, the same data sets and options), so a reviewer or co-author can
 * reproduce a result without Finch.
 *
 * The scripts use base R plus a few common packages (car, lme4/lmerTest, survival, pROC, mvtnorm).
 * Where no installed R function matches Finch's method, the script spells out the formula.
 *
 * `checks` pairs R expressions with the result rows they should reproduce; the test suite runs
 * every script with Rscript and compares (src/lib/__tests__/rcode.test.ts).
 */
import type { AnalysisSpec, DataTable } from "../types";
import * as S from "../stats";
import { MODELS } from "../stats/nonlinear";
import { columnValues, contingencyMatrix, groupedCells, isSummaryMode, nestedSubjects, summarize, usable, usedRows, xyPoints } from "./tableData";
import { subcolumnCount } from "./factory";
import { all, analysisInfo, dsHasValues, dsTitle, factorRowLabel, mvRows } from "./analyses";
import { nonlinFitOptions, nonlinModel } from "./analyses/models";
import { parseThreeWayLayout } from "./analyses/groups";
import pkg from "../../package.json";

export interface RCheck {
  /** R expression giving one number. */
  expr: string;
  /** Where Finch shows the same number: section title (substring), row label (prefix), column, and which number in the cell. */
  section?: string;
  row: string;
  /** Look only below the row whose label starts with this text. */
  after?: string;
  col?: number;
  num?: number;
  /** Use the last row of the section's table (row is then ignored). */
  last?: boolean;
}

export interface RScript {
  code: string;
  packages: string[];
  /** Plain-language notes about anything the script does differently from Finch. */
  notes: string[];
  checks: RCheck[];
}

// ------------------------------------------------------------------ R literals

export function rNum(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "NA";
  if (!Number.isFinite(v)) return v > 0 ? "Inf" : "-Inf";
  return String(v);
}

export function rStr(s: string): string {
  return JSON.stringify(s);
}

export function rVec(v: ReadonlyArray<number | null | undefined>, per = 10): string {
  if (!v.length) return "numeric(0)";
  const parts = v.map(rNum);
  if (parts.length <= per) return `c(${parts.join(", ")})`;
  const lines: string[] = [];
  for (let i = 0; i < parts.length; i += per) lines.push(parts.slice(i, i + per).join(", "));
  return `c(\n  ${lines.join(",\n  ")}\n)`;
}

function rStrVec(v: ReadonlyArray<string>): string {
  return `c(${v.map(rStr).join(", ")})`;
}

const rBool = (b: boolean) => (b ? "TRUE" : "FALSE");
const alt = (tails?: string) => (tails === "greater" ? "greater" : tails === "less" ? "less" : "two.sided");

// ------------------------------------------------------------------ helper functions pasted into scripts when used

const HELPERS: Record<string, string> = {
  adjust: `# Multiplicity adjustment, including Šídák and Holm-Šídák (not in p.adjust)
adjust_p <- function(p, method) {
  m <- length(p)
  if (method == "sidak") return(1 - (1 - p)^m)
  if (method == "holmSidak") {
    o <- order(p); a <- numeric(m)
    a[o] <- cummax(1 - (1 - p[o])^(m - seq_len(m) + 1))
    return(pmin(a, 1))
  }
  p.adjust(p, switch(method, bh = "BH", by = "BY", method))
}`,
  pooled: `# Pairwise comparisons that share one error term (mean square mse with df degrees of freedom)
compare_pooled <- function(means, ns, mse, df, method = "tukey", control = NULL, conf.level = 0.95) {
  k <- length(means); labs <- names(means)
  pairs <- if (is.null(control)) t(combn(k, 2)) else cbind(control, setdiff(seq_len(k), control))
  m <- nrow(pairs)
  out <- do.call(rbind, lapply(seq_len(m), function(j) {
    a <- pairs[j, 1]; b <- pairs[j, 2]
    d <- unname(means[a] - means[b]); se <- sqrt(mse * (1 / ns[a] + 1 / ns[b]))
    data.frame(comparison = paste(labs[a], "vs.", labs[b]), difference = d, se = unname(se), t = unname(d / se))
  }))
  out$p <- 2 * pt(-abs(out$t), df)
  out$p.adjusted <- switch(method,
    tukey = ptukey(abs(out$t) * sqrt(2), k, df, lower.tail = FALSE),
    scheffe = pf(out$t^2 / (k - 1), k - 1, df, lower.tail = FALSE),
    dunnett = sapply(seq_len(m), function(j) dunnett_p(abs(out$t[j]), df, ns, control)),
    fisher = out$p, none = out$p,
    holm = adjust_p(out$p, "holmSidak"),
    adjust_p(out$p, method))
  out
}`,
  dunnett: `# Dunnett's test: P value of one comparison with the control, from the multivariate t distribution
dunnett_p <- function(tabs, df, ns, control) {
  others <- setdiff(seq_along(ns), control)
  r <- sqrt(ns[others] / (ns[others] + ns[control]))
  R <- outer(r, r); diag(R) <- 1
  set.seed(1)
  1 - as.numeric(mvtnorm::pmvt(lower = rep(-tabs, length(others)), upper = rep(tabs, length(others)),
                               df = round(df), corr = R, algorithm = mvtnorm::GenzBretz(abseps = 1e-6)))
}`,
  gamesHowell: `# Games-Howell comparisons (no equal-SD assumption)
games_howell <- function(groups) {
  k <- length(groups); pairs <- t(combn(k, 2))
  do.call(rbind, lapply(seq_len(nrow(pairs)), function(j) {
    a <- groups[[pairs[j, 1]]]; b <- groups[[pairs[j, 2]]]
    va <- var(a) / length(a); vb <- var(b) / length(b)
    d <- mean(a) - mean(b); se <- sqrt(va + vb)
    df <- (va + vb)^2 / (va^2 / (length(a) - 1) + vb^2 / (length(b) - 1))
    data.frame(comparison = paste(names(groups)[pairs[j, 1]], "vs.", names(groups)[pairs[j, 2]]),
               difference = d, df = df,
               p.adjusted = ptukey(abs(d) / se * sqrt(2), k, df, lower.tail = FALSE))
  }))
}`,
  t3: `# Dunnett's T3 comparisons (no equal-SD assumption): studentized maximum modulus
dunnett_t3 <- function(groups) {
  k <- length(groups); pairs <- t(combn(k, 2)); m <- nrow(pairs)
  do.call(rbind, lapply(seq_len(m), function(j) {
    a <- groups[[pairs[j, 1]]]; b <- groups[[pairs[j, 2]]]
    va <- var(a) / length(a); vb <- var(b) / length(b)
    d <- mean(a) - mean(b); tt <- abs(d) / sqrt(va + vb)
    df <- (va + vb)^2 / (va^2 / (length(a) - 1) + vb^2 / (length(b) - 1))
    set.seed(1)
    p <- 1 - as.numeric(mvtnorm::pmvt(lower = rep(-tt, m), upper = rep(tt, m), df = round(df), corr = diag(m)))
    data.frame(comparison = paste(names(groups)[pairs[j, 1]], "vs.", names(groups)[pairs[j, 2]]),
               difference = d, df = df, p.adjusted = p)
  }))
}`,
  dunn: `# Dunn's test after Kruskal-Wallis (ranks of all values, corrected for ties)
dunn_test <- function(groups, method = "bonferroni", control = NULL) {
  x <- unlist(groups, use.names = FALSE); g <- rep(seq_along(groups), lengths(groups)); N <- length(x)
  r <- rank(x); tie <- table(x); n <- lengths(groups)
  mr <- tapply(r, g, mean)
  v <- N * (N + 1) / 12 - sum(tie^3 - tie) / (12 * (N - 1))
  pairs <- if (is.null(control)) t(combn(length(groups), 2)) else cbind(control, setdiff(seq_along(groups), control))
  z <- (mr[pairs[, 1]] - mr[pairs[, 2]]) / sqrt(v * (1 / n[pairs[, 1]] + 1 / n[pairs[, 2]]))
  p <- 2 * pnorm(-abs(z))
  data.frame(comparison = paste(names(groups)[pairs[, 1]], "vs.", names(groups)[pairs[, 2]]),
             mean.rank.diff = unname(mr[pairs[, 1]] - mr[pairs[, 2]]), z = unname(z), p = p,
             p.adjusted = adjust_p(p, method))
}`,
  dunnFriedman: `# Dunn's test after the Friedman test (ranks within each subject)
dunn_friedman <- function(m, method = "bonferroni", control = NULL) {
  n <- nrow(m); k <- ncol(m)
  mr <- colMeans(t(apply(m, 1, rank)))
  pairs <- if (is.null(control)) t(combn(k, 2)) else cbind(control, setdiff(seq_len(k), control))
  z <- (mr[pairs[, 1]] - mr[pairs[, 2]]) / sqrt(k * (k + 1) / (6 * n))
  p <- 2 * pnorm(-abs(z))
  data.frame(comparison = paste(colnames(m)[pairs[, 1]], "vs.", colnames(m)[pairs[, 2]]),
             mean.rank.diff = unname(mr[pairs[, 1]] - mr[pairs[, 2]]), z = unname(z), p = p,
             p.adjusted = adjust_p(p, method))
}`,
  jt: `# Jonckheere-Terpstra test for an ordered trend (normal approximation, corrected for ties)
jonckheere <- function(groups) {
  k <- length(groups); J <- 0
  for (i in 1:(k - 1)) for (j in (i + 1):k)
    J <- J + sum(outer(groups[[i]], groups[[j]], function(a, b) (b > a) + 0.5 * (b == a)))
  n <- lengths(groups); N <- sum(n); tie <- as.numeric(table(unlist(groups)))
  e <- (N^2 - sum(n^2)) / 4
  v <- (N * (N - 1) * (2 * N + 5) - sum(n * (n - 1) * (2 * n + 5)) - sum(tie * (tie - 1) * (2 * tie + 5))) / 72 +
    sum(n * (n - 1) * (n - 2)) * sum(tie * (tie - 1) * (tie - 2)) / (36 * N * (N - 1) * (N - 2)) +
    sum(n * (n - 1)) * sum(tie * (tie - 1)) / (8 * N * (N - 1))
  z <- (J - e) / sqrt(v)
  c(J = J, z = z, p = 2 * pnorm(-abs(z)))
}`,
  dagostino: `# D'Agostino-Pearson omnibus K2 test
dagostino <- function(x) {
  n <- length(x); d <- x - mean(x); m2 <- mean(d^2)
  b1 <- mean(d^3) / m2^1.5; b2 <- mean(d^4) / m2^2
  y <- b1 * sqrt((n + 1) * (n + 3) / (6 * (n - 2)))
  beta2 <- 3 * (n^2 + 27 * n - 70) * (n + 1) * (n + 3) / ((n - 2) * (n + 5) * (n + 7) * (n + 9))
  w2 <- -1 + sqrt(2 * (beta2 - 1)); delta <- 1 / sqrt(log(sqrt(w2))); a <- sqrt(2 / (w2 - 1))
  z1 <- delta * log(y / a + sqrt((y / a)^2 + 1))
  eb2 <- 3 * (n - 1) / (n + 1); vb2 <- 24 * n * (n - 2) * (n - 3) / ((n + 1)^2 * (n + 3) * (n + 5))
  xx <- (b2 - eb2) / sqrt(vb2)
  sb1 <- 6 * (n^2 - 5 * n + 2) / ((n + 7) * (n + 9)) * sqrt(6 * (n + 3) * (n + 5) / (n * (n - 2) * (n - 3)))
  A <- 6 + 8 / sb1 * (2 / sb1 + sqrt(1 + 4 / sb1^2))
  z2 <- ((1 - 2 / (9 * A)) - ((1 - 2 / A) / (1 + xx * sqrt(2 / (A - 4))))^(1 / 3)) / sqrt(2 / (9 * A))
  k2 <- z1^2 + z2^2
  c(K2 = k2, p = pchisq(k2, 2, lower.tail = FALSE))
}`,
  ad: `# Anderson-Darling test for normality (mean and SD estimated from the data)
anderson_darling <- function(x) {
  x <- sort(x); n <- length(x); z <- pnorm((x - mean(x)) / sd(x))
  A <- -n - mean((2 * seq_len(n) - 1) * (log(z) + log(1 - rev(z))))
  AA <- (1 + 0.75 / n + 2.25 / n^2) * A
  p <- if (AA < 0.2) 1 - exp(-13.436 + 101.14 * AA - 223.73 * AA^2) else if (AA < 0.34) 1 - exp(-8.318 + 42.796 * AA - 59.938 * AA^2) else if (AA < 0.6) exp(0.9177 - 4.279 * AA - 1.38 * AA^2) else exp(1.2937 - 5.709 * AA + 0.0186 * AA^2)
  c(A2 = A, p = p)
}`,
  lillie: `# Kolmogorov-Smirnov test for normality with Lilliefors' P value (Dallal-Wilkinson)
lilliefors <- function(x) {
  x <- sort(x); n <- length(x); p <- pnorm((x - mean(x)) / sd(x))
  K <- max(seq_len(n) / n - p, p - (seq_len(n) - 1) / n)
  Kd <- if (n <= 100) K else K * (n / 100)^0.49; nd <- min(n, 100)
  pv <- exp(-7.01256 * Kd^2 * (nd + 2.78019) + 2.99587 * Kd * sqrt(nd + 2.78019) - 0.122119 + 0.974598 / sqrt(nd) + 1.67997 / nd)
  if (pv > 0.1) {
    KK <- (sqrt(n) - 0.01 + 0.85 / sqrt(n)) * K
    pv <- if (KK <= 0.302) 1 else if (KK <= 0.5) 2.76773 - 19.828315 * KK + 80.709644 * KK^2 - 138.55152 * KK^3 + 81.218052 * KK^4
          else if (KK <= 0.9) -4.901232 + 40.662806 * KK - 97.490286 * KK^2 + 94.029866 * KK^3 - 32.355711 * KK^4
          else if (KK <= 1.31) 6.198765 - 19.558097 * KK + 23.186922 * KK^2 - 12.234627 * KK^3 + 2.423045 * KK^4 else 0
  }
  c(D = K, p = pv)
}`,
  grubbs: `# Iterative two-sided Grubbs test: remove the most extreme value while it is significant
grubbs_iterative <- function(x, alpha = 0.05) {
  out <- numeric(0)
  repeat {
    n <- length(x); if (n < 3) break
    z <- abs(x - mean(x)) / sd(x); i <- which.max(z)
    tc <- qt(alpha / (2 * n), n - 2, lower.tail = FALSE)
    if (z[i] <= (n - 1) / sqrt(n) * sqrt(tc^2 / (n - 2 + tc^2))) break
    out <- c(out, x[i]); x <- x[-i]
  }
  list(outliers = out, cleaned = x)
}`,
  bky: `# Two-stage step-up FDR method (Benjamini, Krieger & Yekutieli 2006): which P values are discoveries at FDR Q
bky_discoveries <- function(p, Q) {
  m <- length(p); q1 <- Q / (1 + Q)
  r1 <- sum(p.adjust(p, "BH") <= q1)
  if (r1 == 0) return(rep(FALSE, m))
  if (r1 == m) return(rep(TRUE, m))
  p.adjust(p, "BH") <= q1 * m / (m - r1)
}`,
  logrank: `# Weighted log-rank test: weights 1 (log-rank), n at risk (Gehan-Breslow-Wilcoxon),
# sqrt(n at risk) (Tarone-Ware) or the pooled survival just before each time (Peto-Peto)
weighted_logrank <- function(time, status, group, weight = "logrank") {
  g <- factor(group); k <- nlevels(g); U <- numeric(k); V <- matrix(0, k, k); S <- 1
  for (tj in sort(unique(time[status == 1]))) {
    risk <- time >= tj; n <- sum(risk); dead <- time == tj & status == 1; d <- sum(dead)
    nk <- tapply(risk, g, sum); dk <- tapply(dead, g, sum)
    w <- switch(weight, logrank = 1, "gehan-breslow" = n, "tarone-ware" = sqrt(n), "peto-peto" = S)
    U <- U + w * (dk - d * nk / n)
    if (n > 1) V <- V + w^2 * d * (n - d) / (n - 1) * (diag(nk / n, k) - outer(nk, nk) / n^2)
    S <- S * (1 - d / (n + 1))
  }
  chi <- drop(t(U[-1]) %*% solve(V[-1, -1, drop = FALSE]) %*% U[-1])
  c(chisq = chi, df = k - 1, p = pchisq(chi, k - 1, lower.tail = FALSE))
}`,
  pow: `pow <- function(a, b) a^b`,
};

// ------------------------------------------------------------------ builder

class Script {
  lines: string[] = [];
  pk = new Set<string>();
  helpers = new Set<string>();
  notes: string[] = [];
  checks: RCheck[] = [];
  add(...l: string[]) {
    this.lines.push(...l);
    return this;
  }
  blank() {
    if (this.lines.length && this.lines[this.lines.length - 1] !== "") this.lines.push("");
    return this;
  }
  comment(s: string) {
    return this.add(`# ${s}`);
  }
  use(...p: string[]) {
    p.forEach((x) => this.pk.add(x));
    return this;
  }
  helper(...h: string[]) {
    h.forEach((x) => {
      if (x === "pooled" || x === "dunn" || x === "dunnFriedman") this.helpers.add("adjust");
      if (x === "dunnett" || x === "t3") this.pk.add("mvtnorm");
      this.helpers.add(x);
    });
    return this;
  }
  note(s: string) {
    this.notes.push(s);
    return this;
  }
  check(expr: string, row: string, more: Partial<RCheck> = {}) {
    this.checks.push({ expr, row, ...more });
    return this;
  }
}

/** Data sets of a column-type analysis, as Finch picks them. */
function dsListOf(spec: AnalysisSpec, t: DataTable): number[] {
  return (spec.options.datasets ?? all(t)).filter((i) => i < t.datasets.length && dsHasValues(t, i));
}

/** `groups <- list("A" = c(...), ...)` of the non-missing values of some data sets. */
function groupsList(s: Script, t: DataTable, list: number[], name = "groups") {
  s.add(`${name} <- list(`);
  list.forEach((i, k) => s.add(`  ${rStr(dsTitle(t, i))} = ${rVec(S.clean(columnValues(t, i))).replace(/\n/g, "\n  ")}${k < list.length - 1 ? "," : ""}`));
  s.add(")");
}

/** Column vectors keeping row positions (NA for blanks), for paired data. */
function rowAligned(t: DataTable, list: number[]): Array<Array<number | null>> {
  const cols = list.map((i) => columnValues(t, i));
  const n = Math.max(0, ...cols.map((c) => c.length));
  return cols.map((c) => Array.from({ length: n }, (_, r) => c[r] ?? null));
}

const LONG = `d <- data.frame(value = unlist(groups, use.names = FALSE),
                group = factor(rep(names(groups), lengths(groups)), levels = names(groups)))`;

const confOf = (spec: AnalysisSpec) => spec.options.confidenceLevel ?? 0.95;
const alphaOf = (spec: AnalysisSpec) => spec.options.alpha ?? 0.05;

// ------------------------------------------------------------------ equations (curve fitting)

/** Finch's equation syntax → an R expression (functions renamed, helper lines substituted). */
export function equationToR(text: string): { rhs: string; usesPow: boolean } {
  const stmts = text
    .split(/[\n;]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(x);
      if (!m) throw new Error(`Can't read the line "${x}"`);
      return { target: m[1], expr: m[2].trim() };
    });
  const FN: Record<string, string> = {
    ln: "log",
    log: "log10",
    log10: "log10",
    log2: "log2",
    ceil: "ceiling",
    min: "pmin",
    max: "pmax",
    if: "ifelse",
  };
  let usesPow = false;
  const tr = (e: string) =>
    e.replace(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g, (_m, name: string) => {
      const low = name.toLowerCase();
      if (low === "pow") usesPow = true;
      return FN[low] ? `${FN[low]}(` : `${low === "pow" ? "pow" : name}(`;
    });
  const locals = new Map<string, string>();
  let rhs = "";
  for (const st of stmts) {
    let e = tr(st.expr).replace(/\bx\b/g, "X");
    for (const [k, v] of locals) e = e.replace(new RegExp(`\\b${k}\\b`, "g"), `(${v})`);
    if (st.target.toLowerCase() === "y") rhs = e;
    else locals.set(st.target, e);
  }
  if (!rhs) throw new Error("The equation has no line starting with Y =");
  return { rhs, usesPow };
}

// ------------------------------------------------------------------ main entry

/** A reproducible R script for an analysis, or null when the table is missing. */
export function rCode(spec: AnalysisSpec, t: DataTable | undefined): RScript | null {
  if (!t) return null;
  const s = new Script();
  const info = analysisInfo(spec.type);
  s.comment(`${info?.label ?? spec.type}: "${spec.name}" on the data table "${t.name}"`);
  s.comment(`R script written by Finch ${pkg.version}. It repeats the analysis on the same values`);
  s.comment("(excluded cells left out). Run it in R or RStudio.");
  const body = new Script();
  try {
    generate(spec, t, body);
  } catch (e) {
    body.lines = [];
    body.note(`No R code: ${(e as Error).message}`);
  }
  if (!body.lines.length) {
    const why = body.notes[0] ?? "Finch can't write R code for this analysis.";
    return {
      code: [...s.lines, "", `# ${why}`].join("\n") + "\n",
      packages: [],
      notes: body.notes.length ? body.notes : [why],
      checks: [],
    };
  }
  const packages = [...body.pk].sort();
  if (packages.length) {
    s.blank().comment(`Packages used: ${packages.join(", ")}. Install once with:`);
    s.comment(`install.packages(c(${packages.map(rStr).join(", ")}))`);
  }
  const order = Object.keys(HELPERS).filter((h) => body.helpers.has(h));
  if (order.length) {
    s.blank().comment("---- helper functions");
    order.forEach((h) => s.blank().add(HELPERS[h]));
  }
  s.blank().comment("---- data and analysis");
  s.add(...body.lines);
  if (body.notes.length) {
    s.blank().comment("Notes:");
    body.notes.forEach((n) => s.comment(n));
  }
  return {
    code: s.lines.join("\n").replace(/\n{3,}/g, "\n\n") + "\n",
    packages,
    notes: body.notes,
    checks: body.checks,
  };
}

function generate(spec: AnalysisSpec, t: DataTable, s: Script) {
  const o = spec.options;
  const conf = confOf(spec);
  const alpha = alphaOf(spec);
  const summary = isSummaryMode(t);
  const list = dsListOf(spec, t);
  const cl = rNum(conf);

  switch (spec.type) {
    // ---------------------------------------------------------------- describe
    case "descriptive": {
      if (summary) {
        s.comment("Mean, SD and N as entered");
        const rows: string[] = [];
        for (const i of list) {
          const sm = summarize(t, i, 0);
          if (sm) rows.push(`  ${rStr(dsTitle(t, i))} = c(mean = ${rNum(sm.mean)}, sd = ${rNum(sm.sd)}, n = ${rNum(sm.n)})`);
        }
        s.add("stats <- list(", rows.join(",\n"), ")");
        s.add(`sapply(stats, function(v) c(v, sem = unname(v["sd"] / sqrt(v["n"])),`);
        s.add(`  lower = unname(v["mean"] - qt(1 - (1 - ${cl}) / 2, v["n"] - 1) * v["sd"] / sqrt(v["n"])),`);
        s.add(`  upper = unname(v["mean"] + qt(1 - (1 - ${cl}) / 2, v["n"] - 1) * v["sd"] / sqrt(v["n"]))))`);
        return;
      }
      s.add("groups <- list(");
      list.forEach((i, k) => {
        let vals: number[];
        if (t.kind === "xy") vals = xyPoints(t, i).map((p) => p.y);
        else if (t.kind === "grouped") vals = groupedCells(t, [i]).flatMap((row) => row[0]);
        else vals = S.clean(columnValues(t, i));
        s.add(`  ${rStr(dsTitle(t, i))} = ${rVec(vals).replace(/\n/g, "\n  ")}${k < list.length - 1 ? "," : ""}`);
      });
      s.add(")");
      s.add(
        "describe <- function(x) {",
        "  n <- length(x); m <- mean(x); sdev <- sd(x); h <- qt(1 - (1 - CONF) / 2, n - 1) * sdev / sqrt(n)".replace("CONF", cl),
        "  q <- quantile(x, c(0.25, 0.5, 0.75), type = 6)  # the (n + 1)p percentile definition",
        "  c(N = n, Minimum = min(x), Q1 = q[[1]], Median = q[[2]], Q3 = q[[3]], Maximum = max(x),",
        "    Mean = m, SD = sdev, SEM = sdev / sqrt(n), CI.lower = m - h, CI.upper = m + h,",
        "    CV.percent = 100 * sdev / m, Geometric.mean = if (all(x > 0)) exp(mean(log(x))) else NA,",
        "    Harmonic.mean = if (all(x > 0)) 1 / mean(1 / x) else NA,",
        "    Trimmed.mean = mean(x, trim = 0.1), MAD = mad(x),",
        "    Skewness = n / ((n - 1) * (n - 2)) * sum(((x - m) / sdev)^3),",
        "    Kurtosis = n * (n + 1) / ((n - 1) * (n - 2) * (n - 3)) * sum(((x - m) / sdev)^4) - 3 * (n - 1)^2 / ((n - 2) * (n - 3)),",
        "    Sum = sum(x))",
        "}",
        "round(sapply(groups, describe), 4)",
      );
      s.check("mean(groups[[1]])", "Mean").check("sd(groups[[1]])", "Std. Deviation").check("quantile(groups[[1]], 0.25, type = 6)", "25% Percentile");
      s.check("mean(groups[[1]], trim = 0.1)", "Trimmed mean").check("mad(groups[[1]])", "Median absolute deviation");
      s.check("{x <- groups[[1]]; n <- length(x); n / ((n - 1) * (n - 2)) * sum(((x - mean(x)) / sd(x))^3)}", "Skewness");
      s.note("The median's confidence interval (exact binomial method) is not repeated here.");
      return;
    }

    case "normality": {
      if (summary) throw new Error("normality tests need raw values");
      groupsList(s, t, list);
      s.helper("dagostino", "ad", "lillie");
      const lines = (src: string) =>
        s.add(
          `sapply(${src}, function(x) c(`,
          "  dagostino(x),",
          "  anderson_darling(x),",
          "  ShapiroWilk = unname(shapiro.test(x)$statistic), ShapiroWilk.p = shapiro.test(x)$p.value,",
          "  lilliefors(x)))",
        );
      lines("groups");
      if (o.lognormal) {
        s.blank().comment("The same tests on log10 of the values (zero and negative values left out)");
        lines("lapply(groups, function(x) log10(x[x > 0]))");
      }
      s.check("shapiro.test(groups[[1]])$statistic", "  W", {
        section: "normal distribution",
        after: "Shapiro",
      });
      s.check("shapiro.test(groups[[1]])$p.value", "  P value", {
        section: "normal distribution",
        after: "Shapiro",
      });
      s.check("dagostino(groups[[1]])[['K2']]", "  K2", {
        section: "normal distribution",
      });
      s.check("anderson_darling(groups[[1]])[['A2']]", "  A2", {
        section: "normal distribution",
      });
      return;
    }

    case "onesample": {
      if (summary) throw new Error("one-sample tests need raw values");
      groupsList(s, t, list);
      const mu = rNum(o.hypothetical ?? 0);
      s.add(`lapply(groups, t.test, mu = ${mu}, alternative = "${alt(o.tails)}", conf.level = ${cl})`);
      s.add(`lapply(groups, wilcox.test, mu = ${mu}, alternative = "${alt(o.tails)}")`);
      s.check(`t.test(groups[[1]], mu = ${mu}, alternative = "${alt(o.tails)}")$statistic`, "t, df", { section: "One sample t", num: 0 });
      s.note("Wilcoxon: R gives an exact P value for small samples without ties; with ties or zeros it uses the normal approximation, as Finch does.");
      return;
    }

    case "outliers": {
      if (summary) throw new Error("outlier tests need raw values");
      groupsList(s, t, list);
      if ((o.outlierMethod ?? "rout") === "grubbs") {
        s.helper("grubbs");
        s.add(`lapply(groups, grubbs_iterative, alpha = ${rNum((o.outlierQ ?? 5) / 100)})`);
      } else {
        s.note("ROUT (robust regression with an FDR rule for outliers) has no standard R implementation, so this script lists the data only. Choose the Grubbs method to get an R equivalent.");
        s.add("str(groups)");
      }
      return;
    }

    case "freqdist": {
      if (summary) throw new Error("a frequency distribution needs raw values");
      groupsList(s, t, list);
      s.comment("Bins of equal width; each bin includes its lower edge");
      const allV = list.flatMap((i) => S.clean(columnValues(t, i)));
      const w = o.binWidth && o.binWidth > 0 ? o.binWidth : null;
      s.add(`width <- ${w ? rNum(w) : `diff(pretty(range(unlist(groups)), nclass.Sturges(unlist(groups))))[1]`}`);
      s.add("breaks <- seq(floor(min(unlist(groups)) / width) * width, max(unlist(groups)) + width, by = width)");
      const rel = o.relative ?? "count";
      const f = rel === "percent" ? "100 * tab / length(x)" : rel === "fraction" ? "tab / length(x)" : "tab";
      s.add(`sapply(groups, function(x) { tab <- table(cut(x, breaks, right = FALSE)); ${o.cumulative ? `cumsum(${f})` : f} })`);
      if (!allV.length) s.note("No values.");
      s.note("Finch picks the bin width and first bin with its own rule when none is entered; set the same width here to match exactly.");
      return;
    }

    // ---------------------------------------------------------------- two groups
    case "ttest": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const delta = Number.isFinite(o.nullDiff) ? (o.nullDiff as number) : 0;
      if (o.paired && summary) {
        s.comment("Paired t test from the mean and SD of the differences (B - A)");
        s.add(`md <- ${rNum(o.diffMean)}; sdd <- ${rNum(o.diffSd)}; n <- ${rNum(o.diffN)}`);
        s.add(`tstat <- (md - ${rNum(delta)}) / (sdd / sqrt(n)); df <- n - 1`);
        s.add(pT("tstat", "df", o.tails));
        s.check("tstat", "t, df", { num: 0 });
        return;
      }
      if (summary) {
        const sa = summarize(t, a, 0);
        const sb = summarize(t, b, 0);
        if (!sa || !sb) throw new Error("enter mean, SD and N in the first row");
        s.comment(`Unpaired t test from mean, SD and N (B = ${dsTitle(t, b)}, A = ${dsTitle(t, a)})`);
        s.add(`mA <- ${rNum(sa.mean)}; sA <- ${rNum(sa.sd)}; nA <- ${rNum(sa.n)}`, `mB <- ${rNum(sb.mean)}; sB <- ${rNum(sb.sd)}; nB <- ${rNum(sb.n)}`);
        if (o.welch) s.add("se <- sqrt(sA^2 / nA + sB^2 / nB)", "df <- se^4 / ((sA^2 / nA)^2 / (nA - 1) + (sB^2 / nB)^2 / (nB - 1))");
        else s.add("sp2 <- ((nA - 1) * sA^2 + (nB - 1) * sB^2) / (nA + nB - 2)", "se <- sqrt(sp2 * (1 / nA + 1 / nB)); df <- nA + nB - 2");
        s.add(`tstat <- (mB - mA - ${rNum(delta)}) / se`, pT("tstat", "df", o.tails));
        s.add(`ci <- (mB - mA) + c(-1, 1) * qt(1 - (1 - ${cl}) / 2, df) * se`);
        s.check("abs(tstat)", "t, df", { num: 0 });
        return;
      }
      const [A, B] = rowAligned(t, [a, b]);
      s.add(`A <- ${rVec(A)}  # ${dsTitle(t, a)}`, `B <- ${rVec(B)}  # ${dsTitle(t, b)}`);
      s.comment("Finch reports the difference B - A, so B goes first");
      s.add(`res <- t.test(B, A, mu = ${rNum(delta)}, paired = ${rBool(!!o.paired)}, var.equal = ${rBool(!o.paired && !o.welch)},`);
      s.add(`              alternative = "${alt(o.tails)}", conf.level = ${cl})`, "res");
      s.check("abs(res$statistic)", "t, df", { num: 0 }).check("res$parameter", "t, df", { num: 1 });
      s.check("res$p.value", "P value", {
        section: o.paired ? "Paired t test" : "Unpaired t test",
      });
      if (o.paired) {
        s.blank().comment("Effect size: Cohen's dz (mean / SD of the differences)");
        s.add("dif <- na.omit(B - A)", "mean(dif) / sd(dif)");
        s.add('cor.test(A, B, alternative = "greater")  # how effective was the pairing');
      } else {
        s.blank().comment("Effect sizes: Cohen's d (pooled SD) and Hedges' g");
        s.add("a <- na.omit(A); b <- na.omit(B); na <- length(a); nb <- length(b)");
        s.add("sp <- sqrt(((na - 1) * var(a) + (nb - 1) * var(b)) / (na + nb - 2))");
        s.add("d <- (mean(b) - mean(a)) / sp", "g <- d * (1 - 3 / (4 * (na + nb) - 9))", "c(d = d, g = g)");
        s.add("var.test(B, A)  # F test to compare variances");
      }
      return;
    }

    case "mannwhitney":
    case "wilcoxon": {
      if (summary) throw new Error("nonparametric tests need raw values");
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const [A, B] = rowAligned(t, [a, b]);
      s.add(`A <- ${rVec(A)}  # ${dsTitle(t, a)}`, `B <- ${rVec(B)}  # ${dsTitle(t, b)}`);
      if (spec.type === "mannwhitney") {
        s.add(`wilcox.test(B, A, alternative = "${alt(o.tails)}")`);
        s.check(`wilcox.test(B, A, alternative = "${alt(o.tails)}")$p.value`, "P value");
        s.note("R uses an exact P value when there are fewer than 50 values per group and no ties, otherwise a normal approximation with continuity correction.");
      } else {
        s.add(`wilcox.test(B, A, paired = TRUE, alternative = "${alt(o.tails)}")`);
        s.check(`wilcox.test(B, A, paired = TRUE, alternative = "${alt(o.tails)}")$p.value`, "P value");
        s.note("R drops pairs with a difference of zero (Wilcoxon's method).");
      }
      return;
    }

    case "equivalence": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      if (summary) throw new Error("this script needs raw values");
      const [A, B] = rowAligned(t, [a, b]);
      const lower = rNum(o.eqLower ?? -1);
      const upper = rNum(o.eqUpper ?? 1);
      s.add(`A <- ${rVec(A)}  # ${dsTitle(t, a)}`, `B <- ${rVec(B)}  # ${dsTitle(t, b)}`);
      s.comment("Two one-sided tests (TOST) on the difference B - A");
      const opt = `paired = ${rBool(!!o.paired)}, var.equal = ${rBool(!o.paired && !o.welch)}`;
      s.add(`lowerTest <- t.test(B, A, mu = ${lower}, alternative = "greater", ${opt})`);
      s.check("lowerTest$statistic", "Test against the lower margin", {
        num: 0,
      });
      if ((o.eqKind ?? "equivalence") === "equivalence") {
        s.add(`upperTest <- t.test(B, A, mu = ${upper}, alternative = "less", ${opt})`);
        s.add("max(lowerTest$p.value, upperTest$p.value)  # P value for equivalence");
        s.add(`t.test(B, A, ${opt}, conf.level = ${rNum(1 - 2 * alpha)})$conf.int  # ${rNum(100 * (1 - 2 * alpha))}% CI`);
      } else s.add("lowerTest$p.value  # P value for non-inferiority");
      return;
    }

    case "ks2": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      groupsList(s, t, [a, b]);
      s.add(`ks.test(groups[[1]], groups[[2]], alternative = "${alt(o.tails)}")`);
      s.check(`ks.test(groups[[1]], groups[[2]])$statistic`, "Kolmogorov-Smirnov D");
      s.note("For one-sided tests, R's 'greater' means the first sample's distribution function lies above the second's; check the direction against Finch's wording.");
      return;
    }

    // ---------------------------------------------------------------- several groups
    case "oneway": {
      if (list.length < 2) throw new Error("select at least two data sets");
      const post = o.postHoc ?? "tukey";
      const ctrl = Math.max(0, list.indexOf(o.control ?? list[0])) + 1;
      if (summary) {
        s.comment("One-way ANOVA from mean, SD and N");
        const sums = list.map((i) => summarize(t, i, 0)!);
        s.add(`means <- c(${list.map((i, k) => `${rStr(dsTitle(t, i))} = ${rNum(sums[k].mean)}`).join(", ")})`);
        s.add(`sds <- ${rVec(sums.map((x) => x.sd))}`, `ns <- ${rVec(sums.map((x) => x.n))}`);
        s.add("grand <- sum(ns * means) / sum(ns); k <- length(means); N <- sum(ns)");
        s.add("ssb <- sum(ns * (means - grand)^2); ssw <- sum((ns - 1) * sds^2)");
        s.add("F <- (ssb / (k - 1)) / (ssw / (N - k)); P <- pf(F, k - 1, N - k, lower.tail = FALSE)", "c(F = F, P = P)");
        s.check("F", "F (DFn, DFd)", { num: 0 }).check("P", "P value", {
          section: "ANOVA summary",
        });
        if (post !== "none" && post !== "gameshowell" && post !== "dunnettt3") {
          s.helper("pooled", ...(post === "dunnett" ? ["dunnett"] : []));
          s.add(`compare_pooled(means, ns, ssw / (N - k), N - k, method = "${post}"${post === "dunnett" ? `, control = ${ctrl}` : ""})`);
        }
        return;
      }
      groupsList(s, t, list);
      s.add(LONG);
      s.add("fit <- aov(value ~ group, data = d)", "summary(fit)");
      s.check("summary(fit)[[1]][1, 'F value']", "F (DFn, DFd)", {
        num: 0,
      }).check("summary(fit)[[1]][1, 'Pr(>F)']", "P value", {
        section: "ANOVA summary",
      });
      s.blank().comment("Unequal SDs: Welch's ANOVA");
      s.add("oneway.test(value ~ group, data = d, var.equal = FALSE)");
      s.blank().comment("Equal variances: Brown-Forsythe (Levene, centered on medians), Bartlett and Fligner-Killeen");
      s.use("car").add("car::leveneTest(value ~ group, data = d, center = median)", "bartlett.test(value ~ group, data = d)", "fligner.test(value ~ group, data = d)");
      s.check("bartlett.test(value ~ group, data = d)$statistic", "Bartlett's test");
      s.check("car::leveneTest(value ~ group, data = d, center = median)[1, 'F value']", "Brown-Forsythe test", { num: 2 });
      s.check("fligner.test(value ~ group, data = d)$statistic", "Fligner-Killeen test", { num: 1 });
      s.check("oneway.test(value ~ group, data = d)$statistic", "Welch's ANOVA", { num: 0 });
      if (o.trend && list.length >= 3) {
        s.blank().comment("Test for linear trend (groups scored 1, 2, 3, … in order)");
        s.add("d$score <- as.numeric(d$group)", 'anova(lm(value ~ score + group, data = d))["score", ]');
      }
      if (post !== "none") {
        s.blank().comment("Multiple comparisons");
        if (post === "gameshowell")
          s.helper("gamesHowell")
            .add("games_howell(groups)")
            .check("games_howell(groups)$p.adjusted[1]", `${dsTitle(t, list[0])} vs.`, { col: 7 });
        else if (post === "dunnettt3")
          s.helper("t3")
            .add("dunnett_t3(groups)")
            .check("dunnett_t3(groups)$p.adjusted[1]", `${dsTitle(t, list[0])} vs.`, { col: 7 });
        else {
          s.helper("pooled", ...(post === "dunnett" ? ["dunnett"] : []));
          s.add("mse <- deviance(fit) / df.residual(fit)");
          const call = `compare_pooled(sapply(groups, mean), lengths(groups), mse, df.residual(fit), method = "${post}"${post === "dunnett" ? `, control = ${ctrl}` : ""}, conf.level = ${cl})`;
          s.add(call);
          s.check(`${call}$p.adjusted[1]`, `${dsTitle(t, list[post === "dunnett" ? ctrl - 1 : 0])} vs.`, { col: 7 });
          if (post === "tukey") s.add(`TukeyHSD(fit, conf.level = ${cl})  # the same Tukey comparisons, with CIs`);
        }
      }
      return;
    }

    case "rmanova": {
      if (summary) throw new Error("repeated measures need raw values");
      if (list.length < 2) throw new Error("select at least two data sets");
      const cols = rowAligned(t, list);
      const complete = cols[0].map((_, r) => cols.every((c) => c[r] != null));
      const missing = cols[0].some((_, r) => !complete[r] && cols.some((c) => c[r] != null));
      s.comment("One row per subject, one column per treatment");
      s.add(`m <- cbind(${list.map((i, k) => `${rStr(dsTitle(t, i))} = ${rVec(cols[k])}`).join(",\n           ")})`);
      s.add("m <- m[rowSums(!is.na(m)) > 0, , drop = FALSE]");
      s.add(
        "d <- data.frame(subject = factor(rep(seq_len(nrow(m)), ncol(m))),",
        "                treatment = factor(rep(colnames(m), each = nrow(m)), levels = colnames(m)),",
        "                value = as.vector(m))",
      );
      if (missing) {
        s.comment("Some values are missing, so (like Finch) fit a mixed-effects model with subjects as a random factor");
        s.use("lmerTest").add("fit <- lmerTest::lmer(value ~ treatment + (1 | subject), data = d, REML = TRUE)", "anova(fit)  # Satterthwaite degrees of freedom");
        s.check("anova(fit)[1, 'F value']", "Treatment: F (DFn, DFd)", {
          num: 0,
        });
        return;
      }
      s.add("fit <- aov(value ~ treatment + Error(subject / treatment), data = d)", "summary(fit)");
      s.check("summary(fit)[['Error: subject:treatment']][[1]][1, 'F value']", "F (DFn, DFd)", { num: 0, section: "Repeated measures ANOVA" });
      if (list.length > 2) {
        s.blank().comment("Mauchly's test and the Geisser-Greenhouse / Huynh-Feldt corrections");
        s.use("car").add(
          "mfit <- lm(m ~ 1)",
          "idata <- data.frame(treatment = factor(colnames(m), levels = colnames(m)))",
          "summary(car::Anova(mfit, idata = idata, idesign = ~treatment), multivariate = FALSE)",
        );
      }
      const post = o.postHoc ?? "tukey";
      if (post !== "none") {
        const p2 = post === "gameshowell" || post === "dunnettt3" || post === "scheffe" ? "tukey" : post;
        const ctrl = Math.max(0, list.indexOf(o.control ?? list[0])) + 1;
        s.blank().comment("Multiple comparisons using the residual (subject × treatment) mean square");
        s.helper("pooled", ...(p2 === "dunnett" ? ["dunnett"] : []));
        s.add("err <- summary(fit)[['Error: subject:treatment']][[1]]", "mse <- err['Residuals', 'Mean Sq']; dfe <- err['Residuals', 'Df']");
        const call = `compare_pooled(colMeans(m), rep(nrow(m), ncol(m)), mse, dfe, method = "${p2}"${p2 === "dunnett" ? `, control = ${ctrl}` : ""})`;
        s.add(call);
        s.check(`${call}$p.adjusted[1]`, `${dsTitle(t, list[p2 === "dunnett" ? ctrl - 1 : 0])} vs.`, { col: 7 });
      }
      return;
    }

    case "kruskal": {
      if (summary) throw new Error("nonparametric tests need raw values");
      groupsList(s, t, list);
      s.add("kruskal.test(groups)");
      s.check("kruskal.test(groups)$statistic", "Kruskal-Wallis statistic").check("kruskal.test(groups)$p.value", "P value", {
        section: "Kruskal-Wallis test",
      });
      const corr = o.dunnCorrection ?? "bonferroni";
      const ctrl = o.dunnCompare === "control" ? Math.max(0, list.indexOf(o.control ?? list[0])) + 1 : null;
      s.blank().comment("Dunn's multiple comparisons");
      s.helper("dunn").add(`dunn_test(groups, method = "${corr}"${ctrl ? `, control = ${ctrl}` : ""})`);
      s.check(`abs(dunn_test(groups, method = "${corr}"${ctrl ? `, control = ${ctrl}` : ""})$z[1])`, "", { section: "Dunn's", col: 2 });
      s.check(`dunn_test(groups, method = "${corr}"${ctrl ? `, control = ${ctrl}` : ""})$p.adjusted[1]`, "", { section: "Dunn's", col: 6 });
      if (o.trend && list.length >= 3) {
        s.blank().helper("jt").add("jonckheere(groups)");
        s.check("jonckheere(groups)['J']", "J");
      }
      if (o.medianTest) {
        s.blank().comment("Mood's median test: share of each group above the pooled median");
        s.add("above <- sapply(groups, function(x) c(above = sum(x > median(unlist(groups))), not.above = sum(x <= median(unlist(groups)))))");
        s.add("chisq.test(above, correct = FALSE)");
        s.check("chisq.test(above, correct = FALSE)$statistic", "Chi-square (df)", { num: 0 });
      }
      return;
    }

    case "friedman": {
      if (summary) throw new Error("nonparametric tests need raw values");
      const cols = rowAligned(t, list);
      s.comment("One row per subject, one column per treatment; rows with a missing value are left out");
      s.add(`m <- cbind(${list.map((i, k) => `${rStr(dsTitle(t, i))} = ${rVec(cols[k])}`).join(",\n           ")})`);
      s.add("m <- m[complete.cases(m), , drop = FALSE]", "friedman.test(m)");
      s.check("friedman.test(m)$statistic", "Friedman statistic").check("friedman.test(m)$p.value", "P value", { section: "Friedman test" });
      if (list.length > 2) {
        const corr = o.dunnCorrection ?? "bonferroni";
        const ctrl = o.dunnCompare === "control" ? Math.max(0, list.indexOf(o.control ?? list[0])) + 1 : null;
        const call = `dunn_friedman(m, method = "${corr}"${ctrl ? `, control = ${ctrl}` : ""})`;
        s.blank().helper("dunnFriedman").add(call).check(`abs(${call}$z[1])`, "", { section: "Dunn's", col: 2 }).check(`${call}$p.adjusted[1]`, "", { section: "Dunn's", col: 6 });
      }
      return;
    }

    case "twoway": {
      if (o.repeated) {
        if (summary) throw new Error("repeated measures need raw values");
        s.comment("Long format: one value per subject (subcolumn) and row");
        const rowsOut: Array<{
          v: number;
          r: string;
          c: string;
          subj: string;
        }> = [];
        for (let r = 0; r < usedRows(t); r++)
          for (const i of list)
            for (let sc = 0; sc < subcolumnCount(t); sc++) {
              const v = usable(t, i, sc, r);
              if (v != null)
                rowsOut.push({
                  v,
                  r: factorRowLabel(t, r),
                  c: dsTitle(t, i),
                  subj: `${dsTitle(t, i)}:${sc + 1}`,
                });
            }
        longFrame(s, rowsOut, t, list);
        s.add("d$subject <- factor(d$subject)");
        const fr = o.factorNames?.[0]?.trim() || "Row factor";
        const fc = o.factorNames?.[1]?.trim() || "Column factor";
        const perSubject = new Map<string, number>();
        rowsOut.forEach((x) => perSubject.set(x.subj, (perSubject.get(x.subj) ?? 0) + 1));
        const nRowLevels = new Set(rowsOut.map((x) => x.r)).size;
        if ([...perSubject.values()].every((n) => n === nRowLevels)) {
          // no missing values: Finch reports the classical split-plot ANOVA, which aov() repeats exactly
          s.comment("No missing values: classical repeated-measures (split-plot) ANOVA");
          s.add(
            'options(contrasts = c("contr.sum", "contr.poly"))',
            "fit <- aov(value ~ rowf * colf + Error(subject / rowf), data = d)",
            "summary(fit)",
            'within <- summary(fit)[["Error: subject:rowf"]][[1]]; rownames(within) <- trimws(rownames(within))',
            'between <- summary(fit)[["Error: subject"]][[1]]; rownames(between) <- trimws(rownames(between))',
          );
          s.check("within['rowf:colf', 'F value']", `${fr} × ${fc}`, { section: "Source of Variation", col: 1, num: 0 });
          s.check("within['rowf', 'Pr(>F)']", `${fr} (repeated)`, { section: "Source of Variation", col: 2 });
          s.check("between['colf', 'F value']", `${fc} (between`, { section: "Source of Variation", col: 1, num: 0 });
          s.note("Subjects are the subcolumns of each data set (as in Finch's repeated-measures option). With missing values Finch fits a mixed-effects model instead (lmerTest::lmer).");
          return;
        }
        s.use("lmerTest").add(
          'options(contrasts = c("contr.sum", "contr.poly"))',
          "fit <- lmerTest::lmer(value ~ rowf * colf + (1 | subject), data = d)",
          "anova(fit, type = 3)  # Satterthwaite degrees of freedom",
        );
        s.check("anova(fit, type = 3)['rowf:colf', 'F value']", "", {
          section: "Fixed effects",
          col: 1,
          num: 0,
        });
        s.check("anova(fit, type = 3)['colf', 'DenDF']", "", {
          section: "Fixed effects",
          after: `${fr} (`,
          col: 1,
          num: 2,
        });
        s.note("Subjects are the subcolumns of each data set (as in Finch's repeated-measures option).");
        return;
      }
      if (summary) throw new Error("this script needs raw values; two-way ANOVA from mean, SD and N is not repeated in R");
      const rowsOut: Array<{ v: number; r: string; c: string }> = [];
      const cells = groupedCells(t, list);
      cells.forEach((row, r) =>
        row.forEach((vals, k) =>
          vals.forEach((v) =>
            rowsOut.push({
              v,
              r: factorRowLabel(t, r),
              c: dsTitle(t, list[k]),
            }),
          ),
        ),
      );
      longFrame(s, rowsOut, t, list);
      const one = cells.filter((row) => row.some((c) => c.length)).every((row) => row.every((c) => c.length <= 1));
      s.use("car").add('options(contrasts = c("contr.sum", "contr.poly"))');
      s.add(`fit <- lm(value ~ ${one ? "rowf + colf" : "rowf * colf"}, data = d)`, "car::Anova(fit, type = 3)");
      if (one) s.note("One value per cell: the interaction can't be tested, so the model has main effects only (as in Finch).");
      else s.check("car::Anova(fit, type = 3)['rowf:colf', 'F value']", "Interaction", { section: "Source of Variation", col: 5, num: 0 });
      s.check(`car::Anova(fit, type = 3)['rowf', 'Pr(>F)']`, o.factorNames?.[0]?.trim() || "Row factor", { section: "Source of Variation", col: 2 });
      const post = o.postHoc ?? "sidak";
      if (post !== "none" && !one) {
        s.blank().comment(`Comparisons ${(o.compare ?? "withinRows") === "withinRows" ? "between data sets within each row" : "of cell means"} use the residual mean square`);
        s.add("mse <- deviance(fit) / df.residual(fit)", "cellMeans <- tapply(d$value, list(d$rowf, d$colf), mean); cellN <- tapply(d$value, list(d$rowf, d$colf), length)", "cellMeans");
        s.note("Finch adjusts Šídák and Bonferroni comparisons across all rows together; use adjust_p() with the number of comparisons of the whole family.");
      }
      return;
    }

    case "threeway": {
      if (summary) throw new Error("three-way ANOVA needs raw values");
      const layout = parseThreeWayLayout(list.map((i) => t.datasets[i].title));
      if (typeof layout === "string") throw new Error(layout);
      const v: number[] = [];
      const fa: string[] = [];
      const fb: string[] = [];
      const fc: string[] = [];
      for (let r = 0; r < usedRows(t); r++)
        list.forEach((i) => {
          const [bl, cl2] = t.datasets[i].title.split("/").map((x) => x.trim());
          for (let sc = 0; sc < subcolumnCount(t); sc++) {
            const x = usable(t, i, sc, r);
            if (x != null) (v.push(x), fa.push(t.rowTitles[r] || `Row ${r + 1}`), fb.push(bl), fc.push(cl2));
          }
        });
      s.add(`d <- data.frame(value = ${rVec(v)},`, `  A = factor(${rStrVec(fa)}),`, `  B = factor(${rStrVec(fb)}),`, `  C = factor(${rStrVec(fc)}))`);
      s.use("car").add('options(contrasts = c("contr.sum", "contr.poly"))', "fit <- lm(value ~ A * B * C, data = d)", "car::Anova(fit, type = 3)");
      return;
    }

    case "rmtwowayboth": {
      if (summary) throw new Error("repeated measures need raw values");
      const v: number[] = [];
      const fa: string[] = [];
      const fb: string[] = [];
      const sj: number[] = [];
      for (let sc = 0; sc < subcolumnCount(t); sc++)
        for (let r = 0; r < usedRows(t); r++)
          list.forEach((i) => {
            const x = usable(t, i, sc, r);
            if (x != null) (v.push(x), fa.push(t.rowTitles[r] || `Row ${r + 1}`), fb.push(dsTitle(t, i)), sj.push(sc + 1));
          });
      s.comment("Each subcolumn is one subject measured in every row × data set cell");
      s.add(`d <- data.frame(value = ${rVec(v)},`, `  A = factor(${rStrVec(fa)}),`, `  B = factor(${rStrVec(fb)}),`, `  subject = factor(${rVec(sj)}))`);
      s.comment("Only subjects with a value in every cell are used");
      s.add("full <- names(which(table(d$subject) == nlevels(d$A) * nlevels(d$B)))", "d <- droplevels(d[d$subject %in% full, ])");
      s.add("fit <- aov(value ~ A * B + Error(subject / (A * B)), data = d)", "summary(fit)");
      s.check("summary(fit)[['Error: subject:A']][[1]][1, 'F value']", "", {
        section: "Source of Variation",
        col: 1,
        num: 0,
      });
      s.check("summary(fit)[['Error: subject:A:B']][[1]][1, 'F value']", "", {
        section: "Source of Variation",
        after: "Column factor",
        col: 1,
        num: 0,
      });
      return;
    }

    case "multiplet": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const cells = groupedCells(t, [a, b]);
      const test = o.mtTest ?? "ttest";
      s.comment(`Each row: ${dsTitle(t, b)} vs. ${dsTitle(t, a)}`);
      s.add("rows <- list(");
      const used = cells.map((c, r) => ({ c, r })).filter((x) => x.c[0].length && x.c[1].length);
      used.forEach(({ c, r }, k) => s.add(`  ${rStr(t.rowTitles[r] || `Row ${r + 1}`)} = list(A = ${rVec(c[0])}, B = ${rVec(c[1])})${k < used.length - 1 ? "," : ""}`));
      s.add(")");
      const fn = test === "mannwhitney" ? "wilcox.test(r$B, r$A)$p.value" : `t.test(r$B, r$A, var.equal = ${rBool(test === "ttest")})$p.value`;
      s.add(`p <- sapply(rows, function(r) ${fn})`);
      const fdr = o.fdr ?? "bky";
      const q = (o.fdrQ ?? 1) / 100;
      const first = used.length ? t.rowTitles[used[0].r] || `Row ${used[0].r + 1}` : "";
      s.check("p[[1]]", first, { col: 2 });
      if (fdr === "bky")
        s.helper("bky")
          .add(`data.frame(p = p, discovery = bky_discoveries(p, ${rNum(q)}))`)
          .check(`sum(bky_discoveries(p, ${rNum(q)}))`, "Number of discoveries");
      else if (fdr === "none") s.add(`data.frame(p = p, significant = p < ${rNum(q)})`);
      else {
        const m = fdr === "holm" ? "holmSidak" : fdr;
        s.helper("adjust").add(`data.frame(p = p, adjusted = adjust_p(p, "${m}"))`).check(`adjust_p(p, "${m}")[[1]]`, first, { col: 3 });
      }
      return;
    }

    case "pcorrect": {
      const col = o.a ?? 0;
      const ps: number[] = [];
      const names: string[] = [];
      for (let r = 0; r < usedRows(t); r++) {
        const v = usable(t, col, 0, r);
        if (v != null) (ps.push(v), names.push(t.rowTitles[r] || `Row ${r + 1}`));
      }
      s.add(`p <- setNames(${rVec(ps)},`, `  ${rStrVec(names)})`);
      const m = o.pMethod ?? "holmSidak";
      if (m === "bky") s.helper("bky").add(`bky_discoveries(p, ${rNum(alpha)})`);
      else s.helper("adjust").add(`adjust_p(p, "${m}")`);
      return;
    }

    case "nested": {
      if (list.length < 2) throw new Error("select at least two groups");
      const v: number[] = [];
      const g: string[] = [];
      const sub: string[] = [];
      list.forEach((i) => nestedSubjects(t, i).forEach((sj) => sj.values.forEach((x) => (v.push(x), g.push(dsTitle(t, i)), sub.push(`${dsTitle(t, i)}:${sj.sub + 1}`)))));
      s.comment("Each subcolumn (for example one animal or one culture) is a random factor nested in its group");
      s.add(`d <- data.frame(value = ${rVec(v)},`, `  group = factor(${rStrVec(g)}, levels = ${rStrVec(list.map((i) => dsTitle(t, i)))}),`, `  subcolumn = factor(${rStrVec(sub)}))`);
      s.use("lmerTest").add("fit <- lmerTest::lmer(value ~ group + (1 | subcolumn), data = d, REML = TRUE)");
      if (list.length === 2) {
        s.add("summary(fit)$coefficients  # the second row is the difference between the groups");
        s.check("abs(summary(fit)$coefficients[2, 't value'])", "t, df", {
          num: 0,
        }).check("summary(fit)$coefficients[2, 'df']", "t, df", { num: 1 });
      } else {
        s.add("anova(fit)  # Satterthwaite degrees of freedom");
        s.check("anova(fit)[1, 'F value']", "F (DFn, DFd)", { num: 0 });
      }
      s.add("as.data.frame(lme4::VarCorr(fit))  # variation between and within subcolumns");
      return;
    }

    // ---------------------------------------------------------------- relationships
    case "correlation": {
      const method = o.method ?? "pearson";
      const pairs: Array<{
        name: string;
        x: Array<number | null>;
        y: Array<number | null>;
      }> = [];
      if (t.kind === "xy")
        list.forEach((i) => {
          const p = xyPoints(t, i);
          pairs.push({
            name: dsTitle(t, i),
            x: p.map((q) => q.x),
            y: p.map((q) => q.y),
          });
        });
      else {
        const [x, y] = rowAligned(t, [o.a ?? 0, o.b ?? 1]);
        pairs.push({
          name: `${dsTitle(t, o.a ?? 0)} vs. ${dsTitle(t, o.b ?? 1)}`,
          x,
          y,
        });
      }
      pairs.forEach((p, k) => {
        s.comment(p.name);
        s.add(`x${k + 1} <- ${rVec(p.x)}`, `y${k + 1} <- ${rVec(p.y)}`);
        s.add(`cor.test(x${k + 1}, y${k + 1}, method = "${method}"${method === "pearson" ? `, conf.level = ${cl}` : ""})`);
      });
      s.check(`cor.test(x1, y1, method = "${method}")$estimate`, method === "pearson" ? "Pearson r" : method === "spearman" ? "Spearman r" : "Kendall", { section: "Correlation" });
      if (method !== "pearson") s.note("R gives no confidence interval for Spearman or Kendall correlations; Finch's uses Fisher's z transformation.");
      return;
    }

    case "corrmatrix": {
      const cols = rowAligned(t, list);
      s.add(`m <- cbind(${list.map((i, k) => `${rStr(dsTitle(t, i))} = ${rVec(cols[k])}`).join(",\n           ")})`);
      const method = o.method ?? "pearson";
      s.add(`cor(m, use = "pairwise.complete.obs", method = "${method}")`);
      s.check(`cor(m, use = "pairwise.complete.obs", method = "${method}")[1, 2]`, "", { col: 2 });
      s.add(`p <- outer(seq_len(ncol(m)), seq_len(ncol(m)), Vectorize(function(i, j) if (i == j) 0 else cor.test(m[, i], m[, j], method = "${method}")$p.value))`);
      s.add("dimnames(p) <- list(colnames(m), colnames(m))", "p");
      return;
    }

    case "linreg": {
      xyFrame(s, t, list);
      const through = o.lineThrough as string | undefined;
      const f = through === "origin" ? "Y ~ 0 + X" : through === "point" ? `I(Y - ${rNum(o.fixedY as number)}) ~ 0 + I(X - ${rNum(o.fixedX as number)})` : "Y ~ X";
      list.forEach((i, k) => {
        s.blank().comment(dsTitle(t, i));
        s.add(`fit${k + 1} <- lm(${f}, data = subset(d, set == ${rStr(dsTitle(t, i))}))`, `summary(fit${k + 1})`, `confint(fit${k + 1}, level = ${cl})`);
      });
      if (through !== "origin" && through !== "point") {
        s.check("coef(fit1)[['X']]", "Slope", { num: 0 }).check("coef(fit1)[['(Intercept)']]", "Y-intercept", { num: 0 });
        s.check("summary(fit1)$r.squared", "R squared");
        if (list.length > 1) {
          s.blank().comment("Are the slopes equal? Are the elevations (intercepts) equal, given equal slopes?");
          s.add("anova(lm(Y ~ X + set, data = d), lm(Y ~ X * set, data = d))", "anova(lm(Y ~ X, data = d), lm(Y ~ X + set, data = d))");
          s.check("anova(lm(Y ~ X + set, data = d), lm(Y ~ X * set, data = d))$F[2]", "F (DFn, DFd)", { section: "Compare the lines", num: 0 });
        }
      }
      const nums = (x?: string) =>
        (x ?? "")
          .split(/[\s,;]+/)
          .map(Number)
          .filter((v) => Number.isFinite(v) && (x ?? "").trim() !== "");
      const unk = nums(o.unknowns);
      if (unk.length && through !== "point") {
        s.blank().comment("Unknowns: X read off the line for each Y");
        s.add(`yUnknown <- ${rVec(unk)}`, through === "origin" ? "yUnknown / coef(fit1)[['X']]" : "(yUnknown - coef(fit1)[['(Intercept)']]) / coef(fit1)[['X']]");
      }
      const px = nums(o.predictX);
      if (px.length && through !== "point") {
        s.blank().comment("Predicted Y with confidence and prediction intervals");
        s.add(`newX <- data.frame(X = ${rVec(px)})`, `predict(fit1, newX, interval = "confidence", level = ${cl})`, `predict(fit1, newX, interval = "prediction", level = ${cl})`);
      }
      if (o.diagnostics) {
        s.blank().comment("Leverage, standardized residuals and Cook's distance");
        s.add("data.frame(leverage = hatvalues(fit1), std.residual = rstandard(fit1), cooks.distance = cooks.distance(fit1))");
      }
      return;
    }

    case "deming": {
      xyFrame(s, t, list);
      const lambda = Number.isFinite(o.errorRatio as number) && (o.errorRatio as number) > 0 ? (o.errorRatio as number) : 1;
      s.comment(`Deming regression; error ratio (variance of Y errors / variance of X errors) = ${rNum(lambda)}`);
      s.add(
        "deming <- function(x, y, lambda) {",
        "  sxx <- var(x); syy <- var(y); sxy <- cov(x, y)",
        "  slope <- (syy - lambda * sxx + sqrt((syy - lambda * sxx)^2 + 4 * lambda * sxy^2)) / (2 * sxy)",
        "  c(slope = slope, intercept = mean(y) - slope * mean(x))",
        "}",
      );
      list.forEach((i, k) => s.add(`with(subset(d, set == ${rStr(dsTitle(t, i))}), deming(X, Y, ${rNum(lambda)}))${k === 0 ? "" : ""}`));
      s.check(`with(subset(d, set == ${rStr(dsTitle(t, list[0]))}), deming(X, Y, ${rNum(lambda)}))[['slope']]`, "Slope", { num: 0 });
      s.note("Finch's confidence intervals for Deming regression are not repeated here.");
      return;
    }

    case "blandaltman": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const [A, B] = rowAligned(t, [a, b]);
      const mode = (o.baMode as string) ?? "difference";
      s.add(`A <- ${rVec(A)}  # ${dsTitle(t, a)}`, `B <- ${rVec(B)}  # ${dsTitle(t, b)}`);
      s.add("ok <- !is.na(A) & !is.na(B); A <- A[ok]; B <- B[ok]");
      s.add(`d <- ${mode === "ratio" ? "A / B" : mode === "percent" ? "100 * (A - B) / ((A + B) / 2)" : "A - B"}`);
      s.add("bias <- mean(d); s <- sd(d)", "c(bias = bias, SD = s, lower = bias - 1.96 * s, upper = bias + 1.96 * s)");
      s.check("bias", "Bias", { num: 0 });
      return;
    }

    case "auc": {
      s.comment("Mean Y at each X (trapezoid rule on the means)");
      list.forEach((i, k) => {
        const pts: Array<{ x: number; y: number }> = [];
        for (let r = 0; r < usedRows(t); r++) {
          const x = usable(t, -1, 0, r);
          const sm = x == null ? null : summarize(t, i, r);
          if (x != null && sm) pts.push({ x, y: sm.mean });
        }
        pts.sort((p, q) => p.x - q.x);
        s.add(`x${k + 1} <- ${rVec(pts.map((p) => p.x))}; y${k + 1} <- ${rVec(pts.map((p) => p.y))} - ${rNum(o.baseline ?? 0)}  # ${dsTitle(t, i)}`);
        s.add(`sum(diff(x${k + 1}) * (head(y${k + 1}, -1) + tail(y${k + 1}, -1)) / 2)  # total area`);
      });
      s.check("sum(diff(x1) * (head(y1, -1) + tail(y1, -1)) / 2)", "Total area");
      s.note("Finch splits segments that cross the baseline into positive and negative peaks; the total area is the same.");
      return;
    }

    case "nonlin":
      return nonlinR(spec, t, s, list);

    case "smoothing": {
      xyFrame(s, t, list);
      const method = (o.smoothMethod as string) ?? "lowess";
      s.comment("Smoothing and derivatives of each data set (sorted by X)");
      s.add("for (g in unique(d$set)) {", "  e <- d[d$set == g, ]; e <- e[order(e$X), ]");
      if (method === "lowess") s.add(`  print(lowess(e$X, e$Y, f = ${rNum((o.span as number) ?? 2 / 3)}))`);
      else if (method === "spline") s.add(`  print(predict(smooth.spline(e$X, e$Y${o.splineDf ? `, df = ${rNum(o.splineDf as number)}` : ""}), e$X))`);
      else s.add("  print(data.frame(X = e$X, Y = e$Y))");
      s.add("  print(data.frame(X = head(e$X, -1) + diff(e$X) / 2, slope = diff(e$Y) / diff(e$X)))  # first derivative", "}");
      s.note("Finch's smoothing windows and derivative formulas differ in detail from R's, so values may differ slightly.");
      return;
    }

    // ---------------------------------------------------------------- multivariable models
    case "mixed": {
      const yv = o.yVar ?? t.datasets.length - 1;
      const sv = (o.subjectVar as number | undefined) ?? 0;
      const xs = (o.xVars ?? []).filter((i) => i !== yv && i !== sv && i < t.datasets.length);
      const factors = ((o.factorVars as number[] | undefined) ?? []).filter((i) => xs.includes(i));
      const slope = o.slopeVar != null && xs.includes(o.slopeVar as number) && !factors.includes(o.slopeVar as number) ? (o.slopeVar as number) : null;
      const family = (o.mixedFamily as string | undefined) ?? "gaussian";
      const rows = mvRows(t, yv, xs, sv);
      const nm = (i: number) => `v${i + 1}`;
      s.comment(`One row per measurement (complete rows only). Y = ${dsTitle(t, yv)}; subject = ${dsTitle(t, sv)}${xs.length ? "; " + xs.map((i) => `${nm(i)} = ${dsTitle(t, i)}`).join(", ") : ""}`);
      s.add(`d <- data.frame(Y = ${rVec(rows.y)},`);
      xs.forEach((i, j) => s.add(`  ${nm(i)} = ${rVec(rows.X.map((r) => r[j]))},`));
      s.add(`  subject = factor(${rVec(rows.extra)}))`);
      factors.forEach((i) => s.add(`d$${nm(i)} <- factor(d$${nm(i)})  # a category: compared with its first level`));
      const fixed = !xs.length ? "1" : o.mixedInteractions && xs.length > 1 ? `(${xs.map(nm).join(" + ")})^2` : xs.map(nm).join(" + ");
      const random = slope != null ? `(1 + ${nm(slope)} | subject)` : "(1 | subject)";
      if (family === "gaussian") {
        s.use("lmerTest").add(`fit <- lmerTest::lmer(Y ~ ${fixed} + ${random}, data = d, REML = TRUE)`, "summary(fit)  # t tests with Satterthwaite degrees of freedom", `confint(fit, method = "Wald", level = ${cl})`);
        if (xs.length) s.add("anova(fit, type = 3)  # each term tested as a whole");
        s.add("as.data.frame(VarCorr(fit))  # random-effect variances");
        s.check("unname(lme4::fixef(fit)[1])", "Intercept", { section: "Fixed effects", col: 1 });
        s.check("unname(summary(fit)$coefficients[1, 2])", "Intercept", { section: "Fixed effects", col: 2 });
        s.check("unname(summary(fit)$coefficients[1, 3])", "Intercept", { section: "Fixed effects", col: 3 });
        s.check("lme4::REMLcrit(fit)", "REML criterion");
        // the last coefficient (an interaction when there are any): estimate and Satterthwaite df
        s.check("unname(tail(lme4::fixef(fit), 1))", "", { section: "Fixed effects", col: 1, last: true });
        s.check("unname(tail(summary(fit)$coefficients[, 3], 1))", "", { section: "Fixed effects", col: 3, last: true });
      } else {
        s.use("lme4").add(
          "# glmer's default inner tolerance stops the conditional-mode iterations a little early; a tight tolerance gives the exact Laplace fit",
          `fit <- lme4::glmer(Y ~ ${fixed} + ${random}, family = ${family}, data = d, control = lme4::glmerControl(tolPwrss = 1e-12))`,
          "summary(fit)  # Wald z tests",
          `exp(cbind(${family === "binomial" ? "OddsRatio" : "RateRatio"} = lme4::fixef(fit), confint(fit, method = "Wald", parm = "beta_", level = ${cl})))`,
          "as.data.frame(lme4::VarCorr(fit))",
        );
        s.check("unname(lme4::fixef(fit)[1])", "Intercept", { section: "Fixed effects", col: 1 });
        s.check("unname(sqrt(diag(as.matrix(vcov(fit))))[1])", "Intercept", { section: "Fixed effects", col: 2 });
        s.check("-2 * as.numeric(logLik(fit))", "−2 log-likelihood");
      }
      return;
    }
    case "multreg":
    case "logistic":
    case "poisson": {
      const yv = o.yVar ?? t.datasets.length - 1;
      const off =
        spec.type === "poisson" && o.offsetVar != null && (o.offsetVar as number) >= 0 && (o.offsetVar as number) < t.datasets.length && o.offsetVar !== yv ? (o.offsetVar as number) : undefined;
      const xs = (o.xVars ?? []).filter((i) => i !== yv && i !== off && i < t.datasets.length);
      if (!xs.length) throw new Error("choose at least one X variable");
      const rows = mvRows(t, yv, xs, off);
      const nm = (i: number) => `v${i + 1}`;
      s.comment(`Complete rows only. Y = ${dsTitle(t, yv)}; ${xs.map((i) => `${nm(i)} = ${dsTitle(t, i)}`).join(", ")}${off != null ? `; exposure = ${dsTitle(t, off)}` : ""}`);
      s.add(`d <- data.frame(Y = ${rVec(rows.y)},`);
      xs.forEach((i, j) => s.add(`  ${nm(i)} = ${rVec(rows.X.map((r) => r[j]))},`));
      if (off != null) s.add(`  exposure = ${rVec(rows.extra)},`);
      s.lines[s.lines.length - 1] = s.lines[s.lines.length - 1].replace(/,$/, ")");
      const cats = ((o.categorical as number[] | undefined) ?? []).filter((i) => xs.includes(i));
      cats.forEach((i) => s.add(`d$${nm(i)} <- factor(d$${nm(i)})`));
      const inter = ((o.interactions as Array<[number, number]> | undefined) ?? []).filter(([p, q]) => p !== q && xs.includes(p) && xs.includes(q));
      const terms = [...xs.map(nm), ...inter.map(([p, q]) => `${nm(p)}:${nm(q)}`)].join(" + ");
      if (!cats.length)
        s.check(`coef(fit)[[${rStr(nm(xs[0]))}]]`, dsTitle(t, xs[0]), {
          section: "Parameter estimates",
          col: 1,
        });
      if (spec.type === "multreg") {
        s.add(`fit <- lm(Y ~ ${terms}, data = d)`, "summary(fit)", `confint(fit, level = ${cl})`);
        if (xs.length > 1 && !inter.length) s.use("car").add("car::vif(fit)");
        s.check("summary(fit)$r.squared", "R squared");
      } else if (spec.type === "logistic") {
        s.add(`fit <- glm(Y ~ ${terms}, family = binomial, data = d)`, "summary(fit)", `exp(cbind(OR = coef(fit), confint.default(fit, level = ${cl})))  # odds ratios (Wald CIs)`);
        s.add('anova(update(fit, . ~ 1), fit, test = "Chisq")  # likelihood-ratio test');
        s.check("anova(update(fit, . ~ 1), fit, test = 'Chisq')$Deviance[2]", "Likelihood ratio test", { num: 0 });
        s.use("pROC").add("pROC::auc(d$Y, fitted(fit), quiet = TRUE)  # area under the ROC curve");
        s.check("as.numeric(pROC::auc(d$Y, fitted(fit), quiet = TRUE))", "Area under the ROC curve");
      } else {
        s.add(
          `fit <- glm(Y ~ ${terms}${off != null ? " + offset(log(exposure))" : ""}, family = poisson, data = d)`,
          "summary(fit)",
          `exp(cbind(RateRatio = coef(fit), confint.default(fit, level = ${cl})))`,
        );
      }
      return;
    }

    case "pca": {
      const ds = (o.datasets ?? all(t)).filter((i) => i < t.datasets.length);
      const cols = ds.map((i) => Array.from({ length: usedRows(t) }, (_, r) => usable(t, i, 0, r)));
      s.add(`m <- cbind(${ds.map((i, k) => `${rStr(dsTitle(t, i))} = ${rVec(cols[k])}`).join(",\n           ")})`);
      s.add("m <- m[complete.cases(m), , drop = FALSE]  # rows with a missing value are left out");
      s.add(`pc <- prcomp(m, center = TRUE, scale. = ${rBool(o.standardize !== false)})`, "summary(pc)", "pc$rotation  # loadings");
      s.check("pc$sdev[1]^2", "PC1", { section: "Eigenvalues", col: 1 });
      return;
    }

    case "partialcorr": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const zs = (o.xVars ?? []).filter((i) => i !== a && i !== b && i < t.datasets.length);
      const rows = mvRows(t, b, [a, ...zs]);
      s.add(`y <- ${rVec(rows.y)}  # ${dsTitle(t, b)}`, `x <- ${rVec(rows.X.map((r) => r[0]))}  # ${dsTitle(t, a)}`);
      s.add(`Z <- cbind(${zs.map((i, j) => `${rStr(dsTitle(t, i))} = ${rVec(rows.X.map((r) => r[j + 1]))}`).join(",\n           ")})`);
      s.comment("Correlate the residuals of x and y after regressing both on the control variables");
      s.add("r <- cor(resid(lm(x ~ Z)), resid(lm(y ~ Z)))", "df <- length(y) - 2 - ncol(Z)", "tstat <- r * sqrt(df / (1 - r^2))", "c(r = r, t = tstat, df = df, p = 2 * pt(-abs(tstat), df))");
      s.check("r", "Partial r").check("2 * pt(-abs(tstat), df)", "P value");
      return;
    }

    // ---------------------------------------------------------------- counts
    case "contingency": {
      const full = contingencyMatrix(t);
      const keepR = full.map((row, i) => (row.some((v) => v > 0) ? i : -1)).filter((i) => i >= 0);
      const keepC = t.datasets.map((_, j) => (full.some((row) => (row[j] ?? 0) > 0) ? j : -1)).filter((j) => j >= 0);
      countMatrix(s, t, full, keepR, keepC);
      const test = o.test ?? "fisher";
      const is2 = keepR.length === 2 && keepC.length === 2;
      if (test === "fisher") {
        s.add(is2 ? "fisher.test(tab)" : "fisher.test(tab, simulate.p.value = nrow(tab) * ncol(tab) > 20, B = 20000)");
        s.check("fisher.test(tab)$p.value", "P value", {
          section: "P value and statistical",
        });
      } else {
        s.add(`chisq.test(tab, correct = ${rBool(test === "chi2yates" && is2)})`);
        s.check(`chisq.test(tab, correct = ${rBool(test === "chi2yates" && is2)})$p.value`, "P value", { section: "P value and statistical" });
      }
      if (o.trendTest && keepR.length === 2) s.add("prop.trend.test(tab[1, ], colSums(tab))  # chi-square test for trend");
      if (is2) {
        s.blank().comment("Groups are columns, outcomes rows: risk of the first-row outcome in each group");
        s.add("risk <- tab[1, ] / colSums(tab)", "c(relative.risk = risk[[1]] / risk[[2]], odds.ratio = (tab[1, 1] * tab[2, 2]) / (tab[1, 2] * tab[2, 1]), risk.difference = risk[[1]] - risk[[2]])");
        s.note("The relative risk and odds ratio above compare the first column with the second for the first-row outcome; Finch lets you choose which group and outcome are the reference.");
      }
      return;
    }

    case "mcnemar": {
      const full = contingencyMatrix(t);
      s.add(`tab <- matrix(c(${rNum(full[0]?.[0])}, ${rNum(full[1]?.[0])}, ${rNum(full[0]?.[1])}, ${rNum(full[1]?.[1])}), 2)`);
      s.add("mcnemar.test(tab)  # with continuity correction", "binom.test(tab[1, 2], tab[1, 2] + tab[2, 1])  # exact test on the discordant pairs");
      s.check("mcnemar.test(tab)$statistic", "Chi-square with continuity", {
        num: 0,
      }).check("binom.test(tab[1, 2], tab[1, 2] + tab[2, 1])$p.value", "Exact P value");
      return;
    }

    case "binomial": {
      const full = contingencyMatrix(t);
      const ev = o.eventOutcome === 1 ? 1 : 0;
      const p0 = o.p0 != null && o.p0 > 0 && o.p0 < 1 ? o.p0 : 0.5;
      t.datasets.forEach((_, j) => {
        const n = full.reduce((a, r) => a + (r[j] ?? 0), 0);
        if (!n) return;
        const k = full[ev]?.[j] ?? 0;
        s.comment(dsTitle(t, j));
        s.add(`binom.test(${k}, ${n}, p = ${rNum(p0)}, alternative = "${alt(o.tails)}", conf.level = ${cl})`);
        s.add(`prop.test(${k}, ${n}, correct = FALSE, conf.level = ${cl})$conf.int  # Wilson interval`);
      });
      const j0 = t.datasets.findIndex((_, j) => full.reduce((a, r) => a + (r[j] ?? 0), 0) > 0);
      if (j0 >= 0) s.check(`binom.test(${full[ev]?.[j0] ?? 0}, ${full.reduce((a, r) => a + (r[j0] ?? 0), 0)}, p = ${rNum(p0)}, alternative = "${alt(o.tails)}")$p.value`, dsTitle(t, j0), { col: 5 });
      return;
    }

    case "mantelhaenszel": {
      const full = contingencyMatrix(t);
      const strata = Math.floor(full.length / 2);
      const cells: number[] = [];
      const names: string[] = [];
      for (let k = 0; k < strata; k++) {
        const blk = [full[2 * k].slice(0, 2), full[2 * k + 1].slice(0, 2)];
        if (blk.flat().every((v) => !v)) continue;
        cells.push(blk[0][0], blk[1][0], blk[0][1], blk[1][1]);
        names.push(t.rowTitles[2 * k] || `Stratum ${k + 1}`);
      }
      s.comment("2 × 2 × strata: rows = outcome, columns = group");
      s.add(
        `tab <- array(${rVec(cells)}, dim = c(2, 2, ${names.length}),`,
        `  dimnames = list(outcome = c("event", "no event"), group = ${rStrVec([dsTitle(t, 0), dsTitle(t, 1)])}, stratum = ${rStrVec(names)}))`,
      );
      s.add(`mantelhaen.test(tab, conf.level = ${cl})`);
      return;
    }

    // ---------------------------------------------------------------- survival
    case "survival":
    case "cox": {
      if (spec.type === "cox" && t.kind === "multivar") {
        const tv = o.yVar ?? 0;
        const ev = o.eventVar ?? 1;
        const xs = (o.xVars ?? []).filter((i) => i !== tv && i !== ev && i < t.datasets.length);
        const rows = mvRows(t, tv, xs, ev);
        s.add(`d <- data.frame(time = ${rVec(rows.y)},`, `  event = ${rVec(rows.extra)},`);
        xs.forEach((i, j) => s.add(`  ${rStr(dsTitle(t, i))} = ${rVec(rows.X.map((r) => r[j]))}${j < xs.length - 1 ? "," : ")"}`));
        s.add("names(d) <- make.names(names(d))");
        s.use("survival").add(`fit <- survival::coxph(survival::Surv(time, event) ~ ., data = d, ties = "efron")`, "summary(fit)", "survival::cox.zph(fit)  # proportional-hazards check");
        s.check("summary(fit)$logtest[['test']]", "Likelihood ratio", {
          section: "Model tests",
        });
        return;
      }
      const time: number[] = [];
      const event: number[] = [];
      const group: string[] = [];
      for (let r = 0; r < usedRows(t); r++) {
        const x = usable(t, -1, 0, r);
        if (x == null || x < 0) continue;
        t.datasets.forEach((_, i) => {
          const c = usable(t, i, 0, r);
          if (c === 0 || c === 1) (time.push(x), event.push(c), group.push(dsTitle(t, i)));
        });
      }
      const levels = t.datasets.map((_, i) => dsTitle(t, i)).filter((n) => group.includes(n));
      s.add(`d <- data.frame(time = ${rVec(time)},`, `  event = ${rVec(event)},`, `  group = factor(${rStrVec(group)}, levels = ${rStrVec(levels)}))`);
      s.use("survival");
      if (spec.type === "cox") {
        const ref = dsTitle(t, o.control ?? 0);
        if (levels.includes(ref)) s.add(`d$group <- relevel(d$group, ref = ${rStr(ref)})`);
        s.add(`fit <- survival::coxph(survival::Surv(time, event) ~ group, data = d, ties = "efron")`, "summary(fit)", "survival::cox.zph(fit)");
        s.check("summary(fit)$logtest[['test']]", "Likelihood ratio", {
          section: "Model tests",
        });
        s.check("summary(fit)$logtest[['pvalue']]", "Likelihood ratio", {
          section: "Model tests",
          col: 3,
        });
        return;
      }
      s.add(`km <- survival::survfit(survival::Surv(time, event) ~ group, data = d, conf.type = "log-log", conf.int = ${cl})`, "summary(km)$table  # medians with confidence limits");
      s.check("summary(km)$table[1, 'median']", "Median survival", {
        section: "Data summary",
      });
      const w = o.survWeight ?? "logrank";
      if (levels.length >= 2) {
        if (w === "logrank") {
          s.add("survival::survdiff(survival::Surv(time, event) ~ group, data = d)  # log-rank test");
          s.check("survival::survdiff(survival::Surv(time, event) ~ group, data = d)$chisq", "Chi square", { section: "Log-rank" });
        } else s.helper("logrank").add(`with(d, weighted_logrank(time, event, group, weight = "${w}"))`);
        s.helper("logrank").blank().comment("The same comparison with other weightings, for reference");
        s.add('sapply(c("logrank", "gehan-breslow", "tarone-ware", "peto-peto"), function(w) with(d, weighted_logrank(time, event, group, weight = w)))');
        (
          [
            ["logrank", "Log-rank"],
            ["gehan-breslow", "Gehan-Breslow"],
            ["tarone-ware", "Tarone-Ware"],
            ["peto-peto", "Peto-Peto"],
          ] as const
        ).forEach(([key, label]) => s.check(`with(d, weighted_logrank(time, event, group, weight = "${key}"))[["chisq"]]`, label, { section: "other weightings" }));
      }
      if (o.rmstTau) s.add(`print(km, rmean = ${rNum(o.rmstTau)})  # restricted mean survival time`);
      return;
    }

    // ---------------------------------------------------------------- ROC
    case "roc": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const ctrl = S.clean(columnValues(t, a));
      const pat = S.clean(columnValues(t, b));
      const r = S.rocCurve(ctrl, pat);
      s.add(`controls <- ${rVec(ctrl)}  # ${dsTitle(t, a)}`, `patients <- ${rVec(pat)}  # ${dsTitle(t, b)}`);
      s.use("pROC").add(
        `r <- pROC::roc(controls = controls, cases = patients, direction = "${r.direction === "higher" ? "<" : ">"}", ci = TRUE, ci.method = "delong", conf.level = ${cl})`,
        "r",
        'pROC::coords(r, "best", best.method = "youden")',
      );
      s.add("wilcox.test(patients, controls)$p.value  # P value for area = 0.5");
      s.check("as.numeric(r$auc)", "Area", { section: "Area under the ROC" });
      if (o.paucLow != null && o.paucHigh != null) s.add(`pROC::auc(r, partial.auc = c(${rNum(o.paucHigh / 100)}, ${rNum(o.paucLow / 100)}), partial.auc.focus = "specificity")`);
      return;
    }

    case "roccompare": {
      const st = o.eventVar ?? -1;
      const m1 = o.a ?? 0;
      const m2 = o.b ?? 1;
      if (st < 0) throw new Error("choose the status variable");
      s.use("pROC");
      if (!o.rocUnpaired) {
        const rows = mvRows(t, st, [m1, m2]);
        s.add(`status <- ${rVec(rows.y)}`, `m1 <- ${rVec(rows.X.map((r) => r[0]))}  # ${dsTitle(t, m1)}`, `m2 <- ${rVec(rows.X.map((r) => r[1]))}  # ${dsTitle(t, m2)}`);
        s.add("r1 <- pROC::roc(status, m1, quiet = TRUE); r2 <- pROC::roc(status, m2, quiet = TRUE)", 'pROC::roc.test(r1, r2, method = "delong", paired = TRUE)');
        s.check("pROC::roc.test(r1, r2, method = 'delong', paired = TRUE)$p.value", "P value", { section: "Difference" });
      } else {
        const st2 = o.eventVar2 ?? st;
        const r1 = mvRows(t, st, [m1]);
        const r2 = mvRows(t, st2, [m2]);
        s.add(`status1 <- ${rVec(r1.y)}; m1 <- ${rVec(r1.X.map((r) => r[0]))}`, `status2 <- ${rVec(r2.y)}; m2 <- ${rVec(r2.X.map((r) => r[0]))}`);
        s.add("r1 <- pROC::roc(status1, m1, quiet = TRUE); r2 <- pROC::roc(status2, m2, quiet = TRUE)", 'pROC::roc.test(r1, r2, method = "delong", paired = FALSE)');
      }
      return;
    }
  }
  s.note("Finch can't write R code for this analysis yet.");
  s.lines = [];
}

function pT(tv: string, df: string, tails?: string): string {
  return tails === "greater" ? `p <- pt(${tv}, ${df}, lower.tail = FALSE); p` : tails === "less" ? `p <- pt(${tv}, ${df}); p` : `p <- 2 * pt(-abs(${tv}), ${df}); p`;
}

function longFrame(s: Script, rows: Array<{ v: number; r: string; c: string; subj?: string }>, t: DataTable, list: number[]) {
  const rowLevels = [...new Set(rows.map((x) => x.r))];
  s.add(`d <- data.frame(value = ${rVec(rows.map((x) => x.v))},`);
  s.add(`  rowf = factor(${rStrVec(rows.map((x) => x.r))}, levels = ${rStrVec(rowLevels)}),`);
  s.add(`  colf = factor(${rStrVec(rows.map((x) => x.c))}, levels = ${rStrVec(list.map((i) => dsTitle(t, i)))})${rows[0]?.subj != null ? "," : ")"}`);
  if (rows[0]?.subj != null) s.add(`  subject = ${rStrVec(rows.map((x) => x.subj!))})`);
}

function xyFrame(s: Script, t: DataTable, list: number[]) {
  const X: number[] = [];
  const Y: number[] = [];
  const set: string[] = [];
  list.forEach((i) => xyPoints(t, i).forEach((p) => (X.push(p.x), Y.push(p.y), set.push(dsTitle(t, i)))));
  s.add(`d <- data.frame(X = ${rVec(X)},`, `  Y = ${rVec(Y)},`, `  set = ${rStrVec(set)})`);
}

function countMatrix(s: Script, t: DataTable, full: number[][], keepR: number[], keepC: number[]) {
  s.add(`tab <- matrix(${rVec(keepR.flatMap((r) => keepC.map((c) => full[r][c])))}, nrow = ${keepR.length}, byrow = TRUE,`);
  s.add(`  dimnames = list(${rStrVec(keepR.map((r) => t.rowTitles[r] || `Row ${r + 1}`))}, ${rStrVec(keepC.map((c) => dsTitle(t, c)))}))`, "tab");
}

function nonlinR(spec: AnalysisSpec, t: DataTable, s: Script, list: number[]) {
  const o = spec.options;
  const { model, id } = nonlinModel(o);
  const eq = id ? MODELS[id].equation : (o.equation ?? "");
  const { rhs: rhs0, usesPow } = equationToR(eq);
  if (usesPow) s.helper("pow");
  const opts = nonlinFitOptions(o, model.params);
  const fixed = opts.fixed ?? {};
  let rhs = rhs0;
  for (const [p, v] of Object.entries(fixed)) rhs = rhs.replace(new RegExp(`\\b${p}\\b`, "g"), `(${rNum(v)})`);
  const free = model.params.filter((p) => !(p in fixed));
  const bounds = opts.bounds ?? {};
  const hasBounds = free.some((p) => bounds[p]);
  const w = o.weighting ?? "none";
  const weightExpr: Record<string, string> = {
    "1/Y^2": "1 / Y^2",
    "1/Y": "1 / abs(Y)",
    "1/X^2": "1 / X^2",
  };
  if (w === "1/SD^2" || w === "poisson") s.note(`Weighting "${w}" is not repeated here; the script fits without weights.`);
  if (o.robust) s.note("Robust fitting is not repeated here; the script uses ordinary least squares.");
  if (o.removeOutliers) s.note("Automatic outlier removal is not repeated here.");
  if (o.shared?.length)
    s.note(`Shared (global) parameters: ${o.shared.join(", ")}. The script fits each data set on its own; see the nls() formula indexing in R's documentation to share parameters.`);
  xyFrame(s, t, list);
  s.comment(`Model: ${model.name}`);
  s.comment(eq.replace(/\n/g, "; "));
  for (const [p, v] of Object.entries(fixed)) s.comment(`${p} is fixed at ${rNum(v)}`);
  list.forEach((i, k) => {
    const pts = xyPoints(t, i);
    let start: number[] = [];
    try {
      const fit = S.fitModel(
        model,
        pts.map((p) => p.x),
        pts.map((p) => p.y),
        {
          ...opts,
          weighting: w === "1/SD^2" || w === "poisson" ? "none" : w,
          robust: false,
          outlierQ: undefined,
          profile: false,
        },
      );
      start = fit.params.map((p) => p.value);
    } catch {
      start = model.params.map(() => 1);
    }
    const st = free.map((p) => `${p} = ${rNum(start[model.params.indexOf(p)])}`).join(", ");
    s.blank().comment(`${dsTitle(t, i)} (starting values are Finch's best-fit values)`);
    const args = [`Y ~ ${rhs}`, `data = subset(d, set == ${rStr(dsTitle(t, i))})`, `start = list(${st})`];
    if (weightExpr[w]) args.push(`weights = ${weightExpr[w]}`);
    if (hasBounds) {
      args.push('algorithm = "port"');
      args.push(`lower = c(${free.map((p) => rNum(bounds[p]?.[0] ?? -Infinity)).join(", ")})`, `upper = c(${free.map((p) => rNum(bounds[p]?.[1] ?? Infinity)).join(", ")})`);
    }
    s.add(
      `fit${k + 1} <- nls(${args.join(",\n            ")})`,
      `summary(fit${k + 1})`,
      `confint.default(fit${k + 1}, level = ${rNum(confOf(spec))})  # asymptotic (Wald) intervals, as Finch reports by default`,
    );
  });
  if (free.length)
    s.check(`coef(fit1)[[${rStr(free[0])}]]`, free[0], {
      section: "Curve fit results",
    });
  if (o.compareModel && o.compareModel !== id && !o.useEquation) {
    const alt2 = MODELS[o.compareModel as keyof typeof MODELS];
    if (alt2) {
      const r2 = equationToR(alt2.equation);
      s.blank().comment(`Compare with: ${alt2.name}. Supply starting values for its parameters (${alt2.params.join(", ")}).`);
      s.add(
        `# fitB <- nls(Y ~ ${r2.rhs}, data = subset(d, set == ${rStr(dsTitle(t, list[0]))}), start = list(...))`,
        "# anova(fit1, fitB)  # extra sum-of-squares F test, when one model is nested in the other",
        "# AIC(fit1, fitB)",
      );
    }
  }
}
