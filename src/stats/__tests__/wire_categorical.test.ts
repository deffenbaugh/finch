/**
 * Counts, diagnostics and survival analyses wired into result sheets.
 * Reference values from R 4.6 (survival, pROC); the full script is reproduced in the comments
 * (library(survival); library(pROC)).
 */
import { describe, it, expect } from "vitest";
import { analysisInfo, runAnalysis, type ResultSheet } from "../../lib/analyses";
import { newTable } from "../../lib/factory";
import { niceTimes, parseNumberList, stratumName } from "../../lib/analyses/categorical";
import type { AnalysisOptions, AnalysisType, DataTable, TableKind } from "../../types";

/** A table whose data set i has the given single-subcolumn values. */
function table(kind: TableKind, cols: (number | null)[][], opts: { x?: number[]; rowTitles?: string[]; titles?: string[] } = {}): DataTable {
  const nRows = Math.max(1, ...cols.map((c) => c.length), opts.x?.length ?? 0, opts.rowTitles?.length ?? 0);
  const t = newTable(kind, { datasets: cols.length, rows: nRows });
  cols.forEach((c, i) => {
    t.datasets[i].title = opts.titles?.[i] ?? String.fromCharCode(65 + i);
    for (let r = 0; r < nRows; r++) t.datasets[i].values[0][r] = c[r] ?? null;
  });
  if (opts.x) for (let r = 0; r < nRows; r++) t.x[r] = opts.x[r] ?? null;
  if (opts.rowTitles) t.rowTitles = [...opts.rowTitles];
  return t;
}
const analyze = (type: AnalysisType, t: DataTable, options: AnalysisOptions = {}) => runAnalysis({ id: "a", name: type, tableId: t.id, type, options: { ...analysisInfo(type).defaults(t), ...options } }, t);
const cell = (r: ResultSheet, label: string | RegExp): string[] | undefined => {
  for (const s of r.sections) {
    for (const rr of s.rows ?? []) if (typeof label === "string" ? rr[0] === label : label.test(rr[0])) return rr.slice(1);
    for (const rr of s.table?.rows ?? []) if (typeof label === "string" ? rr[0] === label : label.test(rr[0])) return rr.slice(1);
  }
  return undefined;
};
const section = (r: ResultSheet, title: string | RegExp) => r.sections.find((s) => (typeof title === "string" ? s.title === title : title.test(s.title)));
const num = (s: string) => Number(s.replace(/%$/, ""));
const range = (s: string) => s.split(/% to | to /).map((x) => Number(x.replace(/%$/, "")));

/** Survival table: one row per subject, the code in its group's column. */
function survivalTable(groups: Array<Array<[number, 0 | 1]>>): DataTable {
  const x: number[] = [];
  const cols: (number | null)[][] = groups.map(() => []);
  groups.forEach((g, gi) =>
    g.forEach(([time, ev]) => {
      x.push(time);
      cols.forEach((c, k) => (c[x.length - 1] = k === gi ? ev : null));
    }),
  );
  return table("survival", cols, { x });
}
// R: d <- data.frame(time=c(5,8,12,15,20,22,30,35, 10,14,18,25,30,40,45,50, 20,28,35,42,50,55,60,65),
//      status=c(1,1,0,1,1,0,1,0, 1,0,1,1,0,1,1,0, 1,0,1,1,0,1,0,1), g=factor(rep(c("A","B","C"),each=8)))
const SURV: Array<Array<[number, 0 | 1]>> = [
  [[5, 1], [8, 1], [12, 0], [15, 1], [20, 1], [22, 0], [30, 1], [35, 0]],
  [[10, 1], [14, 0], [18, 1], [25, 1], [30, 0], [40, 1], [45, 1], [50, 0]],
  [[20, 1], [28, 0], [35, 1], [42, 1], [50, 0], [55, 1], [60, 0], [65, 1]],
];

describe("contingency tables", () => {
  const t2 = () => table("contingency", [[10, 90], [20, 80]], { rowTitles: ["Died", "Survived"], titles: ["Drug", "Placebo"] });
  it("2×2: risk difference (Newcombe), NNT, report sentence and expected-count check", () => {
    // R: w1<-prop.test(10,100,correct=FALSE)$conf.int; w2<-prop.test(20,100,correct=FALSE)$conf.int
    //    rd<- .1-.2; rd-sqrt((.1-w1[1])^2+(w2[2]-.2)^2); rd+sqrt((w1[2]-.1)^2+(.2-w2[1])^2) → -0.1994739, -0.0001490
    const r = analyze("contingency", t2());
    const rd = cell(r, /^Risk difference: Drug − Placebo/)!;
    expect(num(rd[0])).toBeCloseTo(-0.1, 6);
    expect(range(rd[1])[0]).toBeCloseTo(-0.1994739, 4);
    expect(range(rd[1])[1]).toBeCloseTo(-0.000149, 6);
    // NNT = 1/0.1 = 10 (benefit); RD CI excludes 0 → NNTB 1/0.19947 = 5.013 to 1/0.000149 = 6711
    const nnt = cell(r, "Number needed to treat")!;
    expect(nnt[0]).toMatch(/^10 \(NNTB/);
    expect(nnt[1]).toMatch(/^NNTB 5\.01/);
    expect(section(r, "P value and statistical significance")!.reportSentence).toMatch(/Died occurred in 10 of 100 \(10%\) in Drug and 20 of 100 \(20%\) in Placebo; Fisher's exact test, P = 0\.0734/);
    expect(r.assumptions?.[0].ok).toBe(true);
  });
  it("orientation: the reference group and event can be swapped; 90% CI honoured", () => {
    // R: rr <- .5; se <- sqrt(1/10-1/100+1/20-1/100); exp(log(rr)+c(-1,1)*qnorm(.95)*se) → 0.2763167 0.9047589
    const r = analyze("contingency", t2(), { confidenceLevel: 0.9 });
    expect(section(r, "Effect size")!.table!.headers[2]).toBe("90% CI");
    expect(range(cell(r, /^Relative risk of Died: Drug vs\. Placebo/)![1])).toEqual([0.2763, 0.9048]);
    const s = analyze("contingency", t2(), { refGroup: 0 });
    expect(cell(s, /^Relative risk of Died: Placebo vs\. Drug/)![0]).toBe("2");
    const e = analyze("contingency", t2(), { eventOutcome: 1 });
    // survival 0.9 vs 0.8 → RR 1.125
    expect(cell(e, /^Relative risk of Survived: Drug vs\. Placebo/)![0]).toBe("1.125");
  });
  it("NNT whose interval crosses zero runs through infinity", () => {
    const r = analyze("contingency", table("contingency", [[10, 90], [12, 88]]));
    expect(cell(r, "Number needed to treat")![1]).toMatch(/^NNTH .* to ∞ to NNTB /);
  });
  it("chi-square on a table with small expected counts warns and fails the assumption", () => {
    const r = analyze("contingency", table("contingency", [[3, 1], [1, 4]]), { test: "chi2" });
    expect(r.warning).toMatch(/expected count below 5/);
    expect(r.assumptions?.[0].ok).toBe(false);
    // R: chisq.test(matrix(c(10,90,20,80),2), correct=FALSE) → X-squared = 3.9215686, p = 0.04767038
    expect(cell(analyze("contingency", t2(), { test: "chi2" }), "Chi-square, df")).toEqual(["3.922, 1"]);
  });
  it("diagnostic test: sensitivity, specificity, predictive values, likelihood ratios", () => {
    // columns = Disease (present), Healthy (absent); rows = Positive, Negative → TP 45, FP 10, FN 5, TN 90
    // R: binom.test(45,50)$conf.int → 0.7818646 0.9667249; binom.test(90,100) → 0.8237774 0.9509953
    //    binom.test(45,55) → 0.6909515 0.9092095; binom.test(90,95) → 0.8814372 0.9826921
    //    LR+ = 9; se <- sqrt(1/45-1/50+1/10-1/100); 9*exp(c(-1,1)*qnorm(.975)*se) → 4.9630502 16.3206085
    const t = table("contingency", [[45, 5], [10, 90]], { rowTitles: ["Positive", "Negative"], titles: ["Disease", "Healthy"] });
    const r = analyze("contingency", t, { diagnostic: true });
    expect(cell(r, "Sensitivity")![0]).toBe("90%");
    expect(range(cell(r, "Sensitivity")![1])).toEqual([78.19, 96.67]);
    expect(range(cell(r, "Specificity")![1])).toEqual([82.38, 95.1]);
    expect(range(cell(r, "Positive predictive value")![1])).toEqual([69.1, 90.92]);
    expect(range(cell(r, "Negative predictive value")![1])).toEqual([88.14, 98.27]);
    expect(cell(r, "Likelihood ratio, positive test")).toEqual(["9", "4.963 to 16.321"]);
    expect(cell(r, "Youden's index (J)")![0]).toBe("0.8");
    // at a prevalence of 10%: PPV = .9*.1/(.9*.1+.1*.9) = 0.5
    expect(cell(analyze("contingency", t, { diagnostic: true, prevalence: 0.1 }), /^Positive predictive value \(prevalence 10%\)/)![0]).toBe("50%");
  });
  it("r×c tables use Fisher's exact test (no chi-square fallback)", () => {
    // R: fisher.test(matrix(c(3,1,5, 2,6,1, 4,2,7),3,byrow=TRUE))$p.value → 0.07340601
    const r = analyze("contingency", table("contingency", [[3, 2, 4], [1, 6, 2], [5, 1, 7]]));
    expect(r.title).toBe("Fisher's exact test");
    expect(cell(r, "Test")).toEqual(["Fisher's exact test (3×3)"]);
    expect(cell(r, "P value")).toEqual(["0.0734"]);
    expect(cell(r, "Method")![0]).toMatch(/^Exact/);
  });
  it("chi-square test for trend over ordered columns", () => {
    // R: prop.trend.test(c(2,5,9,14), c(30,30,30,30)) → X-squared = 14.222222, p = 0.0001624408
    const t = table("contingency", [[2, 28], [5, 25], [9, 21], [14, 16]], { rowTitles: ["Responded", "No response"] });
    const r = analyze("contingency", t, { trendTest: true });
    const s = section(r, "Chi-square test for trend")!;
    expect(s.rows![0][1]).toBe("14.222, 1");
    expect(s.rows![1][1]).toBe("0.0002");
    expect(s.reportSentence).toMatch(/increased/);
  });
});

describe("survival", () => {
  const t = () => survivalTable(SURV);
  it("median survival with log-log CI, log-rank and Peto-Peto tests", () => {
    // R: print(survfit(Surv(time,status)~g, data=d, conf.type="log-log")) → medians 20, 40, 55; lower 5, 10, 20; upper NA
    //    survdiff(Surv(time,status)~g, d) → chisq 5.8786339, p 0.05290185; rho=1 → 5.7835280, p 0.05547826
    const r = analyze("survival", t());
    expect(cell(r, "Median survival")).toEqual(["20", "40", "55"]);
    expect(cell(r, "Median survival, lower 95% CI")).toEqual(["5", "10", "20"]);
    expect(cell(r, "Median survival, upper 95% CI")).toEqual(["Not reached", "Not reached", "Not reached"]);
    expect(section(r, "Log-rank (Mantel-Cox) test")!.rows![0]).toEqual(["Chi square", "5.879"]);
    const pp = analyze("survival", t(), { survWeight: "peto-peto" });
    expect(section(pp, "Peto-Peto (Peto-Peto-Prentice) test")!.rows![0]).toEqual(["Chi square", "5.784"]);
    expect(cell(pp, "Peto-Peto (Peto-Peto-Prentice) test")).toEqual(["5.784", "2", "0.0555"]);
    expect(section(r, "Log-rank (Mantel-Cox) test")!.reportSentence).toMatch(/^Median survival was 20 \(95% CI 5 to Not reached\) in A, .*χ²\(2\) = 5\.88, P = 0\.0529; hazard ratio B vs\. A 0\.413/);
  });
  it("pairwise log-rank tests (Holm) and the test for trend", () => {
    // R: pairwise survdiff p → 0.2216731 0.03151319 0.1540279; p.adjust(holm) → 0.3080558 0.09453958 0.3080558
    //    s0<-survdiff(...); U<-sum(1:3*(s0$obs-s0$exp)); U^2/(t(1:3)%*%s0$var%*%(1:3)) → 5.7695778, p 0.01630595
    const r = analyze("survival", t());
    const pw = section(r, /^Pairwise comparisons/)!.table!.rows;
    expect(pw.map((x) => x[2])).toEqual(["0.2217", "0.0315", "0.1540"]);
    expect(pw.map((x) => x[3])).toEqual(["0.3081", "0.0945", "0.3081"]);
    const tr = section(r, "Log-rank test for trend")!;
    expect(tr.rows![0][1]).toBe("5.77");
    expect(tr.rows![2][1]).toBe("0.0163");
  });
  it("hazard ratios vs. the reference group (Mantel-Haenszel and log-rank) and the forest plot", () => {
    // R: s <- survdiff(Surv(time,status)~g, droplevels(d[d$g %in% c("A","B"),])); v <- s$var[2,2]; l <- (s$obs[2]-s$exp[2])/v
    //    exp(l) → 0.4125292, CI exp(l ± qnorm(.975)/sqrt(v)) → 0.0997078 1.7067906; (O2/E2)/(O1/E1) → 0.4955006
    const r = analyze("survival", t());
    expect(cell(r, "B / A")).toEqual(["0.4125", "0.09971 to 1.707", "0.4955", expect.any(String)]);
    expect(r.forest!.rows[0]).toMatchObject({ label: "B vs. A" });
    expect(r.forest!.rows[0].estimate).toBeCloseTo(0.4125292, 6);
    expect(r.forest!.ratio).toBe(true);
    // a different reference group
    expect(cell(analyze("survival", t(), { control: 1 }), "A / B")![0]).toBe("2.424");
  });
  it("restricted mean survival time (τ defaults to the shortest longest follow-up) and number at risk", () => {
    // R: summary(survfit(Surv(time,status)~g, d), rmean=35)$table → rmean 21.5, 27.9375, 33.125; se 4.0539333 3.3815122 1.7539019
    const r = analyze("survival", t());
    const s = section(r, /^Restricted mean survival time \(up to τ = 35\)/)!;
    expect(s.table!.rows.map((x) => x.slice(1, 3))).toEqual([
      ["21.5", "4.054"],
      ["27.938", "3.382"],
      ["33.125", "1.754"],
    ]);
    expect(section(analyze("survival", t(), { rmstTau: 20 }), /τ = 20/)).toBeTruthy();
    // R: summary(survfit(Surv(time,status)~g, d), times=c(0,20,40))$n.risk → A 8 4 0, B 8 5 3, C 8 8 5
    const nar = analyze("survival", t(), { riskTimes: "0, 20, 40" });
    expect(section(nar, "Number at risk")!.table!.rows).toEqual([
      ["A", "8", "4", "0"],
      ["B", "8", "5", "3"],
      ["C", "8", "8", "5"],
    ]);
  });
  it("proportional-hazards assumption check and report", () => {
    // R: cox.zph(coxph(Surv(time,status)~g, d)) → GLOBAL chisq 0.3228768, df 2, p 0.8509189
    const r = analyze("survival", t());
    const ph = r.assumptions!.find((a) => a.name === "Proportional hazards")!;
    expect(ph.ok).toBe(true);
    expect(ph.detail).toMatch(/χ²\(2\) = 0\.323, P = 0\.8509/);
  });
  it("keeps the skipped-row note", () => {
    const tt = table("survival", [[1, 2, 0, 1], [1, 0, 1, 1]], { x: [5, 10, -7, 12] });
    expect(analyze("survival", tt).sections.find((s) => s.title === "Note")?.note).toMatch(/^3 rows were skipped/);
  });
});

describe("Cox regression", () => {
  it("hazard ratios at the chosen confidence level, proportional-hazards test and forest plot", () => {
    // R: cf <- coxph(Surv(time,status)~g, d); exp(cbind(coef(cf), confint(cf, level=.9)))
    //    → gB 0.4338204 (0.13957149, 1.3484138); gC 0.1617642 (0.04269344, 0.6129197)
    //    cox.zph(cf) → GLOBAL 0.3228768, df 2, p 0.8509189
    const r = analyze("cox", survivalTable(SURV), { confidenceLevel: 0.9 });
    expect(cell(r, "B")!.slice(2, 4)).toEqual(["0.4338", "0.1396 to 1.348"]);
    expect(cell(r, "C")!.slice(2, 4)).toEqual(["0.1618", "0.04269 to 0.6129"]);
    expect(cell(r, "Global")).toEqual(["0.3229", "2", "0.8509"]);
    expect(r.assumptions!.find((a) => a.name === "Proportional hazards")!.ok).toBe(true);
    // 15 events for 2 group terms: below the 10-per-term rule of thumb
    expect(r.assumptions!.find((a) => a.name === "Enough events per term")!.ok).toBe(false);
    expect(r.forest!.rows.map((x) => x.label)).toEqual(["B vs. A", "C vs. A"]);
    expect(r.forest!.level).toBe(90);
    expect(r.sections[0].reportSentence).toMatch(/B vs\. A hazard ratio 0\.434 \[90% CI 0\.14 to 1\.35\]/);
  });
});

describe("ROC curve", () => {
  // R: ctrl<-c(1.2,2.3,1.8,3.1,2.7,1.5,2.0,3.5,2.2,1.9); pat<-c(3.2,4.1,2.9,5.0,3.8,2.5,4.4,3.6,4.8,3.0)
  const ctrl = [1.2, 2.3, 1.8, 3.1, 2.7, 1.5, 2.0, 3.5, 2.2, 1.9];
  const pat = [3.2, 4.1, 2.9, 5.0, 3.8, 2.5, 4.4, 3.6, 4.8, 3.0];
  it("Youden cutoff, partial AUC and confidence level", () => {
    // R: r <- roc(controls=ctrl, cases=pat, direction="<"); coords(r, "best", best.method="youden") → 2.8, spec 0.8, sens 0.9
    //    auc(r, partial.auc=c(1,.8), partial.auc.focus="specificity") → 0.13; partial.auc.correct=TRUE → 0.8056
    //    ci.auc(r, method="delong", conf.level=.9) → 0.8232 to 1
    const r = analyze("roc", table("column", [ctrl, pat]), { paucLow: 80, paucHigh: 100, confidenceLevel: 0.9 });
    // > 2.4 (sens 1, spec 0.7) and > 2.8 (sens 0.9, spec 0.8) tie at J = 0.7: R coords(r, x=c(2.4, 2.8)) → the same J;
    // pROC reports only 2.8 (floating-point rounding of 0.9 + 0.8), Finch the first and lists the tie
    expect(cell(r, "Cutoff")).toEqual(["> 2.4"]);
    expect(cell(r, "Sensitivity")).toEqual(["100%"]);
    expect(cell(r, "Specificity")).toEqual(["70%"]);
    expect(cell(r, "Other cutoffs with the same J")).toEqual(["> 2.8"]);
    expect(cell(r, "Partial area")).toEqual(["0.13"]);
    expect(num(cell(r, "Standardized partial area (McClish)")![0])).toBeCloseTo(0.8056, 4);
    expect(range(cell(r, "90% confidence interval (DeLong)")![0])[0]).toBeCloseTo(0.8232, 4);
    expect(r.sections[0].reportSentence).toMatch(/cutoff maximizing Youden's index was > 2\.4 \(sensitivity 100%, specificity 70%\)/);
  });
});

describe("McNemar's test", () => {
  it("chi-square with and without correction, exact P and conditional odds ratio", () => {
    // R: mm <- matrix(c(30,4,12,54),2); mcnemar.test(mm) → 3.0625, p 0.08011831; correct=FALSE → 4, p 0.04550026
    //    binom.test(12,16)$p.value → 0.07681274; OR 12/4 = 3, CI from binom.test(12,16)$conf.int: q/(1-q) → 0.9092320 12.7623445
    const t = table("contingency", [[30, 4], [12, 54]], { rowTitles: ["Before +", "Before −"], titles: ["After +", "After −"] });
    const r = analyze("mcnemar", t);
    expect(cell(r, "Exact P value (binomial)")).toEqual(["0.0768"]);
    expect(cell(r, "P value (continuity corrected)")).toEqual(["0.0801"]);
    expect(cell(r, "Chi-square without correction, df")).toEqual(["4, 1"]);
    expect(cell(r, "P value (no correction)")).toEqual(["0.0455"]);
    expect(cell(r, "Conditional odds ratio (12/4)")).toEqual(["3", "0.9092 to 12.762"]);
    expect(cell(r, "P value used")![0]).toMatch(/^Exact/);
    expect(r.sections[0].reportSentence).toMatch(/McNemar's test \(exact\), P = 0\.0768/);
    expect(analyze("mcnemar", table("contingency", [[1, 2, 3], [4, 5, 6]])).error).toMatch(/2×2/);
  });
});

describe("binomial test / CI of a proportion", () => {
  it("contingency columns: exact test and the CI method choice", () => {
    // R: binom.test(18,25) → p 0.04328525, CI 0.5061232 0.8792833; prop.test(18,25,correct=FALSE)$conf.int → 0.5242339 0.8571615
    //    binom.test(9,25)$p.value → 0.2295229; binom.test(18,25,alternative="greater") → 0.02164263; binom.test(9,25,p=.3) → 0.5165603
    const t = table("contingency", [[18, 7], [9, 16]], { rowTitles: ["Cured", "Not cured"] });
    const r = analyze("binomial", t);
    expect(cell(r, "A")!.slice(0, 5)).toEqual(["18", "25", "0.72", "0.5061 to 0.8793", "0.0433"]);
    expect(cell(r, "B")![4]).toBe("0.2295");
    expect(cell(analyze("binomial", t, { ciMethod: "wilson" }), "A")![3]).toBe("0.5242 to 0.8572");
    expect(cell(analyze("binomial", t, { tails: "greater" }), "A")![4]).toBe("0.0216");
    expect(cell(analyze("binomial", t, { p0: 0.3 }), "B")![4]).toBe("0.5166");
    expect(r.sections[0].reportSentence).toMatch(/^In A, 18 of 25 \(72%, 95% CI 50\.61% to 87\.93%, Clopper-Pearson\) were Cured; exact binomial test vs\. 50%, P = 0\.0433\./);
  });
});

describe("Mantel-Haenszel stratified 2×2 tables", () => {
  it("pooled odds ratio, CMH test and Breslow-Day", () => {
    // strata (Exposed: events, none; Unexposed: events, none): (12,8 | 5,15), (20,10 | 10,20), (6,14 | 3,17)
    // R: mantelhaen.test(array(...)) → OR 3.690583 (1.7632915, 7.7244191), X-squared 11.13039, p 0.0008492474; correct=FALSE → 12.332842
    //    Breslow-Day by hand (uniroot for the expected a at the MH odds ratio) → 0.3846461, df 2, p 0.8250403; MH RR → 2.1111111
    const rows = ["Young: died", "Young: survived", "Middle: died", "Middle: survived", "Old: died", "Old: survived"];
    const t = table("contingency", [[12, 8, 20, 10, 6, 14], [5, 15, 10, 20, 3, 17]], { rowTitles: rows, titles: ["Exposed", "Unexposed"] });
    const r = analyze("mantelhaenszel", t);
    expect(cell(r, "Odds ratio: Exposed vs. Unexposed")).toEqual(["3.691", "1.763 to 7.724"]);
    expect(cell(r, "Relative risk: Exposed vs. Unexposed")![0]).toBe("2.111");
    expect(cell(r, "Chi-square (continuity corrected), df")).toEqual(["11.13, 1"]);
    expect(cell(r, "P value")).toEqual(["0.0008"]);
    expect(cell(r, "Chi-square without correction")).toEqual(["12.333"]);
    expect(cell(r, "Breslow-Day")).toEqual(["0.3846", "2", "0.8250"]);
    expect(section(r, "Strata")!.table!.rows.map((x) => x[0])).toEqual(["Young", "Middle", "Old"]);
    expect(r.assumptions![0].ok).toBe(true);
    expect(r.forest!.rows[r.forest!.rows.length - 1]).toMatchObject({ label: "Mantel-Haenszel", summary: true });
    expect(section(r, /^Cochran-Mantel-Haenszel/)!.reportSentence).toMatch(/odds ratio of died for Exposed vs\. Unexposed was 3\.69 \[95% CI 1\.76 to 7\.72\]/);
    expect(analyze("mantelhaenszel", table("contingency", [[1, 2, 3], [4, 5, 6]])).error).toMatch(/two rows per stratum/);
  });
  it("names strata from row titles", () => {
    expect(stratumName("Age < 50: died", "Age < 50: survived", 0)).toBe("Age < 50");
    expect(stratumName("", "", 2)).toBe("Stratum 3");
  });
});

describe("comparing two ROC curves", () => {
  // R: x1/x2 below, st <- c(rep(0,10), rep(1,10)); ra <- roc(st, x1, direction="<"); rb <- roc(st, x2, direction="<")
  const x1 = [1.1, 2.0, 1.5, 2.8, 2.2, 1.3, 1.9, 3.0, 2.4, 1.7, 3.3, 4.0, 2.7, 4.6, 3.9, 2.6, 4.2, 3.4, 4.9, 3.1];
  const x2 = [2.0, 1.6, 2.9, 2.2, 3.1, 1.8, 2.5, 2.7, 3.6, 2.1, 2.9, 3.5, 2.4, 3.0, 3.8, 2.2, 3.3, 4.1, 3.2, 2.6];
  const st = x1.map((_, i) => (i < 10 ? 0 : 1));
  it("paired (multiple-variables table): DeLong test", () => {
    // R: roc.test(ra, rb, method="delong", paired=TRUE) → AUCs 0.96, 0.78, Z 1.7594151, p 0.07850703
    const t = table("multivar", [x1, x2, st], { titles: ["Marker 1", "Marker 2", "Disease"] });
    expect(analysisInfo("roccompare").defaults(t)).toEqual({ eventVar: 2, a: 0, b: 1 });
    const r = analyze("roccompare", t);
    expect(cell(r, "Marker 1")![0]).toBe("0.96");
    expect(cell(r, "Marker 2")![0]).toBe("0.78");
    expect(cell(r, "z")).toEqual(["1.759"]);
    expect(cell(r, "P value")).toEqual(["0.0785"]);
    expect(section(r, "Difference between the areas")!.reportSentence).toMatch(/paired DeLong test/);
  });
  it("unpaired (each marker with its own status column): DeLong test with Welch df", () => {
    // R: ru <- roc(controls=ctrl, cases=pat, direction="<"); roc.test(ra, ru, method="delong", paired=FALSE) → D 0.5720776, df 32.343838, p 0.5712245
    const ctrl = [1.2, 2.3, 1.8, 3.1, 2.7, 1.5, 2.0, 3.5, 2.2, 1.9];
    const pat = [3.2, 4.1, 2.9, 5.0, 3.8, 2.5, 4.4, 3.6, 4.8, 3.0];
    // study 1 in rows 1-20 (marker X, status S1), study 2 in rows 21-40 (marker Y, status S2)
    const blank = (n: number) => new Array<null>(n).fill(null);
    const t = table("multivar", [[...x1, ...blank(20)], [...st, ...blank(20)], [...blank(20), ...ctrl, ...pat], [...blank(20), ...ctrl.map(() => 0), ...pat.map(() => 1)]], { titles: ["X", "S1", "Y", "S2"] });
    const r = analyze("roccompare", t, { rocUnpaired: true, a: 0, eventVar: 1, b: 2, eventVar2: 3 });
    expect(cell(r, "D")).toEqual(["0.5721"]);
    expect(cell(r, "df (Welch-Satterthwaite)")).toEqual(["32.344"]);
    expect(cell(r, "P value")).toEqual(["0.5712"]);
  });
});

describe("helpers", () => {
  it("number-at-risk times and parsing", () => {
    expect(niceTimes(65)).toEqual([0, 20, 40, 60]);
    expect(niceTimes(50)).toEqual([0, 10, 20, 30, 40, 50]);
    expect(parseNumberList("0, 10;20  x")).toEqual([0, 10, 20]);
  });
});
