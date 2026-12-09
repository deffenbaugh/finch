import type { AnalysisSpec, Project } from "../types";
import { newGraph, newInfo, newLayout, newTable } from "./factory";
import { uid } from "./ids";
import { emptyProject } from "../store/project";

/** Deterministic PRNG (mulberry32) + Box–Muller normal deviates. */
function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (mu = 0, sigma = 1) => {
    const u = Math.max(uniform(), 1e-12);
    const v = uniform();
    return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { uniform, normal };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export type SampleId =
  | "doseResponse"
  | "twoWay"
  | "paired"
  | "survival"
  | "groups"
  | "cytokines"
  | "subsets"
  | "nested"
  | "timecourse"
  | "biomarker"
  | "cohort"
  | "growth"
  | "standardCurve"
  | "enzyme"
  | "gtt"
  | "repeated"
  | "skewed"
  | "counts"
  | "methods"
  | "halfLife"
  | "figure";

export const SAMPLES: Array<{ id: SampleId; title: string; description: string }> = [
  { id: "doseResponse", title: "Dose-response: IC50 curve", description: "log[inhibitor] vs. % response, triplicates, fit with a 4-parameter logistic model." },
  { id: "twoWay", title: "Two-way ANOVA: grouped bars", description: "Drug × Genotype: grouped bar + dot plot with Šídák multiple comparisons." },
  { id: "paired", title: "Paired: Before / After treatment", description: "Matched subjects, paired t test, before-after line plot." },
  { id: "survival", title: "Kaplan-Meier survival", description: "Two treatment arms with censored subjects, log-rank test." },
  { id: "groups", title: "Three groups: outliers, ANOVA", description: "Column data with one aberrant value: normality tests, ROUT outliers, one-way ANOVA, QQ plot." },
  { id: "cytokines", title: "Cytokine panel: many t tests", description: "20 analytes × 2 conditions: a t test per analyte with FDR and a volcano plot." },
  { id: "nested", title: "Nested: cells within mice", description: "Technical replicates (cells) nested in biological replicates (mice): nested comparison and a SuperPlot." },
  { id: "timecourse", title: "Tumor growth: mixed model", description: "Mice followed over time with missing measurements: two-way repeated measures via a mixed model." },
  { id: "biomarker", title: "Biomarker: ROC curve", description: "Marker levels in controls vs. patients: ROC curve, AUC and cutoffs." },
  { id: "cohort", title: "Patient cohort: regression", description: "Multiple variables table (one row per patient): multiple linear and logistic regression, Cox regression with covariates and a correlation matrix." },
  { id: "growth", title: "Growth curves: mixed model", description: "Mice weighed weekly on two diets, one row per weighing: a mixed model with a random intercept and slope per mouse, and a logistic mixed model." },
  { id: "subsets", title: "Immune subsets: stacked bars", description: "Percent of CD45⁺ cells per sample as 100% stacked bars and a heat map." },
  { id: "standardCurve", title: "Standard curve: read unknowns", description: "Protein assay standards fit with a straight line; unknown samples are read off the curve." },
  { id: "enzyme", title: "Enzyme kinetics: Michaelis–Menten", description: "Reaction rate vs. substrate with and without an inhibitor; Vmax and Km, and whether Km differs." },
  { id: "gtt", title: "Glucose tolerance: area under the curve", description: "Blood glucose after a glucose bolus in two diets: mean curves and the area under each curve." },
  { id: "repeated", title: "Repeated measures: same subjects, 3 visits", description: "Each row is one subject measured at every visit: repeated-measures ANOVA with sphericity correction, and the Friedman test." },
  { id: "skewed", title: "Skewed data: nonparametric tests", description: "Right-skewed counts in three groups: Kruskal–Wallis with Dunn's comparisons, and a log-scale plot." },
  { id: "counts", title: "Counts: chi-square and Fisher's test", description: "Responders and non-responders by treatment in a 2×2 table: Fisher's exact test, relative risk and odds ratio." },
  { id: "methods", title: "Method comparison: Bland–Altman", description: "The same samples measured by two assays: bias and 95% limits of agreement." },
  { id: "halfLife", title: "Drug clearance: half-life", description: "Plasma concentration after a single dose, fit with a single exponential decay to get the half-life." },
  { id: "figure", title: "Figure: six panels on one page", description: "Graphs from six experiments placed on one layout page, labeled A to F, ready to export as a single figure." },
];

function analysis(tableId: string, type: AnalysisSpec["type"], name: string, options: AnalysisSpec["options"]): AnalysisSpec {
  return { id: uid("an"), name, tableId, type, options };
}

export function buildSample(id: SampleId): Project {
  const p = emptyProject();
  const info = newInfo("Project info");
  p.infos = [info];
  switch (id) {
    case "doseResponse": {
      p.name = "Dose-response IC50";
      const R = rng(11);
      const xs = [-10, -9.5, -9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5, -4.5];
      const t = newTable("xy", { name: "Inhibition assay", replicates: 3, datasets: 2, rows: xs.length });
      t.xTitle = "log[Inhibitor], M";
      t.x = [...xs];
      t.datasets[0].title = "Compound 1";
      t.datasets[1].title = "Compound 2";
      const curve = (x: number, ic50: number, hill: number) => 4 + (100 - 4) / (1 + Math.pow(10, (x - ic50) * hill));
      t.datasets[0].values = [0, 1, 2].map(() => xs.map((x) => r2(curve(x, -7.4, 1.0) + R.normal(0, 3.5))));
      t.datasets[1].values = [0, 1, 2].map(() => xs.map((x) => r2(curve(x, -6.2, 1.3) + R.normal(0, 3.5))));
      p.tables.push(t);
      const fit = analysis(t.id, "nonlin", "Nonlin fit of Inhibition assay", { datasets: [0, 1], model: "log_inhibitor_4pl", interpolate: true, unknowns: "50, 25, 75", compareParam: "LogIC50" });
      p.analyses.push(fit);
      const g = newGraph(t, "xy", "IC50 curves");
      g.format.yAxis.title = "% Response";
      g.format.xAxis.title = "log[Inhibitor], M";
      g.format.errorBar = "sem";
      g.format.width = 300;
      p.graphs.push(g);
      const res = newGraph(t, "residuals", "Residuals");
      res.format.width = 300;
      p.graphs.push(res);
      info.title = "Inhibitor potency screen";
      info.protocol = "Cells treated for 24 h with serial half-log dilutions; viability normalized to vehicle (100%) and full kill (0%).";
      break;
    }
    case "twoWay": {
      p.name = "Drug × Genotype";
      const R = rng(23);
      const t = newTable("grouped", { name: "Drug × Genotype", replicates: 6, datasets: 2, rows: 3 });
      t.rowTitles = ["Vehicle", "Drug A", "Drug B"];
      t.datasets[0].title = "Wild type";
      t.datasets[1].title = "Knockout";
      const mu = [
        [20, 22],
        [34, 24],
        [45, 27],
      ];
      t.datasets.forEach((d, c) => (d.values = Array.from({ length: 6 }, () => mu.map((row) => r2(row[c] + R.normal(0, 4.5))))));
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "twoway", "Two-way ANOVA of Drug × Genotype", { postHoc: "sidak", compare: "withinRows" }));
      const g = newGraph(t, "bar", "Drug × Genotype");
      g.format.yAxis.title = "Expression (AU)";
      g.format.palette = "colorblind";
      g.format.errorBar = "sem";
      g.format.width = 320;
      p.graphs.push(g);
      info.title = "Genotype-dependent drug response";
      info.protocol = "n = 6 mice per group. Two-way ANOVA with Šídák's multiple comparisons (genotype within each treatment).";
      break;
    }
    case "paired": {
      p.name = "Before / After";
      const R = rng(5);
      const t = newTable("column", { name: "Blood pressure", datasets: 2, rows: 10 });
      t.datasets[0].title = "Before";
      t.datasets[1].title = "After";
      const before = Array.from({ length: 10 }, () => r2(R.normal(148, 10)));
      t.datasets[0].values = [before];
      t.datasets[1].values = [before.map((b) => r2(b - 11 + R.normal(0, 6)))];
      t.rowTitles = Array.from({ length: 10 }, (_, i) => `Subject ${i + 1}`);
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "ttest", "Paired t test of Blood pressure", { a: 0, b: 1, paired: true, welch: false, tails: "two" }));
      const g = newGraph(t, "beforeAfter", "Before-after");
      g.format.yAxis.title = "Systolic BP (mmHg)";
      g.format.width = 160;
      g.format.showLegend = false;
      p.graphs.push(g);
      info.title = "Antihypertensive pilot";
      info.protocol = "Systolic pressure measured before and 4 weeks after treatment in the same 10 subjects.";
      break;
    }
    case "survival": {
      p.name = "Kaplan-Meier survival";
      const R = rng(99);
      const t = newTable("survival", { name: "Survival study", datasets: 2, rows: 30 });
      t.xTitle = "Days elapsed";
      t.datasets[0].title = "Control";
      t.datasets[1].title = "Treated";
      t.x = [];
      t.datasets[0].values = [[]];
      t.datasets[1].values = [[]];
      const add = (group: number, scale: number) => {
        for (let i = 0; i < 15; i++) {
          const ev = -Math.log(Math.max(R.uniform(), 1e-9)) * scale;
          const cens = R.uniform() < 0.3 ? 15 + R.uniform() * 100 : Infinity;
          const time = Math.max(1, Math.round(Math.min(ev, cens, 120)));
          const event = ev <= cens && ev <= 120 ? 1 : 0;
          t.x.push(time);
          t.datasets[group].values[0].push(event);
          t.datasets[1 - group].values[0].push(null);
        }
      };
      add(0, 28);
      add(1, 110);
      t.nRows = t.x.length;
      t.rowTitles = new Array(t.nRows).fill("");
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "survival", "Survival of Survival study", {}));
      p.analyses.push(analysis(t.id, "cox", "Cox regression of Survival study", { control: 0 }));
      const g = newGraph(t, "km", "Survival curves");
      g.format.xAxis.title = "Days elapsed";
      g.format.yAxis.title = "Percent survival";
      g.format.xAxis.auto = false;
      g.format.xAxis.min = 0;
      g.format.xAxis.max = 120;
      g.format.xAxis.major = 20;
      p.graphs.push(g);
      info.title = "Survival following treatment";
      info.protocol = "Event = death (1); subjects lost to follow-up or alive at study end are censored (0).";
      break;
    }
    case "groups": {
      p.name = "Three groups";
      const R = rng(31);
      const t = newTable("column", { name: "Tumor volume", datasets: 3, rows: 12 });
      ["Vehicle", "Low dose", "High dose"].forEach((n, i) => (t.datasets[i].title = n));
      const mus = [520, 430, 310];
      t.datasets.forEach((d, i) => (d.values = [Array.from({ length: 12 }, () => Math.round(R.normal(mus[i], 60)))]));
      t.datasets[1].values[0][7] = 1180; // an aberrant measurement
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "normality", "Normality of Tumor volume", { datasets: [0, 1, 2], lognormal: false }));
      p.analyses.push(analysis(t.id, "outliers", "ROUT outliers of Tumor volume", { datasets: [0, 1, 2], outlierMethod: "rout", outlierQ: 1 }));
      p.analyses.push(analysis(t.id, "oneway", "One-way ANOVA of Tumor volume", { datasets: [0, 1, 2], postHoc: "dunnett", control: 0 }));
      const g = newGraph(t, "scatter", "Tumor volume");
      g.format.yAxis.title = "Tumor volume (mm³)";
      p.graphs.push(g);
      const q = newGraph(t, "qq", "QQ plot");
      p.graphs.push(q);
      info.title = "Dose finding";
      info.protocol = "Tumor volume at day 21, n = 12 mice per group. One reading in the low-dose group is suspect (caliper error).";
      break;
    }
    case "cytokines": {
      p.name = "Cytokine panel";
      const R = rng(77);
      const names = ["IL-1β", "IL-2", "IL-4", "IL-5", "IL-6", "IL-8", "IL-10", "IL-12p70", "IL-13", "IL-17A", "IFN-γ", "TNF-α", "GM-CSF", "CCL2", "CCL3", "CCL4", "CXCL10", "VEGF", "TGF-β1", "IL-1RA"];
      const t = newTable("grouped", { name: "Cytokines (log2 pg/mL)", replicates: 4, datasets: 2, rows: names.length });
      t.rowTitles = [...names];
      t.datasets[0].title = "Control";
      t.datasets[1].title = "Stimulated";
      const base = names.map(() => 4 + R.uniform() * 6);
      const effect = names.map((_, i) => ([1, 4, 5, 10, 11, 16].includes(i) ? 1.5 + R.uniform() * 2 : i === 6 ? -1.6 : 0));
      t.datasets[0].values = Array.from({ length: 4 }, () => base.map((b) => r2(b + R.normal(0, 0.45))));
      t.datasets[1].values = Array.from({ length: 4 }, () => base.map((b, i) => r2(b + effect[i] + R.normal(0, 0.45))));
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "multiplet", "Row-by-row t tests of Cytokines", { a: 0, b: 1, mtTest: "ttest", fdr: "bky", fdrQ: 1 }));
      const g = newGraph(t, "volcano", "Volcano plot");
      g.format.volcanoDiff = 1;
      g.format.palette = "set1";
      p.graphs.push(g);
      info.title = "Whole-blood stimulation";
      info.protocol = "Multiplex bead assay, 4 donors per condition; values are log2(pg/mL).";
      break;
    }
    case "nested": {
      p.name = "Cells within mice";
      const R = rng(8);
      const t = newTable("nested", { name: "Mitochondrial area", replicates: 4, datasets: 2, rows: 8 });
      t.datasets[0].title = "Vehicle";
      t.datasets[1].title = "Drug";
      t.datasets.forEach((d, g) => {
        d.values = Array.from({ length: 4 }, (_, m) => {
          const mouse = (g ? 13.5 : 11) + R.normal(0, 1.6);
          const nCells = 5 + ((m * 3 + g) % 4);
          return Array.from({ length: 8 }, (_, r) => (r < nCells ? r2(mouse + R.normal(0, 1.2)) : null));
        });
      });
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "nested", "Nested comparison of Mitochondrial area", { datasets: [0, 1], postHoc: "tukey" }));
      const g = newGraph(t, "superplot", "SuperPlot");
      g.format.yAxis.title = "Mitochondrial area (µm²)";
      g.format.errorBar = "sem";
      p.graphs.push(g);
      const g2 = newGraph(t, "nestedScatter", "Nested scatter");
      g2.format.yAxis.title = "Mitochondrial area (µm²)";
      p.graphs.push(g2);
      info.title = "Pseudoreplication-safe comparison";
      info.protocol = "Each subcolumn is one mouse (n = 4 per group); rows are individual cells imaged from that mouse.";
      break;
    }
    case "timecourse": {
      p.name = "Tumor growth";
      const R = rng(12);
      const days = ["Day 0", "Day 4", "Day 8", "Day 12", "Day 16"];
      const t = newTable("grouped", { name: "Tumor volume over time", replicates: 6, datasets: 2, rows: days.length });
      t.rowTitles = [...days];
      t.datasets[0].title = "Vehicle";
      t.datasets[1].title = "Treated";
      t.datasets.forEach((d, g) => {
        d.values = Array.from({ length: 6 }, () => {
          const u = R.normal(0, 18);
          return days.map((_, r) => r2(Math.max(0, 60 + u + r * (g ? 28 : 55) + R.normal(0, 14))));
        });
      });
      // a few missed measurements
      t.datasets[0].values[2][3] = null;
      t.datasets[1].values[4][4] = null;
      t.datasets[1].values[0][2] = null;
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "twoway", "Mixed-effects analysis of Tumor volume", { repeated: true, postHoc: "sidak", compare: "withinRows" }));
      const g = newGraph(t, "scatter", "Tumor growth");
      g.format.yAxis.title = "Tumor volume (mm³)";
      g.format.errorBar = "sem";
      g.format.palette = "colorblind";
      p.graphs.push(g);
      info.title = "Tumor growth inhibition";
      info.protocol = "Six mice per group measured every 4 days (each subcolumn is one mouse). Three measurements were missed; the mixed-effects model uses all remaining data.";
      break;
    }
    case "biomarker": {
      p.name = "Biomarker ROC";
      const R = rng(19);
      const t = newTable("column", { name: "Serum marker", datasets: 2, rows: 30 });
      t.datasets[0].title = "Controls";
      t.datasets[1].title = "Patients";
      t.datasets[0].values = [Array.from({ length: 30 }, () => r2(Math.exp(R.normal(2.0, 0.35))))];
      t.datasets[1].values = [Array.from({ length: 30 }, (_, i) => (i < 26 ? r2(Math.exp(R.normal(2.55, 0.4))) : null))];
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "roc", "ROC of Serum marker", { a: 0, b: 1 }));
      const g = newGraph(t, "roc", "ROC curve");
      p.graphs.push(g);
      const g2 = newGraph(t, "scatter", "Marker levels");
      g2.format.yAxis.title = "Marker (ng/mL)";
      p.graphs.push(g2);
      info.title = "Diagnostic accuracy";
      info.protocol = "Serum marker in 30 healthy controls and 26 patients.";
      break;
    }
    case "cohort": {
      p.name = "Patient cohort";
      const R = rng(31);
      const n = 80;
      const names = ["Age", "BMI", "Sex (0=F, 1=M)", "Dose (mg)", "Biomarker", "Response", "Months", "Died"];
      const t = newTable("multivar", { name: "Cohort", datasets: names.length, rows: n });
      names.forEach((nm, i) => (t.datasets[i].title = nm));
      const col: number[][] = names.map(() => []);
      for (let i = 0; i < n; i++) {
        const age = Math.round(R.normal(62, 10));
        const bmi = Math.round(R.normal(27, 4) * 10) / 10;
        const sex = R.uniform() < 0.5 ? 1 : 0;
        const dose = [10, 20, 40][i % 3];
        const bio = r2(12 + 0.15 * age + 0.4 * bmi - 2.2 * sex - 0.08 * dose + R.normal(0, 3));
        const resp = R.uniform() < 1 / (1 + Math.exp(-(-1.2 + 0.06 * dose - 0.02 * (age - 62) + 0.4 * sex))) ? 1 : 0;
        const hazard = Math.exp(-3.6 + 0.04 * (age - 62) + 0.35 * sex - 0.02 * dose);
        const tt = -Math.log(Math.max(1e-9, R.uniform())) / hazard;
        const cens = 12 + R.uniform() * 48;
        const months = Math.round(Math.min(tt, cens) * 10) / 10;
        [age, bmi, sex, dose, bio, resp, Math.max(0.5, months), tt <= cens ? 1 : 0].forEach((v, k) => col[k].push(v));
      }
      t.datasets.forEach((d, k) => (d.values = [col[k]]));
      t.rowTitles = Array.from({ length: n }, (_, i) => `Pt ${i + 1}`);
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "multreg", "Biomarker regression", { yVar: 4, xVars: [0, 1, 2, 3] }));
      p.analyses.push(analysis(t.id, "logistic", "Response logistic", { yVar: 5, xVars: [0, 2, 3] }));
      p.analyses.push(analysis(t.id, "cox", "Cox: survival", { yVar: 6, eventVar: 7, xVars: [0, 2, 3] }));
      p.analyses.push(analysis(t.id, "corrmatrix", "Correlation matrix", { datasets: [0, 1, 3, 4], method: "pearson" }));
      p.graphs.push(newGraph(t, "corrmatrix", "Correlation matrix"));
      const g = newGraph(t, "box", "Variables");
      p.graphs.push(g);
      info.title = "Retrospective cohort";
      info.protocol = "80 patients. Each row is one patient; each column a variable. Sex and Response are coded 0/1; Died = 1 if the patient died during follow-up (0 = censored at Months).";
      break;
    }
    case "growth": {
      p.name = "Growth curves";
      const R = rng(53);
      const names = ["Mouse", "Diet (0=Chow, 1=High fat)", "Week", "Weight (g)", "Lesion (0=No, 1=Yes)"];
      const col: number[][] = names.map(() => []);
      const rows: string[] = [];
      for (let m = 0; m < 16; m++) {
        const diet = m < 8 ? 0 : 1;
        const b0 = R.normal(0, 1.2);
        const b1 = R.normal(0, 0.25);
        const weeks = m % 5 === 4 ? 5 : 7; // a few mice were measured for fewer weeks
        for (let w = 0; w < weeks; w++) {
          const wt = r2(20 + b0 + (1.0 + 0.6 * diet + b1) * w + R.normal(0, 0.6));
          const lesion = R.uniform() < 1 / (1 + Math.exp(-(-3 + 0.35 * w + 1.1 * diet + b0 * 0.5))) ? 1 : 0;
          [m + 1, diet, w, wt, lesion].forEach((v, k) => col[k].push(v));
          rows.push(`M${m + 1} wk ${w}`);
        }
      }
      const t = newTable("multivar", { name: "Weights", datasets: names.length, rows: rows.length });
      names.forEach((nm, i) => (t.datasets[i].title = nm));
      t.datasets.forEach((d, k) => (d.values = [col[k]]));
      t.rowTitles = rows;
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "mixed", "Weight gain: mixed model", { yVar: 3, subjectVar: 0, xVars: [1, 2], factorVars: [1], slopeVar: 2, mixedFamily: "gaussian", mixedInteractions: true }));
      p.analyses.push(analysis(t.id, "mixed", "Lesions: logistic mixed model", { yVar: 4, subjectVar: 0, xVars: [1, 2], factorVars: [1], slopeVar: null, mixedFamily: "binomial" }));
      const g = newGraph(t, "box", "Variables");
      p.graphs.push(g);
      info.title = "Diet and weight gain";
      info.protocol =
        "16 mice (8 on chow, 8 on a high-fat diet) weighed every week; a few were measured for only 5 weeks. One row per weighing (long format). The mixed model gives each mouse its own starting weight (random intercept) and its own growth rate (random slope), so mice measured fewer times still count.";
      break;
    }
    case "subsets": {
      p.name = "Immune subsets";
      const R = rng(4);
      const subsets = ["CD4⁺ T", "CD8⁺ T", "B cells", "NK cells", "Monocytes"];
      const t = newTable("grouped", { name: "Percent of CD45⁺", replicates: 1, datasets: subsets.length, rows: 4 });
      t.rowTitles = ["Healthy", "Patient 1", "Patient 2", "Patient 3"];
      subsets.forEach((n, i) => (t.datasets[i].title = n));
      const mix = [
        [40, 22, 12, 10, 16],
        [28, 35, 8, 14, 15],
        [22, 30, 18, 6, 24],
        [35, 18, 6, 21, 20],
      ];
      t.datasets.forEach((d, c) => (d.values = [mix.map((row) => r2(row[c] + R.normal(0, 1)))]));
      p.tables.push(t);
      const g = newGraph(t, "stacked100", "Subset composition");
      g.format.palette = "nature";
      p.graphs.push(g);
      const h = newGraph(t, "heatmap", "Subset heat map");
      h.format.heatShowValues = true;
      p.graphs.push(h);
      info.title = "Peripheral blood immunophenotyping";
      info.protocol = "Flow cytometry; each value is the percentage of live CD45⁺ events.";
      break;
    }
    case "standardCurve": {
      p.name = "Standard curve";
      const R = rng(41);
      const conc = [0, 125, 250, 500, 750, 1000, 1500, 2000];
      const t = newTable("xy", { name: "Protein standards", replicates: 2, datasets: 1, rows: conc.length });
      t.xTitle = "Protein (µg/mL)";
      t.x = [...conc];
      t.datasets[0].title = "Absorbance";
      t.datasets[0].values = [0, 1].map(() => conc.map((c) => Math.round((0.095 + 0.00062 * c + R.normal(0, 0.018)) * 1000) / 1000));
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "nonlin", "Standard curve and unknowns", { datasets: [0], model: "straight_line", interpolate: true, unknowns: "0.41, 0.58, 0.77, 0.93, 1.12" }));
      p.analyses.push(analysis(t.id, "linreg", "Linear regression of Protein standards", { datasets: [0] }));
      const g = newGraph(t, "xy", "Standard curve");
      g.format.xAxis.title = "Protein (µg/mL)";
      g.format.yAxis.title = "Absorbance (562 nm)";
      g.format.errorBar = "none";
      p.graphs.push(g);
      info.title = "Protein assay";
      info.protocol = "Standards in duplicate. The five unknowns (absorbance 0.41 to 1.12) are typed into the fit's interpolation box; the results list their concentrations with 95% confidence intervals.";
      break;
    }
    case "enzyme": {
      p.name = "Enzyme kinetics";
      const R = rng(52);
      const s0 = [0.5, 1, 2, 4, 8, 16, 32, 64];
      const t = newTable("xy", { name: "Initial rates", replicates: 3, datasets: 2, rows: s0.length });
      t.xTitle = "[Substrate] (µM)";
      t.x = [...s0];
      t.datasets[0].title = "No inhibitor";
      t.datasets[1].title = "+ Inhibitor (5 µM)";
      const mm = (x: number, vmax: number, km: number) => (vmax * x) / (km + x);
      t.datasets[0].values = [0, 1, 2].map(() => s0.map((x) => r2(mm(x, 120, 4) * (1 + R.normal(0, 0.05)))));
      t.datasets[1].values = [0, 1, 2].map(() => s0.map((x) => r2(mm(x, 118, 11) * (1 + R.normal(0, 0.05)))));
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "nonlin", "Michaelis–Menten fit of Initial rates", { datasets: [0, 1], model: "michaelis_menten", compareParam: "Km" }));
      const g = newGraph(t, "xy", "Michaelis–Menten");
      g.format.xAxis.title = "[Substrate] (µM)";
      g.format.yAxis.title = "Rate (nmol/min/mg)";
      g.format.errorBar = "sd";
      g.format.width = 300;
      p.graphs.push(g);
      info.title = "Mode of inhibition";
      info.protocol = "Initial rates in triplicate. A competitive inhibitor raises Km and leaves Vmax unchanged; the fit compares Km between the two conditions.";
      break;
    }
    case "gtt": {
      p.name = "Glucose tolerance test";
      const R = rng(63);
      const mins = [0, 15, 30, 60, 90, 120];
      const t = newTable("xy", { name: "Blood glucose", replicates: 6, datasets: 2, rows: mins.length });
      t.xTitle = "Time (min)";
      t.x = [...mins];
      t.datasets[0].title = "Chow";
      t.datasets[1].title = "High-fat diet";
      const curve = (m: number, base: number, peak: number, clear: number) => base + peak * (m / 20) * Math.exp(1 - m / 20) * Math.exp(-(m / clear));
      t.datasets.forEach((d, g) => {
        d.values = Array.from({ length: 6 }, () => {
          const u = R.normal(0, 10);
          return mins.map((m) => Math.round(curve(m, g ? 150 : 120, g ? 300 : 210, g ? 160 : 90) + u + R.normal(0, 18)));
        });
      });
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "auc", "Area under the curve of Blood glucose", { datasets: [0, 1], baseline: 0 }));
      p.analyses.push(analysis(t.id, "twoway", "Time × diet (repeated measures) of Blood glucose", { repeated: true, postHoc: "sidak", compare: "withinRows", factorNames: ["Time", "Diet"] }));
      const g = newGraph(t, "xy", "Glucose tolerance");
      g.format.xAxis.title = "Time after glucose (min)";
      g.format.yAxis.title = "Blood glucose (mg/dL)";
      g.format.errorBar = "sem";
      g.format.connectLine = true;
      g.format.width = 300;
      p.graphs.push(g);
      info.title = "Glucose tolerance after 12 weeks of diet";
      info.protocol = "Six mice per diet, glucose 2 g/kg i.p. after a 6 h fast; each subcolumn is one mouse. The area under the curve summarizes each diet’s glucose exposure over the two hours; the two-way repeated-measures analysis compares the diets at each time point, following each mouse across time.";
      break;
    }
    case "repeated": {
      p.name = "Repeated measures";
      const R = rng(74);
      const t = newTable("column", { name: "Grip strength", datasets: 3, rows: 12 });
      ["Baseline", "Week 4", "Week 12"].forEach((n, i) => (t.datasets[i].title = n));
      const subj = Array.from({ length: 12 }, () => R.normal(30, 6));
      const gain = [0, 2.2, 4.1];
      t.datasets.forEach((d, i) => (d.values = [subj.map((u) => r2(u + gain[i] + R.normal(0, 1.6)))]));
      t.rowTitles = Array.from({ length: 12 }, (_, i) => `Subject ${i + 1}`);
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "rmanova", "Repeated-measures ANOVA of Grip strength", { datasets: [0, 1, 2], postHoc: "dunnett", control: 0 }));
      p.analyses.push(analysis(t.id, "friedman", "Friedman test of Grip strength", { datasets: [0, 1, 2] }));
      const g = newGraph(t, "beforeAfter", "Each subject");
      g.format.yAxis.title = "Grip strength (kg)";
      g.format.showLegend = false;
      p.graphs.push(g);
      info.title = "Rehabilitation program";
      info.protocol = "12 subjects, each measured at baseline, week 4 and week 12 (one row per subject). Because the same people are measured three times, the analysis removes between-subject differences.";
      break;
    }
    case "skewed": {
      p.name = "Skewed data";
      const R = rng(85);
      const t = newTable("column", { name: "Colony counts", datasets: 3, rows: 15 });
      ["Untreated", "Antibiotic A", "Antibiotic B"].forEach((n, i) => (t.datasets[i].title = n));
      const mus = [5.6, 4.9, 4.1];
      t.datasets.forEach((d, i) => (d.values = [Array.from({ length: 15 }, () => Math.round(Math.exp(R.normal(mus[i], 0.85))))]));
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "normality", "Normality of Colony counts", { datasets: [0, 1, 2], lognormal: true }));
      p.analyses.push(analysis(t.id, "kruskal", "Kruskal–Wallis test of Colony counts", { datasets: [0, 1, 2] }));
      const g = newGraph(t, "scatter", "Colony counts");
      g.format.yAxis.title = "CFU per mL";
      g.format.yAxis.scale = "log10";
      g.format.centerLine = "median";
      g.format.errorBar = "iqr";
      p.graphs.push(g);
      info.title = "Bacterial load";
      info.protocol = "15 cultures per condition. Counts are strongly right-skewed, so the groups are compared by ranks, and the graph shows medians with interquartile ranges on a log axis.";
      break;
    }
    case "counts": {
      p.name = "Responders";
      const t = newTable("contingency", { name: "Response by treatment", datasets: 2, rows: 2 });
      // groups in columns, outcomes in rows (the layout the 2×2 measures expect)
      t.rowTitles = ["Responded", "Did not respond"];
      t.datasets[0].title = "New drug";
      t.datasets[1].title = "Standard care";
      t.datasets[0].values = [[29, 21]];
      t.datasets[1].values = [[17, 33]];
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "contingency", "Fisher's exact test of Response", { test: "fisher" }));
      const g = newGraph(t, "contingencyBar", "Response");
      g.format.yAxis.title = "Patients";
      p.graphs.push(g);
      info.title = "Randomized pilot";
      info.protocol = "100 patients, 50 per arm. Columns are the groups being compared and rows the outcomes, so the relative risk is the risk of responding on the new drug relative to standard care.";
      break;
    }
    case "methods": {
      p.name = "Method comparison";
      const R = rng(96);
      const t = newTable("column", { name: "Hemoglobin A1c", datasets: 2, rows: 40 });
      t.datasets[0].title = "Lab analyzer";
      t.datasets[1].title = "Point-of-care";
      const truth = Array.from({ length: 40 }, () => 5 + Math.abs(R.normal(1.6, 1.4)));
      t.datasets[0].values = [truth.map((v) => Math.round((v + R.normal(0, 0.15)) * 10) / 10)];
      t.datasets[1].values = [truth.map((v) => Math.round((v * 1.02 + 0.12 + R.normal(0, 0.25)) * 10) / 10)];
      t.rowTitles = Array.from({ length: 40 }, (_, i) => `Sample ${i + 1}`);
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "blandaltman", "Bland–Altman of Hemoglobin A1c", { a: 0, b: 1, baMode: "difference" }));
      const g = newGraph(t, "blandAltman", "Bland–Altman");
      g.format.xAxis.title = "Mean of the two methods (%)";
      g.format.yAxis.title = "Lab − Point-of-care (%)";
      p.graphs.push(g);
      info.title = "Point-of-care HbA1c";
      info.protocol = "40 patient samples measured on both devices. Agreement is judged by the bias and the 95% limits of agreement, not by correlation.";
      break;
    }
    case "halfLife": {
      p.name = "Drug clearance";
      const R = rng(107);
      const hours = [0.5, 1, 2, 4, 6, 8, 12, 24];
      const t = newTable("xy", { name: "Plasma concentration", replicates: 4, datasets: 1, rows: hours.length });
      t.xTitle = "Time (h)";
      t.x = [...hours];
      t.datasets[0].title = "Concentration";
      t.datasets[0].values = Array.from({ length: 4 }, () => hours.map((h) => r2(Math.max(0.05, 850 * Math.exp(-0.17 * h) + 12) * (1 + R.normal(0, 0.07)))));
      p.tables.push(t);
      p.analyses.push(analysis(t.id, "nonlin", "Single exponential decay of Plasma concentration", { datasets: [0], model: "one_phase_decay" }));
      const g = newGraph(t, "xy", "Clearance");
      g.format.xAxis.title = "Time after dose (h)";
      g.format.yAxis.title = "Plasma concentration (ng/mL)";
      g.format.errorBar = "sd";
      p.graphs.push(g);
      info.title = "Single-dose pharmacokinetics";
      info.protocol = "Four animals sampled at each time. The half-life is reported with the fitted parameters.";
      break;
    }
    case "figure": {
      // Six graphs from other tutorials, with their tables and analyses, on one page.
      p.name = "Figure 1";
      const parts: Array<[SampleId, number]> = [["doseResponse", 0], ["twoWay", 0], ["groups", 0], ["survival", 0], ["gtt", 0], ["nested", 0]];
      const graphIds: string[] = [];
      for (const [sid, gi] of parts) {
        const q = buildSample(sid);
        p.tables.push(...q.tables);
        p.analyses.push(...q.analyses);
        p.graphs.push(q.graphs[gi]);
        graphIds.push(q.graphs[gi].id);
      }
      const l = newLayout("Figure 1");
      const w = 246, h = 196;
      graphIds.forEach((gid, i) => l.panels.push({ id: uid("pn"), graphId: gid, x: 48 + (i % 2) * (w + 24), y: 48 + Math.floor(i / 2) * (h + 30), w, h }));
      p.layouts.push(l);
      info.title = "Figure 1";
      info.protocol = "Each panel comes from its own data table; editing a table updates its panel. Drag panels to rearrange them, or use Auto-arrange in grid.";
      break;
    }
  }
  // the tutorials' category graphs name their groups along the X axis and need no "X axis" placeholder
  for (const g of p.graphs) if (g.format.xAxis.title === "X axis") g.format.xAxis.title = "";
  return p;
}
