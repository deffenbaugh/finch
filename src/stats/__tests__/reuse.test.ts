import { describe, expect, it } from "vitest";
import { reuseProject } from "../../lib/reuse";
import { buildSample } from "../../lib/samples";
import { parseTableCsv } from "../../lib/templates";
import { runAnalysis } from "../../lib/analyses";
import { newDerivedTable } from "../../lib/derived";

describe("reuse a project on new data", () => {
  it("empties tables but keeps titles, analyses, graphs and formulas", () => {
    const p = buildSample("groups");
    p.tables[0].excluded = ["0:0:1"];
    const q = reuseProject(p, { [p.tables[0].id]: { mode: "clear" } }, "Repeat");
    expect(q.name).toBe("Repeat");
    expect(q.tables[0].datasets.map((d) => d.title)).toEqual(p.tables[0].datasets.map((d) => d.title));
    expect(q.tables[0].datasets.every((d) => d.values.every((c) => c.every((v) => v == null)))).toBe(true);
    expect(q.tables[0].excluded).toEqual([]);
    expect(q.analyses.length).toBe(p.analyses.length);
    expect(q.graphs.length).toBe(p.graphs.length);
    expect(p.tables[0].datasets[0].values[0][0]).not.toBeNull(); // the original is untouched
  });

  it("fills a table from a file matched by titles, and the analyses use the new values", () => {
    const p = buildSample("groups");
    const t = p.tables[0];
    p.tables.push(newDerivedTable(t, [{ kind: "multiply", factor: 2 }]));
    const titles = t.datasets.map((d) => d.title);
    // the file lists the groups in another order
    const rows = [[titles[2], titles[0], titles[1]], ["30", "10", "20"], ["31", "11", "21"], ["32", "12", "22"]];
    const q = reuseProject(p, { [t.id]: { mode: "file", content: parseTableCsv(rows, "column"), fileName: "new.csv" } }, "New");
    const nt = q.tables[0];
    expect(nt.datasets.map((d) => d.title)).toEqual([titles[2], titles[0], titles[1]]);
    expect(nt.datasets.find((d) => d.title === titles[0])!.values[0].slice(0, 3)).toEqual([10, 11, 12]);
    // the calculated table follows
    expect(q.tables[1].datasets.find((d) => d.title === titles[0])!.values[0].slice(0, 3)).toEqual([20, 22, 24]);
    const anova = q.analyses.find((a) => a.type === "oneway")!;
    const res = runAnalysis(anova, nt);
    expect(JSON.stringify(res)).toContain("Ordinary one-way ANOVA");
    expect(res.sections.length).toBeGreaterThan(0);
  });
});
