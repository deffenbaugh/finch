import { describe, expect, it } from "vitest";
import { buildSample } from "../../lib/samples";
import { activeFindings, findMistakes } from "../../lib/mistakes";
import { newTable } from "../../lib/factory";
import type { AnalysisSpec, Project } from "../../types";

const ids = (p: Project) => findMistakes(p).map((f) => f.id.split(":")[0]);
const spec = (p: Project, type: AnalysisSpec["type"], options: AnalysisSpec["options"]): AnalysisSpec => {
  const a: AnalysisSpec = { id: `a${p.analyses.length}`, name: type, tableId: p.tables[0].id, type, options };
  p.analyses.push(a);
  return a;
};
const fixOf = (p: Project, rule: string) => findMistakes(p).find((f) => f.id.startsWith(rule + ":"))!;

describe("mistake checker", () => {
  it("flags paired data analyzed as unpaired, and fixes it", () => {
    const p = buildSample("paired");
    p.analyses = [];
    const a = spec(p, "ttest", { a: 0, b: 1, paired: false });
    expect(ids(p)).toContain("paired");
    fixOf(p, "paired").fix!.apply(p);
    expect(a.options.paired).toBe(true);
    expect(ids(p)).not.toContain("paired");
    const m = spec(p, "mannwhitney", { a: 0, b: 1 });
    fixOf(p, "paired").fix!.apply(p);
    expect(m.type).toBe("wilcoxon");
  });

  it("does not flag groups of different sizes", () => {
    const p = buildSample("groups");
    p.analyses = [];
    spec(p, "ttest", { a: 0, b: 1 });
    expect(ids(p)).not.toContain("paired");
  });

  it("flags uncorrected comparisons and many separate t tests", () => {
    const p = buildSample("groups");
    p.analyses = [];
    const a = spec(p, "oneway", { postHoc: "fisher" });
    spec(p, "ttest", { a: 0, b: 1 });
    spec(p, "ttest", { a: 0, b: 2 });
    expect(ids(p)).toEqual(expect.arrayContaining(["lsd", "multi"]));
    fixOf(p, "lsd").fix!.apply(p);
    expect(a.options.postHoc).toBe("tukey");
  });

  it("suggests repeated measures for subjects followed over time (two-way)", () => {
    const p = buildSample("timecourse");
    const a = p.analyses.find((x) => x.type === "twoway")!;
    a.options.repeated = false;
    expect(ids(p)).toContain("rm2");
    fixOf(p, "rm2").fix!.apply(p);
    expect(a.options.repeated).toBe(true);
  });

  it("warns about normality tests on tiny samples and one-tailed P values", () => {
    const p: Project = { version: 1, name: "x", tables: [newTable("column", { datasets: 2, rows: 5 })], infos: [], analyses: [], graphs: [], layouts: [] };
    p.tables[0].datasets[0].values = [[1, 2, 3, 4, 5]];
    p.tables[0].datasets[1].values = [[2, 3, 4, 5, 7]];
    spec(p, "normality", {});
    spec(p, "onesample", { tails: "greater", hypothetical: 0 });
    expect(ids(p)).toEqual(expect.arrayContaining(["normn", "tail"]));
  });

  it("asks for SEM bars to be labeled, and adds a note", () => {
    const p = buildSample("groups");
    const g = p.graphs[0];
    g.format.errorBar = "sem";
    g.format.yAxis.title = "Tumor volume";
    const f = fixOf(p, "sem");
    expect(f).toBeTruthy();
    f.fix!.apply(p);
    expect(g.annotations![g.annotations!.length - 1].text).toMatch(/^Mean ± SEM, n = 12$/);
    expect(ids(p)).not.toContain("sem");
  });

  it("remembers dismissed findings", () => {
    const p = buildSample("groups");
    p.graphs[0].format.errorBar = "sem";
    const before = activeFindings(p).length;
    p.dismissedChecks = [fixOf(p, "sem").id];
    expect(activeFindings(p).length).toBe(before - 1);
  });
});
