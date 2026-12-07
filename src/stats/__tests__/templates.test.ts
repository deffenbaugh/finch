import { describe, it, expect } from "vitest";
import { newTable } from "../../lib/factory";
import { parseDelimited, rowsToCsv } from "../../lib/io";
import { applyTableContent, parseTableCsv, tableCsvRows, templateRows } from "../../lib/templates";
import type { DataTable, EntryMode, TableKind } from "../../types";

const roundTrip = (t: DataTable) => {
  const csv = rowsToCsv(tableCsvRows(t));
  const back = newTable(t.kind, { datasets: 1, rows: 1 });
  applyTableContent(back, parseTableCsv(parseDelimited(csv), t.kind));
  return back;
};

function filled(kind: TableKind, opts: { replicates?: number; entryMode?: EntryMode } = {}) {
  const t = newTable(kind, { ...opts, rows: 4 });
  t.datasets.forEach((d, i) => (d.title = `${["Ctl", "Drug", "High"][i] ?? "G" + i}`));
  t.datasets.forEach((d, i) => d.values.forEach((col, s) => col.forEach((_, r) => (col[r] = kind === "survival" ? (r + i) % 2 : i * 100 + s * 10 + r + 0.5))));
  if (kind === "xy" || kind === "survival") t.x = [1, 2, 3, 4];
  if (kind === "grouped" || kind === "contingency") t.rowTitles = ["R1", "R2", "R3", "R4"];
  return t;
}

describe("CSV templates and linked files", () => {
  const cases: Array<[TableKind, { replicates?: number; entryMode?: EntryMode }]> = [
    ["column", {}],
    ["column", { entryMode: "meanSdN" }],
    ["xy", { replicates: 3 }],
    ["xy", { replicates: 1 }],
    ["xy", { entryMode: "meanSemN" }],
    ["grouped", { replicates: 2 }],
    ["contingency", {}],
    ["survival", {}],
    ["nested", { replicates: 3 }],
    ["multivar", {}],
  ];
  for (const [kind, opts] of cases) {
    it(`round-trips a ${kind} table ${JSON.stringify(opts)}`, () => {
      const t = filled(kind, opts);
      const b = roundTrip(t);
      expect(b.entryMode).toBe(t.entryMode);
      expect(b.datasets.map((d) => d.title)).toEqual(t.datasets.map((d) => d.title));
      expect(b.datasets.map((d) => d.values)).toEqual(t.datasets.map((d) => d.values));
      if (kind === "xy" || kind === "survival") expect(b.x).toEqual(t.x);
      if (kind === "grouped" || kind === "contingency") expect(b.rowTitles).toEqual(t.rowTitles);
      expect(b.nRows).toBe(4);
    });
  }

  it("templates have headings and row titles, and a filled template reads back", () => {
    const g = templateRows("grouped", { replicates: 2 });
    expect(g[0]).toEqual(["Row factor", ...["A", "B", "C", "D", "E", "F"].flatMap((L) => [`Group ${L}:Y1`, `Group ${L}:Y2`])]);
    expect(g.map((r) => r[0])).toEqual(["Row factor", ...Array.from({ length: 8 }, (_, i) => `Row ${i + 1}`)]);
    expect(templateRows("survival")[0]).toEqual(["Days elapsed", ...["A", "B", "C", "D"].map((L) => `Group ${L} (1 = event / 0 = censored)`)]);
    const csv = "Days elapsed,Placebo (1 = event / 0 = censored),\"Drug (1=event, 0=censored)\"\n5,1,\n8,,0\n";
    const c = parseTableCsv(parseDelimited(csv), "survival");
    expect(c.datasets.map((d) => d.title)).toEqual(["Placebo", "Drug"]);
    expect(c.x).toEqual([5, 8]);
    expect(c.datasets[1].values[0]).toEqual([null, 0]);
  });

  it("reads files typed by hand: no header, decimal commas, text cells", () => {
    const c = parseTableCsv([["1", "2,5"], ["3", "n/a"]], "column");
    expect(c.datasets.map((d) => d.values[0])).toEqual([[1, 3], [2.5, null]]);
    expect(() => parseTableCsv([["X"], ["1"]], "xy")).toThrow(/X column/);
  });
});

describe("templates filled with more or less than they offer", () => {
  const read = (csv: string, kind: TableKind) => parseTableCsv(parseDelimited(csv), kind);

  it("unused template groups, replicate columns and rows are ignored", () => {
    // 6 groups × 2 replicates and 8 labelled rows offered; 2 groups, 1 replicate and 2 rows used
    const rows = templateRows("grouped", { replicates: 2 });
    rows[1][1] = "5"; rows[1][3] = "7"; rows[2][1] = "6"; rows[2][3] = "8";
    rows[1][0] = "Vehicle"; rows[2][0] = "Drug";
    const c = parseTableCsv(rows, "grouped");
    expect(c.datasets.map((d) => d.title)).toEqual(["Group A", "Group B"]);
    expect(c.replicates).toBe(1);
    expect(c.rowTitles).toEqual(["Vehicle", "Drug"]);
    expect(c.datasets[1].values).toEqual([[7, 8]]);
  });

  it("extra columns and rows beyond the template are read", () => {
    const c = read("Row factor,A:Y1,A:Y2,A:Y3,A:Y4,B:Y1,New group\nR1,1,2,3,4,5,9\nR2,1,,,,5,\nR3,,,,,,7\n", "grouped");
    expect(c.datasets.map((d) => d.title)).toEqual(["A", "B", "New group"]);
    expect(c.replicates).toBe(4);
    expect(c.nRows).toBe(3);
    expect(c.datasets[2].values[0]).toEqual([9, null, 7]);
  });

  it("survival: blank cells inside used columns are kept, empty groups and rows dropped", () => {
    const c = read("Days,Placebo,Drug,Group C\n5,1,,\n,,,\n8,,0,\n12,0,,\n", "survival");
    expect(c.datasets.map((d) => d.title)).toEqual(["Placebo", "Drug"]);
    expect(c.x).toEqual([5, 8, 12]);
    expect(c.datasets[0].values[0]).toEqual([1, null, 0]);
    expect(c.datasets[1].values[0]).toEqual([null, 0, null]);
  });

  it("a template linked before it is filled keeps its layout", () => {
    const c = parseTableCsv(templateRows("column"), "column");
    expect(c.datasets.length).toBe(8);
  });

  it("NA-style blanks, Excel's byte-order mark and text cells", () => {
    const c = read("﻿Row factor,A,B\nR1,NA,2\nR2,-,<0.1\n", "grouped");
    expect(c.rowTitles).toEqual(["R1", "R2"]);
    expect(c.datasets.map((d) => d.title)).toEqual(["B"]); // a column of only NA is empty
    expect(c.datasets.map((d) => d.values[0])).toEqual([[2, null]]);
    expect(c.ignored.count).toBe(1);
    expect(c.ignored.example).toContain("<0.1");
  });

  it("reloading matches data sets by title, so a group filled in later doesn't shift the others", () => {
    const t = newTable("column", { datasets: 1, rows: 1 });
    applyTableContent(t, read("Ctl,High\n1,3\n", "column"));
    const ids = t.datasets.map((d) => d.id);
    t.excluded = ["1:0:0"]; // a High value
    const map = applyTableContent(t, read("Ctl,Low,High\n1,2,3\n", "column"));
    expect(t.datasets.map((d) => d.title)).toEqual(["Ctl", "Low", "High"]);
    expect(t.datasets[0].id).toBe(ids[0]);
    expect(t.datasets[2].id).toBe(ids[1]);
    expect(map).toEqual([0, 2]);
    expect(t.excluded).toEqual(["2:0:0"]);
  });
});
