import { describe, expect, it } from "vitest";
import { GUIDE, allResults } from "../../lib/testGuide";
import { ANALYSES } from "../../lib/analyses";

describe("which test should I use", () => {
  it("every answer leads to a question that exists or to an analysis that fits the suggested table", () => {
    for (const q of Object.values(GUIDE))
      for (const a of q.answers) {
        if (typeof a.next === "string") expect(GUIDE[a.next], `${q.id} → ${a.next}`).toBeTruthy();
        else {
          const info = ANALYSES.find((x) => x.type === (a.next as { analysis: string }).analysis);
          expect(info, a.label).toBeTruthy();
          expect(info!.kinds, `${a.label}: ${info!.type}`).toContain((a.next as { table: string }).table);
        }
      }
  });
  it("every question can be reached from the start", () => {
    const seen = new Set<string>(["start"]);
    const walk = (id: string) => GUIDE[id].answers.forEach((a) => typeof a.next === "string" && !seen.has(a.next) && (seen.add(a.next), walk(a.next)));
    walk("start");
    expect([...seen].sort()).toEqual(Object.keys(GUIDE).sort());
  });
  it("recommends a wide range of analyses", () => {
    expect(new Set(allResults().map((r) => r.analysis)).size).toBeGreaterThanOrEqual(30);
  });
  it("paired data lead to paired tests", () => {
    const pick = (id: string, label: RegExp) => GUIDE[id].answers.find((a) => label.test(a.label))!.next;
    expect(pick("two_paired_normal", /^No/)).toMatchObject({ analysis: "wilcoxon" });
    expect(pick("many_rm_normal", /^Yes/)).toMatchObject({ analysis: "rmanova" });
  });
});
