import { describe, expect, it } from "vitest";
import { buildSample } from "../../lib/samples";
import { methodsText } from "../../lib/methods";

describe("methods paragraph", () => {
  it("describes each analysis with its options, how graphs show the data, and the threshold", () => {
    const p = buildSample("skewed");
    const m = methodsText(p);
    expect(m.paragraph).toMatch(/^Statistical analyses were performed with Finch \d+\.\d+\.\d+\./);
    expect(m.paragraph).toContain("Kruskal-Wallis test followed by Dunn's multiple comparisons (all pairs, Bonferroni correction)");
    expect(m.paragraph).toContain("Graphs show median with interquartile range.");
    expect(m.paragraph).toContain("P < 0.05 was considered statistically significant; all tests were two-tailed");
    expect(m.references.some((r) => r.startsWith("Dunn OJ."))).toBe(true);
  });
  it("follows the analysis options", () => {
    const p = buildSample("groups");
    const a = p.analyses.find((x) => x.type === "oneway")!;
    a.options.postHoc = "gameshowell";
    a.options.alpha = 0.01;
    const m = methodsText(p, [a.id]);
    expect(m.paragraph).toContain("followed by the Games-Howell test");
    expect(m.paragraph).toContain("P < 0.01 was considered");
    expect(m.paragraph).not.toContain("Graphs show"); // one analysis only
  });
  it("names the curve model in sentence case and the repeated-measures model", () => {
    expect(methodsText(buildSample("enzyme")).paragraph).toContain("the Michaelis–Menten model");
    expect(methodsText(buildSample("timecourse")).paragraph).toContain("two-way mixed-effects model (fixed effects of both factors and their interaction");
  });
});
