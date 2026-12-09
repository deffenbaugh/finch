import { describe, expect, it } from "vitest";
import { dilutionSeries, findPlates, mapFromGrid, mapGroups, mapToRows, parseWell, plateToTable, plateValues, type PlateMap } from "../../lib/plate";
import { parseDelimited } from "../../lib/io";

/** A 96-well export the way readers write it: a few lines of settings, then the grid. */
function readerExport(): string {
  const lines = ["Software Version,3.1", "Plate Type,96 well", "", "Read 1: 450", ",1,2,3,4,5,6,7,8,9,10,11,12"];
  for (let r = 0; r < 8; r++) lines.push([String.fromCharCode(65 + r), ...Array.from({ length: 12 }, (_, c) => (r * 12 + c + 1) / 100)].join(","));
  lines.push("", "Read 2: 600", "<>,1,2,3,4,5,6,7,8,9,10,11,12");
  for (let r = 0; r < 8; r++) lines.push([String.fromCharCode(65 + r), ...Array.from({ length: 12 }, (_, c) => (r === 0 && c === 0 ? "OVRFLW" : String(2 * (r * 12 + c + 1))))].join(","));
  return lines.join("\n");
}

describe("plate reader import", () => {
  it("finds every plate grid with its name, and reads overflow as blank", () => {
    const plates = findPlates(parseDelimited(readerExport()));
    expect(plates.map((p) => [p.label, p.nRows, p.nCols])).toEqual([
      ["Read 1: 450", 8, 12],
      ["Read 2: 600", 8, 12],
    ]);
    expect(plateValues(plates[0])[7][11]).toBe(0.96);
    expect(plateValues(plates[1])[0][0]).toBeNull();
    expect(plateValues(plates[1])[0][1]).toBe(4);
  });

  it("reads a Well, Value list as a plate", () => {
    const rows = [["Well", "OD"], ["A1", "0.5"], ["A2", "0.6"], ["B01", "0.7"], ["H12", "1.2"]];
    const [p] = findPlates(rows);
    expect([p.label, p.nRows, p.nCols]).toEqual(["OD", 8, 12]);
    expect(plateValues(p)[1][0]).toBe(0.7);
    expect(plateValues(p)[7][11]).toBe(1.2);
    expect(parseWell("p24")).toEqual([15, 23]);
    expect(parseWell("Q1")).toBeNull();
  });

  it("builds a column table with blank correction", () => {
    const plate = [
      [1, 2, 3],
      [4, 5, 6],
    ];
    const map: PlateMap = { nRows: 2, nCols: 3, wells: { A1: { group: "Ctrl" }, A2: { group: "Ctrl" }, B1: { group: "Drug" }, B2: { group: "Drug" }, A3: { group: "Blank", blank: true }, B3: { group: "Blank", blank: true } } };
    expect(mapGroups(map)).toEqual(["Ctrl", "Drug"]);
    const { table: t, notes } = plateToTable([plate], ["P1"], map, { kind: "column", blankCorrect: true, name: "x" });
    expect(t.datasets.map((d) => [d.title, ...d.values[0].slice(0, 2)])).toEqual([
      ["Ctrl", -3.5, -2.5],
      ["Drug", -0.5, 0.5],
    ]);
    expect(notes.join(" ")).toMatch(/mean of the 2 blank wells was subtracted \(4\.5\)/);
  });

  it("builds a dose-response XY table from a dilution series, and a grouped table from repeated reads", () => {
    const wells = ["A1", "A2", "A3", "B1", "B2", "B3"];
    const xs = dilutionSeries(wells, 100, 0.1, "columns");
    expect([xs.A1, xs.A2, xs.A3, xs.B3]).toEqual([100, 10, 1, 1]);
    const map: PlateMap = { nRows: 2, nCols: 3, wells: Object.fromEntries(wells.map((w) => [w, { group: "Drug", x: xs[w] }])) };
    const plate = [
      [10, 20, 30],
      [11, 21, 31],
    ];
    const xy = plateToTable([plate], ["P"], map, { kind: "xy", blankCorrect: false, name: "d" }).table;
    expect(xy.x.slice(0, 3)).toEqual([1, 10, 100]);
    expect(xy.replicates).toBe(2);
    expect(xy.datasets[0].values.map((c) => c.slice(0, 3))).toEqual([
      [30, 20, 10],
      [31, 21, 11],
    ]);
    const g = plateToTable([plate, plate.map((r) => r.map((v) => v * 2))], ["0 h", "1 h"], map, { kind: "grouped", blankCorrect: false, name: "k" }).table;
    expect(g.rowTitles.slice(0, 2)).toEqual(["0 h", "1 h"]);
    expect(g.datasets[0].values[0].slice(0, 2)).toEqual([10, 20]);
    expect(g.datasets[0].values[5].slice(0, 2)).toEqual([31, 62]);
  });

  it("reads a plate map from a layout file and writes it back", () => {
    const rows = [["", "1", "2", "3"], ["A", "Ctrl", "Drug", "blank"], ["B", "Ctrl", "Drug", ""]];
    const [grid] = findPlates(rows);
    const map = mapFromGrid(grid);
    expect(map.wells.A3).toEqual({ group: "Blank", blank: true });
    expect(map.wells.B3).toBeUndefined();
    expect(mapToRows(map)).toEqual([
      ["", "1", "2", "3"],
      ["A", "Ctrl", "Drug", "Blank"],
      ["B", "Ctrl", "Drug", ""],
    ]);
  });

  it("explains what is missing", () => {
    const map: PlateMap = { nRows: 2, nCols: 2, wells: { A1: { group: "Ctrl" } } };
    expect(() => plateToTable([[[1, 2], [3, 4]]], ["P"], { ...map, wells: {} }, { kind: "column", blankCorrect: false, name: "" })).toThrow(/at least one well a group/);
    expect(() => plateToTable([[[1, 2], [3, 4]]], ["P"], map, { kind: "xy", blankCorrect: false, name: "" })).toThrow(/X values/);
    const { notes } = plateToTable([[[1, 2], [3, 4]]], ["P"], map, { kind: "column", blankCorrect: true, name: "" });
    expect(notes.join(" ")).toMatch(/no blank wells/);
  });
});
