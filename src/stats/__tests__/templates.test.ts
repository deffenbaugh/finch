import { describe, it, expect } from "vitest";
import { newTable } from "../../lib/factory";
import * as XLSX from "xlsx";
import { decodeText, importRowsToTable, num, parseDelimited, parseNumberLoose, rowsToCsv, rowsToTable, rowsToXlsx, xlsxToRows, xlsxToRowsInfo } from "../../lib/io";
import { applyTableContent, applyTableContentMaps, cellNumber, parseTableCsv, tableCsvRows, templateRows } from "../../lib/templates";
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

describe("CSV export round-trips exactly (December 2026 fixes)", () => {
  const col = (titles: string[], vals: Array<Array<number | null>>) => {
    const t = newTable("column", { datasets: titles.length, rows: vals[0].length });
    titles.forEach((ti, i) => {
      t.datasets[i].title = ti;
      t.datasets[i].values[0] = [...vals[i]];
    });
    return t;
  };

  it("semicolons, tabs and line breaks in titles are quoted and don't change the delimiter", () => {
    const t = col(["IL-6; IL-8; TNF", "a\tb", "c\rd"], [[1, 2], [3, 4], [5, 6]]);
    const csv = rowsToCsv(tableCsvRows(t));
    expect(csv.split("\n")[0]).toBe('"IL-6; IL-8; TNF","a\tb","c\rd"');
    const b = roundTrip(t);
    expect(b.datasets.map((d) => d.title)).toEqual(["IL-6; IL-8; TNF", "a\tb", "c\rd"]);
    expect(b.datasets.map((d) => d.values[0])).toEqual([[1, 2], [3, 4], [5, 6]]);
  });

  it("numeric data-set titles (doses 0, 10, 100) keep a heading row", () => {
    const t = col(["0", "10", "100"], [[1, 2], [3, 4], [5, 6]]);
    const rows = tableCsvRows(t);
    expect(rows[0]).toEqual(["Row label", "0", "10", "100"]);
    const b = roundTrip(t);
    expect(b.datasets.map((d) => d.title)).toEqual(["0", "10", "100"]);
    expect(b.datasets.map((d) => d.values[0])).toEqual([[1, 2], [3, 4], [5, 6]]);
    // plain import of the same file
    const imp = rowsToTable(parseDelimited(rowsToCsv(rows)), "column", "x");
    expect(imp.datasets.map((d) => d.title)).toEqual(["0", "10", "100"]);
    expect(imp.datasets.map((d) => d.values[0])).toEqual([[1, 2], [3, 4], [5, 6]]);
    // files without headings still read as data
    expect(rowsToTable([["1", "2"], ["3", "4"]], "column", "x").datasets.map((d) => d.values[0])).toEqual([[1, 3], [2, 4]]);
  });

  it("XY tables with numeric titles and an X title that is a number", () => {
    const t = newTable("xy", { datasets: 2, rows: 2 });
    t.xTitle = "5";
    t.x = [1, 2];
    t.datasets[0].title = "1";
    t.datasets[1].title = "2";
    t.datasets[0].values[0] = [10, 20];
    t.datasets[1].values[0] = [30, 40];
    const b = roundTrip(t);
    expect(b.xTitle).toBe("5");
    expect(b.x).toEqual([1, 2]);
    expect(b.datasets.map((d) => d.title)).toEqual(["1", "2"]);
    expect(b.datasets.map((d) => d.values[0])).toEqual([[10, 20], [30, 40]]);
  });

  it("duplicate titles stay separate data sets", () => {
    const t = newTable("grouped", { datasets: 2, rows: 2, replicates: 2 });
    t.rowTitles = ["r1", "r2"];
    t.datasets.forEach((d) => (d.title = "Ctrl"));
    t.datasets[0].values = [[1, 2], [3, 4]];
    t.datasets[1].values = [[5, 6], [7, 8]];
    const b = roundTrip(t);
    expect(b.datasets.length).toBe(2);
    expect(b.replicates).toBe(2);
    expect(b.datasets.map((d) => d.values)).toEqual(t.datasets.map((d) => d.values));
    const c = roundTrip(col(["A", "A"], [[1], [2]]));
    expect(c.datasets.map((d) => d.values[0])).toEqual([[1], [2]]);
  });

  it("titles ending like a heading suffix (\"Day:2\", \"Ratio:N\") are kept whole", () => {
    const t = col(["Day:2", "Ratio:N", "x:Mean"], [[1, 2], [3, 4], [5, 6]]);
    const b = roundTrip(t);
    expect(b.entryMode).toBe("replicates");
    expect(b.datasets.map((d) => d.title)).toEqual(["Day:2", "Ratio:N", "x:Mean"]);
    expect(b.datasets.map((d) => d.values[0])).toEqual([[1, 2], [3, 4], [5, 6]]);
  });

  it("an XY row with an X but no Y is kept; labels with a carriage return survive", () => {
    const t = newTable("xy", { datasets: 1, rows: 3 });
    t.x = [1, 2, 3];
    t.datasets[0].values = [[10, null, 30]];
    const b = roundTrip(t);
    expect(b.x).toEqual([1, 2, 3]);
    expect(b.datasets[0].values[0]).toEqual([10, null, 30]);
    const g = newTable("grouped", { datasets: 1, rows: 2 });
    g.rowTitles = ["a\rb", "c"];
    g.datasets[0].values = [[1, 2]];
    const gb = roundTrip(g);
    expect(gb.rowTitles).toEqual(["a\rb", "c"]);
    expect(gb.datasets[0].values[0]).toEqual([1, 2]);
  });

  it("a blank middle row doesn't move exclusions onto other values", () => {
    const t = col(["A", "B"], [[1, null, 3, 4], [5, null, 7, 8]]);
    t.excluded = ["0:0:3", "1:0:2"]; // the 4 and the 7
    const b = structuredClone(t);
    applyTableContent(b, parseTableCsv(parseDelimited(rowsToCsv(tableCsvRows(t))), "column"));
    const vals = b.excluded.map((k) => {
      const [d, s, r] = k.split(":").map(Number);
      return b.datasets[d].values[s][r];
    });
    expect(vals.sort()).toEqual([4, 7]);
  });

  it("rows with titles carry their exclusions when the file reorders them", () => {
    const t = newTable("grouped", { datasets: 2, rows: 2 });
    t.rowTitles = ["WT", "KO"];
    t.datasets[0].title = "A";
    t.datasets[1].title = "B";
    t.datasets[0].values = [[1, 2]];
    t.datasets[1].values = [[3, 4]];
    t.excluded = ["0:0:0"]; // WT / A
    const maps = applyTableContentMaps(t, parseTableCsv(parseDelimited("Row factor,A,B\nKO,2,4\nWT,1,3\n"), "grouped"));
    expect(maps.row(0)).toBe(1);
    expect(maps.row(1)).toBe(0);
    expect(t.excluded).toEqual(["0:0:1"]);
    expect(t.datasets[0].values[0][1]).toBe(1);
  });
});

describe("reading numbers", () => {
  it("thousands separators, decimal commas, hex", () => {
    expect(parseNumberLoose("1,234")).toBe(1234);
    expect(parseNumberLoose("1,234,567")).toBe(1234567);
    expect(parseNumberLoose("12,345.6")).toBe(12345.6);
    expect(parseNumberLoose("-1,234")).toBe(-1234);
    expect(parseNumberLoose("0,5")).toBe(0.5);
    expect(parseNumberLoose("0,123")).toBe(0.123);
    expect(parseNumberLoose("12,75")).toBe(12.75);
    expect(parseNumberLoose("1,2345")).toBe(1.2345);
    expect(parseNumberLoose("1,234", { decimalComma: true })).toBe(1.234);
    expect(parseNumberLoose("1.234,5", { decimalComma: true })).toBe(1234.5);
    expect(parseNumberLoose("1,23,4")).toBeNull();
    expect(parseNumberLoose("0x1F")).toBeNull();
    expect(parseNumberLoose("0b11")).toBeNull();
    expect(parseNumberLoose("Infinity")).toBeNull();
    expect(parseNumberLoose(" 1e-3 ")).toBe(0.001);
    expect(num("1,234")).toBe(1234);
    expect(num("0x10")).toBeNull();
    expect(cellNumber("0b11")).toBeUndefined();
    expect(cellNumber("TRUE")).toBe(1);
  });

  it("semicolon-separated files read 1,234 as a decimal number", () => {
    const rows = parseDelimited("A;B\n1,234;2\n3;4,5\n");
    expect(parseTableCsv(rows, "column").datasets.map((d) => d.values[0])).toEqual([[1.234, 3], [2, 4.5]]);
    expect(rowsToTable(rows, "column", "x").datasets.map((d) => d.values[0])).toEqual([[1.234, 3], [2, 4.5]]);
    const comma = parseDelimited('A,B\n"1,234",2\n');
    expect(parseTableCsv(comma, "column").datasets[0].values[0]).toEqual([1234]);
  });
});

describe("Excel files", () => {
  const book = (sheets: Record<string, unknown[][]>) => {
    const wb = XLSX.utils.book_new();
    for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows, { cellDates: true }), n);
    return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
  };
  it("dates become ISO dates, booleans 1 / 0, the first sheet with data is read and others are listed", () => {
    const info = xlsxToRowsInfo(book({ Empty: [], Data: [["Day", "Val", "Flag"], [new Date(2024, 0, 15), 1.5, true], [new Date(2024, 0, 16), 2.5, false]], Notes: [["x"]] }));
    expect(info.sheet).toBe("Data");
    expect(info.otherSheets).toEqual(["Notes"]);
    expect(info.notice).toContain("Notes");
    expect(info.rows).toEqual([["Day", "Val", "Flag"], ["2024-01-15", "1.5", "TRUE"], ["2024-01-16", "2.5", "FALSE"]]);
    const t = rowsToTable(info.rows, "multivar", "x");
    expect(t.datasets[2].values[0]).toEqual([1, 0]);
  });
  it("export keeps labels as text", () => {
    const t = newTable("grouped", { datasets: 1, rows: 2, replicates: 1 });
    t.rowTitles = ["007", "1e3"];
    t.datasets[0].values = [[1, 2.5]];
    const back = xlsxToRows(rowsToXlsx(tableCsvRows(t), "T", { textColumns: 1 }));
    expect(back).toEqual([["Row factor", "Group A"], ["007", "1"], ["1e3", "2.5"]]);
  });
  it("plain import counts text cells left blank", () => {
    const r = importRowsToTable([["A", "B"], ["<0.01", "1"], ["n.d.", "2"], ["5", "3"]], "column", "n");
    expect(r.ignored.count).toBe(2);
    expect(r.note).toContain("<0.01");
    expect(r.table.datasets[0].values[0]).toEqual([null, null, 5]);
  });
});

describe("text encodings", () => {
  it("Latin-1 / Windows-1252, UTF-16 and UTF-8 with a byte-order mark", () => {
    expect(decodeText(new Uint8Array([0x41, 0xb5, 0x67, 0x80]))).toBe("Aµg€");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0xc2, 0xb5]))).toBe("µ");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0xb5, 0x00, 0x41, 0x00]))).toBe("µA");
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0xb5]))).toBe("µ");
  });
});
