import { describe, expect, it } from "vitest";
import { guessLongSpec, longSpecProblem, longToTable, looksLong, tableToLong, type LongSpec } from "../../lib/reshape";
import { SAMPLES, buildSample } from "../../lib/samples";
import { runAnalysis } from "../../lib/analyses";
import type { DataTable } from "../../types";

const spec = (kind: LongSpec["kind"], s: Partial<LongSpec>): LongSpec => ({ kind, value: -1, group: -1, factor2: -1, subject: -1, x: -1, ...s });

/** Every value of a table, by data set, subcolumn and row. */
const values = (t: DataTable) => t.datasets.map((d) => ({ title: d.title, values: d.values.map((c) => c.slice(0, t.nRows)) }));

describe("long data", () => {
  it("reshapes one value per row into a column table, lining subjects up by row", () => {
    const rows = [
      ["Mouse", "Treatment", "Weight"],
      ["m1", "Control", "20"],
      ["m2", "Control", "22"],
      ["m1", "Drug", "18"],
      ["m2", "Drug", "NA"],
      ["m3", "Drug", "17"],
    ];
    const g = guessLongSpec(rows, "column");
    expect(g).toMatchObject({ value: 2, group: 1, subject: 0 });
    const { table: t, notes } = longToTable(rows, g, "w");
    expect(t.datasets.map((d) => d.title)).toEqual(["Control", "Drug"]);
    expect(t.rowTitles.slice(0, 3)).toEqual(["m1", "m2", "m3"]);
    expect(t.datasets[0].values[0].slice(0, 3)).toEqual([20, 22, null]);
    expect(t.datasets[1].values[0].slice(0, 3)).toEqual([18, null, 17]);
    expect(notes).toEqual([]);
  });

  it("stacks values when there is no subject column, and reports unread values", () => {
    const rows = [["group", "value"], ["A", "1"], ["B", "2"], ["A", "3"], ["B", "oops"], ["", "9"]];
    const { table: t, notes } = longToTable(rows, spec("column", { group: 0, value: 1 }), "x");
    expect(t.datasets[0].values[0].slice(0, 2)).toEqual([1, 3]);
    expect(t.datasets[1].values[0][0]).toBe(2);
    expect(notes.join(" ")).toMatch(/1 value with text.*“oops”/);
    expect(notes.join(" ")).toMatch(/1 row with a blank group/);
  });

  it("builds a repeated-measures grouped table that gives the same two-way result as the original", () => {
    const sample = SAMPLES.find((s) => s.id === "twoWay")!;
    const p = buildSample(sample.id);
    const orig = p.tables[0];
    const long = tableToLong(orig);
    expect(long[0]).toEqual(["Row", "Group", "Subject", "Value"]);
    const back = longToTable(long, guessLongSpec(long, "grouped"), "back").table;
    expect(back.rowTitles.slice(0, back.nRows)).toEqual(orig.rowTitles.slice(0, back.nRows));
    expect(values(back)).toEqual(values(orig).map((d) => ({ ...d, values: d.values.map((c) => c.slice(0, back.nRows)) })));
    for (const repeated of [false, true]) {
      const spec = { id: "a", type: "twoway" as const, tableId: orig.id, name: "", options: { postHoc: "sidak", compare: "withinRows", repeated } };
      const a = runAnalysis(spec as never, orig);
      const b = runAnalysis({ ...spec, tableId: back.id } as never, back);
      expect(JSON.stringify(b.sections.map((s) => s.rows ?? s.table))).toBe(JSON.stringify(a.sections.map((s) => s.rows ?? s.table)));
    }
  });

  it("round-trips every sample table through long format", () => {
    const kinds = new Set<string>();
    for (const s of SAMPLES) {
      for (const t of buildSample(s.id).tables) {
        if (t.entryMode !== "replicates" || t.kind === "multivar") continue;
        kinds.add(t.kind);
        const long = tableToLong(t);
        const g = guessLongSpec(long, t.kind);
        expect(longSpecProblem(g, long[0]), `${s.id} ${t.kind}`).toBeNull();
        const back = longToTable(long, g, "back").table;
        // compare only what holds data (long data has no empty groups or trailing blank rows)
        const sum = (x: DataTable) =>
          x.datasets
            .flatMap((d) => d.values.flat())
            .filter((v): v is number => v != null)
            .sort((a, b) => a - b);
        expect(sum(back), `${s.id} ${t.kind}`).toEqual(
          sum({ ...t, datasets: t.datasets.map((d, di) => ({ ...d, values: d.values.map((c, si) => c.slice(0, t.nRows).map((v, r) => (t.excluded.includes(`${di}:${si}:${r}`) || ((t.kind === "xy" || t.kind === "survival") && (t.x[r] == null || t.excluded.includes(`-1:0:${r}`))) ? null : v))) })) }),
        );
      }
    }
    expect([...kinds].sort()).toEqual(["column", "contingency", "grouped", "nested", "survival", "xy"]);
  });

  it("counts rows into a contingency table, or adds up a count column", () => {
    const rows = [["Arm", "Outcome"], ["Drug", "Yes"], ["Drug", "No"], ["Drug", "Yes"], ["Placebo", "No"]];
    const t = longToTable(rows, guessLongSpec(rows, "contingency"), "c").table;
    expect(t.rowTitles.slice(0, 2)).toEqual(["Yes", "No"]);
    expect(t.datasets.map((d) => [d.title, ...d.values[0].slice(0, 2)])).toEqual([
      ["Drug", 2, 1],
      ["Placebo", 0, 1],
    ]);
    const counted = [["Arm", "Outcome", "n"], ["Drug", "Yes", "29"], ["Drug", "No", "21"], ["Care", "Yes", "17"], ["Care", "No", "33"]];
    const c = longToTable(counted, guessLongSpec(counted, "contingency"), "c").table;
    expect(c.datasets.map((d) => d.values[0].slice(0, 2))).toEqual([
      [29, 21],
      [17, 33],
    ]);
  });

  it("reads survival rows with words for the event", () => {
    const rows = [["Patient", "Months", "Status", "Arm"], ["p1", "3", "dead", "A"], ["p2", "5", "censored", "B"], ["p3", "7", "1", "A"], ["p4", "8", "maybe", "B"]];
    const g = guessLongSpec(rows, "survival");
    expect(g).toMatchObject({ x: 1, subject: 0 });
    const { table: t, notes } = longToTable(rows, { ...g, value: 2, group: 3 }, "s");
    expect(t.x.slice(0, 3)).toEqual([3, 5, 7]);
    expect(t.datasets[0].values[0].slice(0, 3)).toEqual([1, null, 1]);
    expect(t.datasets[1].values[0].slice(0, 3)).toEqual([null, 0, null]);
    expect(notes.join(" ")).toMatch(/1 row with an event code/);
  });

  it("sorts X values and makes replicates at the same X", () => {
    const rows = [["Dose", "Response"], ["10", "5"], ["1", "2"], ["10", "6"], ["1", "3"]];
    const t = longToTable(rows, guessLongSpec(rows, "xy"), "d").table;
    expect(t.x.slice(0, 2)).toEqual([1, 10]);
    expect(t.replicates).toBe(2);
    expect(t.datasets[0].values.map((c) => c.slice(0, 2))).toEqual([
      [2, 5],
      [3, 6],
    ]);
  });

  it("recognizes long data and flags missing or doubled roles", () => {
    expect(looksLong([["g", "v"], ["a", "1"], ["a", "2"], ["b", "3"], ["b", "4"], ["c", "5"]])).toBe(true);
    expect(looksLong([["A", "B"], ["1", "2"], ["3", "4"], ["5", "6"], ["7", "8"]])).toBe(false);
    expect(longSpecProblem(spec("column", { value: 1 }), ["g", "v"])).toMatch(/Group/);
    expect(longSpecProblem(spec("column", { value: 1, group: 1 }), ["g", "v"])).toMatch(/“v” is chosen for two roles/);
  });
});
