/**
 * "Show R code": every generated script must run in R without errors, and the numbers it prints
 * must match the ones Finch shows. Runs the analyses of every tutorial data set plus each
 * analysis that fits each table with its default options. Skipped when Rscript is not installed.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANALYSES, runAnalysis, type ResultSheet } from "../../lib/analyses";
import { buildSample, SAMPLES } from "../../lib/samples";
import { equationToR, rCode, rStr, rVec, type RCheck } from "../../lib/rcode";
import { newTable } from "../../lib/factory";
import type { AnalysisOptions, AnalysisSpec, AnalysisType, DataTable } from "../../types";

/** Option variants run on the first sample table that suits each analysis. */
const VARIANTS: Array<[AnalysisType, AnalysisOptions, string?]> = [
  ...(["dunnett", "gameshowell", "dunnettt3", "scheffe", "holm", "sidak", "bonferroni", "fisher"] as const).map(
    (postHoc) => ["oneway", { postHoc, control: 0, trend: true }, "groups"] as [AnalysisType, AnalysisOptions, string],
  ),
  ["rmanova", { postHoc: "bonferroni", sphericity: "gg" }, "repeated"],
  ["rmanova", { postHoc: "dunnett", control: 0 }, "repeated"],
  [
    "kruskal",
    {
      dunnCompare: "control",
      control: 0,
      dunnCorrection: "holmSidak",
      trend: true,
      medianTest: true,
    },
    "groups",
  ],
  ["kruskal", { dunnCorrection: "sidak" }, "skewed"],
  ["friedman", { dunnCorrection: "holm" }, "repeated"],
  ["ttest", { a: 0, b: 1, welch: true, tails: "greater", nullDiff: 2 }, "paired"],
  ["ttest", { a: 0, b: 1, tails: "less", confidenceLevel: 0.9 }, "groups"],
  ["mannwhitney", { a: 0, b: 2, tails: "less" }, "skewed"],
  ["correlation", { method: "spearman", a: 0, b: 1 }, "paired"],
  ["correlation", { method: "kendall", a: 0, b: 1 }, "paired"],
  ["corrmatrix", { method: "spearman" }, "cohort"],
  ["contingency", { test: "chi2" }, "counts"],
  ["contingency", { test: "chi2yates" }, "counts"],
  ["survival", { survWeight: "gehan-breslow", rmstTau: 50 }, "survival"],
  ["outliers", { outlierMethod: "grubbs", outlierQ: 5 }, "skewed"],
  ["normality", { lognormal: true }, "skewed"],
  ["multiplet", { a: 0, b: 1, mtTest: "welch", fdr: "bh", fdrQ: 5 }, "twoWay"],
  ["multiplet", { a: 0, b: 1, mtTest: "mannwhitney", fdr: "holm", fdrQ: 5 }, "twoWay"],
  ["linreg", { lineThrough: "origin" } as AnalysisOptions, "standardCurve"],
  ["linreg", { unknowns: "0.5, 0.8", predictX: "2", diagnostics: true }, "standardCurve"],
  ["blandaltman", { a: 0, b: 1, baMode: "percent" } as AnalysisOptions, "methods"],
  ["binomial", { p0: 0.3, tails: "greater" }, "counts"],
];

/** Small hand-made tables for analyses no tutorial uses. */
function extraTables(): Array<{ t: DataTable; spec: AnalysisSpec }> {
  const out: Array<{ t: DataTable; spec: AnalysisSpec }> = [];
  const mk = (t: DataTable, type: AnalysisType, options: AnalysisOptions) =>
    out.push({
      t,
      spec: { id: type, name: type, tableId: t.id, type, options },
    });
  // three-way: rows = factor A, data sets "B / C"
  const g3 = newTable("grouped", { datasets: 4, rows: 2, replicates: 3 });
  ["Male / Young", "Male / Old", "Female / Young", "Female / Old"].forEach((n, i) => (g3.datasets[i].title = n));
  g3.rowTitles = ["Control", "Drug"];
  const v3 = [
    [
      [10.1, 11.3, 9.8],
      [12.0, 12.9, 11.5],
      [9.5, 10.2, 10.8],
      [11.1, 12.4, 11.9],
    ],
    [
      [13.2, 14.1, 12.7],
      [16.3, 15.1, 17.0],
      [12.2, 11.8, 13.5],
      [14.9, 15.8, 16.4],
    ],
  ];
  g3.datasets.forEach((d, i) => (d.values = [0, 1, 2].map((s) => [v3[0][i][s], v3[1][i][s]])));
  mk(g3, "threeway", {});
  // stratified 2x2 tables
  const mh = newTable("contingency", { datasets: 2, rows: 6 });
  mh.datasets[0].title = "Exposed";
  mh.datasets[1].title = "Unexposed";
  mh.rowTitles = ["Site 1: event", "Site 1: none", "Site 2: event", "Site 2: none", "Site 3: event", "Site 3: none"];
  mh.datasets[0].values = [[12, 28, 9, 31, 15, 20]];
  mh.datasets[1].values = [[6, 34, 5, 35, 8, 27]];
  mk(mh, "mantelhaenszel", {});
  // a list of P values
  const pv = newTable("column", { datasets: 1, rows: 6 });
  pv.datasets[0].values = [[0.001, 0.012, 0.03, 0.04, 0.2, 0.6]];
  for (const pMethod of ["holmSidak", "bh", "by", "hochberg", "sidak", "bky"] as const) mk(pv, "pcorrect", { a: 0, pMethod });
  // mean, SD and N
  const sm = newTable("column", { datasets: 3, rows: 1, entryMode: "meanSdN" });
  sm.datasets[0].values = [[10.2], [2.1], [8]];
  sm.datasets[1].values = [[12.9], [2.6], [7]];
  sm.datasets[2].values = [[15.1], [3.0], [9]];
  mk(sm, "ttest", { a: 0, b: 1 });
  mk(sm, "ttest", { a: 0, b: 2, welch: true });
  mk(sm, "oneway", { postHoc: "tukey" });
  mk(sm, "descriptive", {});
  return out;
}

let haveR = false;
try {
  execFileSync("Rscript", ["--version"], { stdio: "ignore" });
  haveR = true;
} catch {
  haveR = false;
}

function finchCell(sheet: ResultSheet, c: RCheck): string | null {
  for (const sec of sheet.sections) {
    if (c.section && !sec.title.includes(c.section)) continue;
    if (c.last && sec.table?.rows.length) {
      const row = sec.table.rows[sec.table.rows.length - 1];
      return row[c.col ?? 1] ?? null;
    }
    let seen = !c.after;
    for (const [label, value] of sec.rows ?? []) {
      if (!seen) seen = label.startsWith(c.after!);
      else if (label.startsWith(c.row)) return value;
    }
    seen = !c.after;
    for (const row of sec.table?.rows ?? []) {
      if (!seen) seen = row[0].startsWith(c.after!);
      else if (row[0].startsWith(c.row)) return row[c.col ?? 1] ?? null;
    }
  }
  return null;
}

function numbers(cell: string): number[] {
  return (cell.replace(/−/g, "-").match(/[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/gi) ?? []).map(Number);
}

interface Job {
  id: string;
  spec: AnalysisSpec;
  sheet: ResultSheet;
  code: string;
  checks: RCheck[];
}

const skipped: string[] = [];
function jobs(): Job[] {
  const out: Job[] = [];
  for (const sm of SAMPLES) {
    const p = buildSample(sm.id);
    const specs: Array<{ spec: AnalysisSpec; t: DataTable }> = [];
    for (const a of p.analyses) {
      const t = p.tables.find((x) => x.id === a.tableId);
      if (t) specs.push({ spec: a, t });
    }
    for (const t of p.tables)
      for (const info of ANALYSES)
        if (info.kinds.includes(t.kind))
          specs.push({
            spec: {
              id: `${info.type}`,
              name: info.label,
              tableId: t.id,
              type: info.type,
              options: info.defaults(t),
            },
            t,
          });
    for (const [type, options, sid] of VARIANTS) {
      const info = ANALYSES.find((a) => a.type === type)!;
      const t = sid === sm.id ? p.tables.find((x) => info.kinds.includes(x.kind)) : undefined;
      if (t)
        specs.push({
          spec: {
            id: type,
            name: type,
            tableId: t.id,
            type,
            options: { ...info.defaults(t), ...options },
          },
          t,
        });
    }
    const extras = sm === SAMPLES[0] ? extraTables() : [];
    specs.push(...extras);
    specs.forEach(({ spec, t }, k) => {
      const sheet = runAnalysis(spec, t);
      if (sheet.error) {
        if (extras.some((x) => x.spec === spec) || VARIANTS.some((v) => v[0] === spec.type && v[2] === sm.id)) skipped.push(`${sm.id}/${spec.type}: ${sheet.error}`);
        return;
      }
      const r = rCode(spec, t);
      if (!r || !r.code.includes("---- data and analysis")) return;
      out.push({
        id: `${sm.id}/${t.name}/${spec.type}#${k}`,
        spec,
        sheet,
        code: r.code,
        checks: r.checks,
      });
    });
  }
  return out;
}

describe("R code", () => {
  it("writes R literals", () => {
    expect(rVec([1, null, 2.5, NaN, Infinity])).toBe("c(1, NA, 2.5, NA, Inf)");
    expect(rStr('a "b"\n')).toBe('"a \\"b\\"\\n"');
    expect(equationToR("Y = Bottom + (Top-Bottom)/(1+10^((LogEC50-X)*nH))").rhs).toBe("Bottom + (Top-Bottom)/(1+10^((LogEC50-X)*nH))");
    expect(equationToR("k = ln(2)/T\nY = Y0*exp(-k*x) + log(X)").rhs).toBe("Y0*exp(-(log(2)/T)*X) + log10(X)");
  });

  it("covers every analysis type", () => {
    const p = buildSample("groups");
    const t = p.tables[0];
    const missing = ANALYSES.filter((info) => {
      const r = rCode(
        {
          id: "x",
          name: info.label,
          tableId: t.id,
          type: info.type,
          options: info.defaults(t),
        },
        t,
      );
      return !r || /can't write R code for this analysis yet/.test(r.code);
    }).map((i) => i.type);
    expect(missing).toEqual([]);
  });

  it.skipIf(!haveR)(
    "scripts run in R and reproduce Finch's numbers",
    () => {
      const all = jobs();
      expect(all.length).toBeGreaterThan(100);
      const dir = mkdtempSync(join(tmpdir(), "finch-rcode-"));
      const parts: string[] = ["options(warn = -1)"];
      all.forEach((j) => {
        parts.push(`local({
  id <- ${rStr(j.id)}
  env <- new.env()
  ok <- tryCatch({ sink(nullfile()); eval(parse(text = ${rStr(j.code)}), envir = env); TRUE },
    error = function(e) { cat("FINCH_ERROR\\t", id, "\\t", gsub("\\n", " ", conditionMessage(e)), "\\n", sep = ""); FALSE },
    finally = { while (sink.number() > 0) sink(); options(contrasts = c("contr.treatment", "contr.poly")) })
  if (ok) for (k in seq_along(${rVec(j.checks.map((_, k) => k))})) {
    ex <- ${`c(${j.checks.map((c) => rStr(c.expr)).join(", ")})`}[k]
    v <- tryCatch(as.numeric(eval(parse(text = ex), envir = env))[1], error = function(e) NA)
    cat("FINCH_CHECK\\t", id, "\\t", k, "\\t", sprintf("%.12g", v), "\\n", sep = "")
  }
})`);
      });
      const file = join(dir, "all.R");
      writeFileSync(file, parts.join("\n"));
      const out = execFileSync("Rscript", [file], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        timeout: 600000,
      });
      const problems: string[] = [];
      const byId = new Map(all.map((j) => [j.id, j]));
      for (const line of out.split("\n")) {
        const f = line.split("\t");
        if (f[0] === "FINCH_ERROR") problems.push(`R error in ${f[1]}: ${f[2]}`);
        if (f[0] !== "FINCH_CHECK") continue;
        const j = byId.get(f[1])!;
        const c = j.checks[Number(f[2]) - 1];
        const rv = Number(f[3]);
        const cell = finchCell(j.sheet, c);
        if (cell == null) {
          problems.push(`${j.id} ${JSON.stringify(j.spec.options)}: no Finch row "${c.row}"${c.section ? ` in "${c.section}"` : ""}`);
          continue;
        }
        if (!Number.isFinite(rv)) {
          problems.push(`${j.id}: R gave no value for ${c.expr}`);
          continue;
        }
        if (cell.trim().startsWith("<")) {
          if (!(rv < numbers(cell)[0])) problems.push(`${j.id}: ${c.row} Finch ${cell}, R ${rv}`);
          continue;
        }
        if (cell.trim().startsWith(">")) {
          if (!(rv > numbers(cell)[0])) problems.push(`${j.id}: ${c.row} Finch ${cell}, R ${rv}`);
          continue;
        }
        const fv = numbers(cell)[c.num ?? 0];
        const absFv = c.expr.startsWith("abs(") ? Math.abs(fv) : fv;
        if (!(Math.abs(absFv - rv) <= 2e-3 * Math.abs(rv) + 1e-4)) problems.push(`${j.id}: ${c.row} Finch "${cell}", R ${rv}`);
      }
      const checked = out.split("\n").filter((l: string) => l.startsWith("FINCH_CHECK")).length;
      expect(checked).toBeGreaterThan(150);
      expect(problems).toEqual([]);
      expect(skipped).toEqual([]);
    },
    660000,
  );
});
