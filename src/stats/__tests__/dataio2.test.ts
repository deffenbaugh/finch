/** Data entry, import, export and layouts (import preview, grid editing, excluded-value marks, TIFF, Office files, layout pages). */
import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { newGraph, newLayout, newTable } from "../../lib/factory";
import { encodeTiff, lzwDecode, lzwEncode } from "../../lib/tiff";
import { decodeWith, detectDelimiter, guessChoices, numberReader, parseRange, previewImport, readNumber, readWorkbook, sheetRows, splitText, textRows, workbookSheets, type ImportChoices } from "../../lib/importer";
import { FILE_VERSION, importRowsToTable, parseDelimited, parseProjectWithWarnings, rowsToCsv, rowsToXlsx, serializeProject, xlsxToRows } from "../../lib/io";
import { applyTableContent, parseTableCsv, splitExcludedMark, tableCsvRows } from "../../lib/templates";
import { applyHeadingRow, copyWithHeadings, detectHeaderRow, edgeOfData, fillRightBlock, findInTable, isRejectedNumber, pasteBlock, replaceInTable, tabMove } from "../../lib/gridOps";
import { zip } from "../../lib/zip";
import { buildDocx, buildPptx, fitBox } from "../../lib/officeExport";
import { projectWorkbook, resultRows, sheetName } from "../../lib/workbook";
import { pixelSize, resizeSvg, JOURNAL_WIDTHS } from "../../lib/export";
import { arrangePanels } from "../../lib/dataActions";
import { pageCount, panelLetters, panelsOnPage } from "../../components/LayoutPage";
import { dataTableText, resultsText } from "../../components/LayoutContent";
import type { DataTable, Project } from "../../types";
import { uid } from "../../lib/ids";

const enc = (s: string) => new TextEncoder().encode(s);
const choices = (o: Partial<ImportChoices> = {}): ImportChoices => ({ encoding: "auto", delimiter: "auto", decimal: ".", thousands: "none", headerRow: 1, ...o });

// ---------------------------------------------------------------- import preview

describe("import preview: reading the file", () => {
  it("text encodings", () => {
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]); // "café" in Windows-1252
    expect(decodeWith(latin1, "windows-1252")).toBe("café");
    expect(decodeWith(latin1, "auto")).toBe("café"); // not valid UTF-8: falls back
    const le = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x2c, 0x00, 0x31, 0x00]);
    expect(decodeWith(le, "utf-16le")).toBe("A,1");
    expect(decodeWith(new Uint8Array([0x00, 0x41]), "utf-16be")).toBe("A");
    expect(decodeWith(enc("﻿x;y"), "utf-8")).toBe("x;y");
  });

  it("delimiters, including runs of spaces and quoted fields", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a\tb,c\n")).toBe("\t");
    expect(splitText("  x   y  z\n 1  2 3\n\n", " ")).toEqual([["x", "y", "z"], ["1", "2", "3"]]);
    expect(splitText('"a b" c\n', " ")).toEqual([["a b", "c"]]);
    expect(splitText('a,"1,5",x\r\n2,,3', ",")).toEqual([["a", "1,5", "x"], ["2", "", "3"]]);
    expect(textRows(enc("A;B\n1,5;2"), { encoding: "auto", delimiter: "auto" })).toEqual({ rows: [["A", "B"], ["1,5", "2"]], delimiter: ";" });
  });

  it("numbers with the chosen decimal and thousands separators", () => {
    expect(readNumber("1.234,5", ",", ".")).toBe(1234.5);
    expect(readNumber("1 234,5", ",", " ")).toBe(1234.5);
    expect(readNumber("1'234.5", ".", "'")).toBe(1234.5);
    expect(readNumber("1,234", ".", ",")).toBe(1234);
    expect(readNumber("1,234", ".", "none")).toBeNull(); // the choice is strict
    expect(readNumber("1.5", ",", "none")).toBeNull();
    expect(readNumber("1,5", ",", "none")).toBe(1.5);
    expect(readNumber("12,34", ".", ",")).toBeNull(); // not groups of three
    expect(readNumber("2.5e-3", ".", "none")).toBe(0.0025);
    expect(readNumber("7.5*", ".", "none")).toBe(7.5); // excluded mark
    expect(numberReader({ decimal: ".", thousands: "none" })("NA")).toBeNull();
    expect(numberReader({ decimal: ".", thousands: "none" })("high")).toBeUndefined();
  });

  it("first guesses: semicolon files use decimal commas; a text first row is a heading row", () => {
    expect(guessChoices([["A", "B"], ["1,5", "2"]], ";")).toEqual({ decimal: ",", thousands: "none", headerRow: 1 });
    expect(guessChoices([["1", "2"], ["3", "4"]], ",")).toMatchObject({ headerRow: 0 });
    expect(guessChoices([["A"], ["1,234"], ["5"]], "\t")).toMatchObject({ decimal: ".", thousands: "," });
    expect(guessChoices([["A"], ["0,5"], ["5"]], "\t")).toMatchObject({ decimal: "," });
  });

  it("highlights the cells that will be read as blank, and honours the heading row", () => {
    const raw = [["Data exported 2026-01-02"], ["Ctrl", "Drug"], ["1,5", "2,5"], ["n.d.", "3"]];
    const p = previewImport(raw, choices({ decimal: ",", headerRow: 2 }), "column", "T", 1);
    expect(p.rows[0]).toEqual(["Ctrl", "Drug"]);
    expect(p.result.table.datasets.map((d) => d.title)).toEqual(["Ctrl", "Drug"]);
    expect(p.result.table.datasets.map((d) => d.values[0].slice(0, 2))).toEqual([[1.5, null], [2.5, 3]]);
    expect(p.result.ignored.count).toBe(1);
    expect([...p.blanks]).toEqual(["2:0"]); // "n.d." (row 2 of the preview, column 0)
    // with a dot as decimal separator "1,5" is not a number
    const q = previewImport(raw, choices({ decimal: ".", headerRow: 2 }), "column", "T", 1);
    expect(q.result.ignored.count).toBe(3);
    // no heading row: the first row is data (text there is read as blank)
    const r = previewImport([["1", "x"], ["2", "3"]], choices({ headerRow: 0 }), "column", "T", 1);
    expect(r.result.table.datasets[1].values[0].slice(0, 2)).toEqual([null, 3]);
    expect([...r.blanks]).toEqual(["0:1"]);
  });

  it("Excel: choose the sheet and a cell range", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["notes"]]), "Info");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["title row"], [], ["", "A", "B"], ["", 1, 2], ["", 3, 4], ["", 99, 99]]), "Data");
    const book = readWorkbook(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })));
    expect(workbookSheets(book)).toEqual(["Info", "Data"]);
    expect(sheetRows(book, "Data", "b3:c5")).toEqual([["A", "B"], ["1", "2"], ["3", "4"]]);
    expect(sheetRows(book, "Info")).toEqual([["notes"]]);
    expect(parseRange("C5:B3")).toEqual({ s: { r: 2, c: 1 }, e: { r: 4, c: 2 } });
    expect(parseRange("B3-C5")).not.toBeNull();
    expect(parseRange("hello")).toBeNull();
  });
});

// ---------------------------------------------------------------- excluded values in exports

describe("excluded values survive CSV and Excel exports", () => {
  const table = () => {
    const t = newTable("xy", { datasets: 2, rows: 3, replicates: 2 });
    t.x = [1, 2, 3];
    t.datasets[0].title = "Ctl";
    t.datasets[1].title = "Drug";
    t.datasets[0].values = [[10, 11, 12], [13, 14, 15]];
    t.datasets[1].values = [[20, 21, 22], [23, 24, 25]];
    t.excluded = ["0:1:2", "1:0:0", "-1:0:1"];
    return t;
  };

  it("are written with a trailing * and read back as excluded", () => {
    const t = table();
    const rows = tableCsvRows(t);
    expect(rows[1]).toEqual(["1", "10", "13", "20*", "23"]);
    expect(rows[2][0]).toBe("2*");
    expect(tableCsvRows(t, { markExcluded: false })[1][3]).toBe("20");
    const back = newTable("xy", { datasets: 1, rows: 1 });
    applyTableContent(back, parseTableCsv(parseDelimited(rowsToCsv(rows)), "xy"));
    expect(back.datasets[1].values[0][0]).toBe(20);
    expect(back.excluded.sort()).toEqual(["-1:0:1", "0:1:2", "1:0:0"]);
  });

  it("Excel round trip (the import reads the marks too)", () => {
    const t = table();
    const bytes = rowsToXlsx(tableCsvRows(t), "T");
    const r = importRowsToTable(xlsxToRows(bytes), "xy", "T", 2);
    expect(r.table.excluded.sort()).toEqual(["-1:0:1", "0:1:2", "1:0:0"]);
    expect(r.ignored.count).toBe(0);
  });

  it("plain files (no ':Y1' headings) and the import preview read marks", () => {
    const r = importRowsToTable([["A", "B"], ["1", "2*"], ["3*", "4"]], "column", "T");
    expect(r.table.excluded.sort()).toEqual(["0:0:1", "1:0:0"]);
    expect(r.table.datasets[1].values[0].slice(0, 2)).toEqual([2, 4]);
    const p = previewImport([["A"], ["1,5*"]], choices({ decimal: "," }), "column", "T", 1);
    expect(p.result.table.excluded).toEqual(["0:0:0"]);
    expect(p.result.table.datasets[0].values[0][0]).toBe(1.5);
  });

  it("a linked file without marks keeps the table's own exclusions; with marks, the file decides", () => {
    const t = newTable("column", { datasets: 1, rows: 1 });
    applyTableContent(t, parseTableCsv(parseDelimited("A\n1\n2\n"), "column"));
    t.excluded = ["0:0:0"];
    applyTableContent(t, parseTableCsv(parseDelimited("A\n1\n2\n"), "column"));
    expect(t.excluded).toEqual(["0:0:0"]);
    applyTableContent(t, parseTableCsv(parseDelimited("A\n1\n2*\n"), "column"));
    expect(t.excluded).toEqual(["0:0:1"]);
  });

  it("only numbers carry the mark", () => {
    expect(splitExcludedMark("5*")).toEqual({ text: "5", excluded: true });
    expect(splitExcludedMark("p<0.05*")).toEqual({ text: "p<0.05*", excluded: false });
    expect(splitExcludedMark("*")).toEqual({ text: "*", excluded: false });
  });
});

// ---------------------------------------------------------------- grid editing

describe("grid editing helpers", () => {
  const grid = () => {
    const t = newTable("column", { datasets: 3, rows: 6 });
    t.datasets[0].values[0] = [1, 2, 3, null, null, 6];
    t.datasets[1].values[0] = [null, null, null, null, null, null];
    t.datasets[2].values[0] = [7, null, null, null, null, null];
    t.nRows = 6;
    return t;
  };
  // grid columns: 0 = row titles, 1 = A, 2 = B, 3 = C

  it("⌘-arrows jump to the end of a run, then to the next filled cell, then to the edge", () => {
    const t = grid();
    expect(edgeOfData(t, 0, 1, "down")).toEqual({ r: 2, c: 1 });
    expect(edgeOfData(t, 2, 1, "down")).toEqual({ r: 5, c: 1 });
    expect(edgeOfData(t, 5, 1, "down")).toEqual({ r: 5, c: 1 });
    expect(edgeOfData(t, 5, 1, "up")).toEqual({ r: 2, c: 1 });
    expect(edgeOfData(t, 0, 1, "right")).toEqual({ r: 0, c: 3 });
    expect(edgeOfData(t, 0, 3, "right")).toEqual({ r: 0, c: 3 });
    expect(edgeOfData(t, 3, 2, "down")).toEqual({ r: 5, c: 2 }); // empty column: the last data row
  });

  it("Tab wraps to the next row", () => {
    expect(tabMove(0, 3, false, 4)).toEqual({ r: 1, c: 0 });
    expect(tabMove(1, 0, true, 4)).toEqual({ r: 0, c: 3 });
    expect(tabMove(0, 0, true, 4)).toEqual({ r: 0, c: 0 });
    expect(tabMove(2, 1, false, 4)).toEqual({ r: 2, c: 2 });
  });

  it("one pasted value fills the selection; fill right repeats the left cells", () => {
    expect(pasteBlock([["5"]], { rows: 2, cols: 3 })).toEqual([["5", "5", "5"], ["5", "5", "5"]]);
    const block = [["1", "2"]];
    expect(pasteBlock(block, { rows: 4, cols: 4 })).toBe(block);
    expect(pasteBlock([["5"]], { rows: 1, cols: 1 })).toEqual([["5"]]);
    expect(fillRightBlock(["=A*2", "3"], 2)).toEqual([["=A*2", "=A*2"], ["3", "3"]]);
  });

  it("text that is not a number is flagged (blanks, NA and formulas are not)", () => {
    expect(isRejectedNumber("abc")).toBe(true);
    expect(isRejectedNumber("1.5")).toBe(false);
    expect(isRejectedNumber("NA")).toBe(false);
    expect(isRejectedNumber("")).toBe(false);
    expect(isRejectedNumber("=A1")).toBe(false);
    expect(isRejectedNumber("1,5", true)).toBe(false);
  });

  it("recognises a pasted heading row and uses it as data-set titles", () => {
    expect(detectHeaderRow([["Ctrl", "Drug"], ["1", "2"], ["3", "4"]])).toBe(true);
    expect(detectHeaderRow([["1", "2"], ["3", "4"]])).toBe(false);
    expect(detectHeaderRow([["Ctrl", "Drug"]])).toBe(false);
    expect(detectHeaderRow([["a", "b"], ["x", "y"]])).toBe(false); // text under text: labels, not headings
    const t = newTable("xy", { datasets: 1, rows: 3, replicates: 2 });
    // grid columns: 0 titles, 1 X, 2-3 data set A (Y1, Y2), 4-5 B…
    applyHeadingRow(t, 1, ["Dose", "WT:Y1", "WT:Y2", "KO", ""]);
    expect(t.xTitle).toBe("Dose");
    expect(t.datasets.map((d) => d.title)).toEqual(["WT", "KO"]);
  });

  it("copy with titles adds a heading row and the row labels", () => {
    const t = newTable("grouped", { datasets: 2, rows: 2, replicates: 2 });
    t.rowTitles = ["Male", "Female"];
    t.datasets[0].title = "WT";
    const text = copyWithHeadings(t, { rMin: 0, rMax: 1, cMin: 1, cMax: 2 }, (r, c) => `${r}${c}`);
    expect(text).toBe("Row factor\tWT:Y1\tWT:Y2\nMale\t01\t02\nFemale\t11\t12");
  });

  it("find and replace in values, titles and row labels", () => {
    const t = newTable("column", { datasets: 2, rows: 3 });
    t.datasets[0].title = "Control";
    t.datasets[1].title = "control 2";
    t.rowTitles = ["mouse 1", "Mouse 2", ""];
    t.datasets[0].values[0] = [1.5, 15, 2];
    t.datasets[1].values[0] = [5, null, 5];
    expect(findInTable(t, "control", { matchCase: false, wholeCell: false }).length).toBe(2);
    expect(findInTable(t, "control", { matchCase: true, wholeCell: false }).length).toBe(1);
    expect(findInTable(t, "5", { matchCase: false, wholeCell: true }).map((h) => h.where === "value" && [h.r, h.c])).toEqual([[0, 2], [2, 2]]);
    expect(findInTable(t, "5", { matchCase: false, wholeCell: false, titles: false, rowLabels: false }).length).toBe(4);
    let r = replaceInTable(t, "5", "6", { matchCase: false, wholeCell: true });
    expect(r).toEqual({ replaced: 2, skipped: 0 });
    expect(t.datasets[1].values[0]).toEqual([6, null, 6]);
    r = replaceInTable(t, "1.5", "x", { matchCase: false, wholeCell: true });
    expect(r).toEqual({ replaced: 0, skipped: 1 }); // the result would not be a number
    expect(t.datasets[0].values[0][0]).toBe(1.5);
    r = replaceInTable(t, "mouse", "Rat", { matchCase: false, wholeCell: false, values: false });
    expect(t.rowTitles.slice(0, 2)).toEqual(["Rat 1", "Rat 2"]);
    expect(r.replaced).toBe(2);
  });
});

// ---------------------------------------------------------------- TIFF

function pixels(w: number, h: number) {
  const px = new Uint8Array(w * h * 4);
  let seed = 1;
  for (let i = 0; i < w * h; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    px[i * 4] = ((i % w) * 7) & 255;
    px[i * 4 + 1] = (Math.floor(i / w) * 3 + (seed >> 28)) & 255;
    px[i * 4 + 2] = i % w < w / 2 ? 255 : (seed >> 8) & 255;
    px[i * 4 + 3] = 255;
  }
  return px;
}

function readTiff(b: Uint8Array) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  expect([b[0], b[1], dv.getUint16(2, true)]).toEqual([0x49, 0x49, 42]);
  const ifd = dv.getUint32(4, true);
  const n = dv.getUint16(ifd, true);
  const tags = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const at = ifd + 2 + i * 12;
    const tag = dv.getUint16(at, true);
    const type = dv.getUint16(at + 2, true);
    const count = dv.getUint32(at + 4, true);
    const size = (type === 3 ? 2 : type === 4 ? 4 : 8) * count;
    const off = size > 4 ? dv.getUint32(at + 8, true) : at + 8;
    const vals: number[] = [];
    if (type === 5) for (let k = 0; k < count; k++) vals.push(dv.getUint32(off + k * 8, true) / dv.getUint32(off + k * 8 + 4, true));
    else for (let k = 0; k < count; k++) vals.push(type === 3 ? dv.getUint16(off + k * 2, true) : dv.getUint32(off + k * 4, true));
    tags.set(tag, vals);
  }
  return tags;
}

describe("TIFF export", () => {
  it("LZW codes decode back to the same bytes (including table restarts)", () => {
    const px = pixels(517, 300);
    expect(lzwDecode(lzwEncode(px))).toEqual(px);
    const flat = new Uint8Array(100000).fill(7);
    expect(lzwDecode(lzwEncode(flat))).toEqual(flat);
    expect(lzwDecode(lzwEncode(new Uint8Array([1])))).toEqual(new Uint8Array([1]));
  });

  it("writes size, RGB, compression and the resolution in dots per inch", () => {
    const px = pixels(64, 40);
    px[3] = 0; // a transparent pixel becomes white
    const b = encodeTiff(px, 64, 40, { dpi: 600, compression: "lzw" });
    const tags = readTiff(b);
    expect(tags.get(256)).toEqual([64]);
    expect(tags.get(257)).toEqual([40]);
    expect(tags.get(258)).toEqual([8, 8, 8]);
    expect(tags.get(259)).toEqual([5]);
    expect(tags.get(262)).toEqual([2]);
    expect(tags.get(282)).toEqual([600]);
    expect(tags.get(283)).toEqual([600]);
    expect(tags.get(296)).toEqual([2]);
    const strip = b.subarray(tags.get(273)![0], tags.get(273)![0] + tags.get(279)![0]);
    const rgb = lzwDecode(strip);
    expect([...rgb.subarray(0, 6)]).toEqual([255, 255, 255, px[4], px[5], px[6]]);
    const raw = encodeTiff(px, 64, 40, { dpi: 300, compression: "none" });
    const rt = readTiff(raw);
    expect(rt.get(259)).toEqual([1]);
    expect(rt.get(279)![0]).toBe(64 * 40 * 3);
  });
});

// ---------------------------------------------------------------- journal sizes

describe("journal export sizes", () => {
  it("presets and pixel sizes", () => {
    expect(JOURNAL_WIDTHS.map((p) => p.widthMm)).toEqual([85, 114, 174, 180]);
    // 85 mm = 3.346 in; at 300 dpi = 1004 px
    expect(pixelSize(85, 0.75, 300)).toEqual({ w: 1004, h: 753 });
    expect(pixelSize(174, 0.5, 600).w).toBe(4110);
  });

  it("resizes an SVG by its width, keeping the drawing", () => {
    const r = resizeSvg('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect/></svg>', 85);
    expect(r.wPt).toBeCloseTo((85 / 25.4) * 72, 6);
    expect(r.hPt).toBeCloseTo(r.wPt * 0.75, 6);
    expect(r.svg).toContain('viewBox="0 0 400 300"');
    expect(r.svg).toContain(`width="${Math.round(r.wPt * 1000) / 1000}"`);
  });
});

// ---------------------------------------------------------------- Office files

/** Read a stored (uncompressed) zip: name → bytes. */
function unzip(b: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = new Map<string, Uint8Array>();
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const name = new TextDecoder().decode(b.subarray(p + 30, p + 30 + nameLen));
    out.set(name, b.subarray(p + 30 + nameLen, p + 30 + nameLen + size));
    p += 30 + nameLen + size;
  }
  return out;
}
const text = (m: Map<string, Uint8Array>, n: string) => new TextDecoder().decode(m.get(n));

/** Every relationship target in the package exists. */
function checkRels(m: Map<string, Uint8Array>) {
  for (const [name, data] of m) {
    if (!name.endsWith(".rels")) continue;
    const dir = name.replace(/_rels\/[^/]+$/, "");
    for (const t of new TextDecoder().decode(data).matchAll(/Target="([^"]+)"/g)) {
      const parts = (dir + t[1]).split("/");
      const norm: string[] = [];
      for (const s of parts) s === ".." ? norm.pop() : s && norm.push(s);
      expect(m.has(norm.join("/")), `${name} → ${t[1]}`).toBe(true);
    }
  }
}

describe("PowerPoint and Word", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  it("the zip is readable by the xlsx package's reader too", () => {
    const z = zip([{ name: "a.txt", data: "hello" }, { name: "dir/b.bin", data: new Uint8Array([1, 2, 3]) }]);
    const cfb = XLSX.CFB.read(z, { type: "array" });
    const f = XLSX.CFB.find(cfb, "a.txt");
    expect(new TextDecoder().decode(f!.content as Uint8Array)).toBe("hello");
  });

  it("one slide per picture, with the PNG and the SVG", () => {
    const m = unzip(buildPptx([{ title: "Dose & response <1>", png, svg: "<svg/>", wPt: 400, hPt: 300 }, { title: "B", png, wPt: 300, hPt: 600 }]));
    expect([...m.keys()]).toContain("ppt/slides/slide2.xml");
    expect(m.get("ppt/media/image1.svg")).toBeDefined();
    expect(m.get("ppt/media/image2.svg")).toBeUndefined();
    const s1 = text(m, "ppt/slides/slide1.xml");
    expect(s1).toContain("Dose &amp; response &lt;1&gt;");
    expect(s1).toContain("svgBlip");
    expect(text(m, "ppt/presentation.xml").match(/<p:sldId /g)!.length).toBe(2);
    expect(text(m, "[Content_Types].xml")).toContain('Extension="svg"');
    checkRels(m);
  });

  it("Word: pictures with captions and result tables", () => {
    const m = unzip(
      buildDocx([
        { kind: "picture", title: "Survival", png, wPt: 800, hPt: 400 },
        { kind: "results", title: "t test", sections: [{ title: "Summary", rows: [["P value", "0.03"]] }, { title: "Groups", table: { headers: ["Group", "Mean"], rows: [["A", "1.5"]] }, note: "Two-tailed" }] },
      ]),
    );
    const doc = text(m, "word/document.xml");
    expect(doc).toContain("Figure 1. ");
    expect(doc).toContain("Table 1. ");
    expect(doc.match(/<w:tbl>/g)!.length).toBe(2);
    expect(doc).toContain("<w:tblHeader/>");
    // an 800 pt wide picture is shrunk to the 6.5-inch text width
    expect(doc).toContain(`cx="${Math.round(468 * 12700)}"`);
    checkRels(m);
    expect(fitBox(100, 50, 468, 600, 1)).toEqual({ w: 100, h: 50 });
  });
});

// ---------------------------------------------------------------- project workbook

describe("whole project as one workbook", () => {
  it("one sheet per table and per analysis, with unique names", () => {
    const t = newTable("column", { name: "Weights: day 1/2", datasets: 2, rows: 3 });
    t.datasets[0].values[0] = [1, 2, 3];
    t.datasets[1].values[0] = [4, 5, 7];
    t.excluded = ["1:0:2"];
    const t2 = newTable("column", { name: "Weights: day 1/2", datasets: 1, rows: 1 });
    const p: Project = { version: 1, name: "P", tables: [t, t2], infos: [], graphs: [], layouts: [], analyses: [{ id: "a1", name: "Unpaired t test", tableId: t.id, type: "ttest", options: { a: 0, b: 1 } }] };
    const wb = XLSX.read(projectWorkbook(p), { type: "array" });
    expect(wb.SheetNames).toEqual(["Weights_ day 1_2", "Weights_ day 1_2 (2)", "Unpaired t test"]);
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    expect(rows[3]).toEqual([3, "7*"]);
    const res = XLSX.utils.sheet_to_json<string[]>(wb.Sheets["Unpaired t test"], { header: 1 });
    expect(res.length).toBeGreaterThan(3);
    expect(sheetName("x".repeat(40), new Set())).toHaveLength(31);
    expect(resultRows({ title: "T", subtitle: "", sections: [{ title: "S", rows: [["k", "v"]] }], brackets: [], curves: [] })).toEqual([["T"], [], ["S"], ["k", "v"]]);
  });
});

// ---------------------------------------------------------------- layouts

describe("layouts with pages, tables, text and arrows", () => {
  const project = () => {
    const t = newTable("column", { datasets: 2, rows: 2 });
    const gs = Array.from({ length: 8 }, (_, i) => newGraph(t, undefined, `G${i}`));
    const l = newLayout();
    l.panels = gs.map((g) => ({ id: uid("pn"), graphId: g.id, x: 0, y: 0, w: 100, h: 80 }));
    return { t, gs, l };
  };

  it("arranging spills onto new pages instead of shrinking everything onto one", () => {
    const { l } = project();
    l.panels.push({ id: "txt", graphId: "", x: 5, y: 6, w: 50, h: 20, content: { kind: "text", text: "Hi", align: "start", box: false, fontSize: 12, fontFamily: "Arial", color: "#000000" } });
    arrangePanels(l, () => 0.8);
    expect(pageCount(l)).toBe(2);
    expect(panelsOnPage(l, 0).filter((p) => !p.content)).toHaveLength(6);
    expect(panelsOnPage(l, 1)).toHaveLength(2);
    expect(l.panels.find((p) => p.id === "txt")).toMatchObject({ x: 5, y: 6 }); // text stays put (on page 1)
    expect(panelsOnPage(l, 0).some((p) => p.id === "txt")).toBe(true);
    for (const p of l.panels) expect(p.x + p.w).toBeLessThanOrEqual(612 - 48 + 0.1);
    for (const p of l.panels) expect(p.y + p.h).toBeLessThanOrEqual(792 - 48 + 0.1);
    // graphs are lettered across pages
    const letters = panelLetters(l);
    expect(letters.get(panelsOnPage(l, 1)[0].id)).toBe("G");
    expect(letters.has("txt")).toBe(false);
  });

  it("few panels stay on one page", () => {
    const { l } = project();
    l.panels = l.panels.slice(0, 3);
    arrangePanels(l, () => 0.8);
    expect(pageCount(l)).toBe(1);
  });

  it("table and result panels show the data and the results as text", () => {
    const t = newTable("column", { datasets: 2, rows: 2 });
    t.datasets[0].values[0] = [1, 2];
    t.excluded = ["0:0:1"];
    expect(dataTableText(t).blocks[0].rows[2][0]).toBe("2*");
    const r = resultsText({ title: "R", subtitle: "", sections: [{ title: "A", rows: [["x", "1"]] }, { title: "B", table: { headers: ["h"], rows: [["v"]] } }], brackets: [], curves: [] }, 1);
    expect(r.blocks).toEqual([{ title: "B", rows: [["h"], ["v"]], head: true, note: undefined }]);
  });

  it("file version 3: pages and content panels are saved, checked and read back", () => {
    const { t, gs, l } = project();
    const p: Project = { version: 1, name: "P", tables: [t], infos: [], analyses: [], graphs: gs, layouts: [l] };
    l.panels = l.panels.slice(0, 2);
    l.panels[1].page = 2;
    l.panels.push({ id: "tb", graphId: "", x: 1, y: 2, w: 300, h: 200, page: 1, content: { kind: "table", tableId: t.id, fontSize: 9, fontFamily: "Arial", color: "#000" } });
    l.panels.push({ id: "gone", graphId: "", x: 1, y: 2, w: 300, h: 200, content: { kind: "results", analysisId: "missing", fontSize: 9, fontFamily: "Arial", color: "#000" } });
    l.panels.push({ id: "ar", graphId: "", x: 1, y: 2, w: 30, h: 0.01, content: { kind: "shape", shape: "arrow", color: "#000", width: 1, dash: "solid", fill: "none" } });
    const text = serializeProject(p);
    expect(JSON.parse(text).fileVersion).toBe(FILE_VERSION);
    expect(FILE_VERSION).toBe(5);
    const back = parseProjectWithWarnings(text).project.layouts[0];
    expect(back.panels.map((x) => x.id)).toEqual([l.panels[0].id, l.panels[1].id, "tb", "ar"]);
    expect(back.pages).toBe(3);
    // older files (no pages, graph panels only) are unchanged
    const old = JSON.parse(text);
    old.fileVersion = 2;
    old.layouts[0].panels = [{ id: "p", graphId: gs[0].id, x: 1, y: 1, w: 10, h: 10 }];
    const ol = parseProjectWithWarnings(JSON.stringify(old)).project.layouts[0];
    expect(ol.pages).toBeUndefined();
    expect(pageCount(ol)).toBe(1);
  });
});

// keep the type import used
export type _T = DataTable;
