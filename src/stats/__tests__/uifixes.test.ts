/// <reference types="vite/client" />
/** Regression tests for interface fixes (paste parsing, replicate pruning, sheet deletion, shortcuts, hook order). */
import { describe, expect, it } from "vitest";
import { detectDecimalComma, parseClipboardGrid } from "../../components/DataGrid";
import { parseNumberLoose as parseCellNumber } from "../../lib/io";
import { neighbourAfterDelete } from "../../components/Navigator";
import { seriesCellKey } from "../../components/MoreDialogs";
import { menuOwnsShortcut } from "../../App";
import { newTable } from "../../lib/factory";
import { normalizeShape, pruneOutOfShapeKeys as pruneSubcolumnKeys } from "../../lib/tableData";
import type { Selection } from "../../types";

describe("grid paste parsing", () => {
  it("does not split plain text on commas", () => {
    expect(parseClipboardGrid("WT, treated")).toEqual([["WT, treated"]]);
    expect(parseClipboardGrid("WT, treated", { intoTitle: true })).toEqual([["WT, treated"]]);
  });
  it("keeps numbers with thousands separators in one cell", () => {
    expect(parseClipboardGrid("1,234,567")).toEqual([["1,234,567"]]);
    expect(parseCellNumber("1,234,567")).toBe(1234567);
    expect(parseCellNumber("-12,345.5")).toBe(-12345.5);
  });
  it("splits quoted CSV with commas inside quotes", () => {
    expect(parseClipboardGrid('"Smith, J",5')).toEqual([["Smith, J", "5"]]);
    expect(parseClipboardGrid('"say ""hi""",2\n"a, b",3')).toEqual([
      ['say "hi"', "2"],
      ["a, b", "3"],
    ]);
  });
  it("splits several lines with the same number of commas as CSV", () => {
    expect(parseClipboardGrid("a,b,c\n1,2,3\n4,5,6\n")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
      ["4", "5", "6"],
    ]);
  });
  it("never splits a single line pasted into a title cell", () => {
    expect(parseClipboardGrid("Mouse 1, left lobe", { intoTitle: true })).toEqual([["Mouse 1, left lobe"]]);
    expect(parseClipboardGrid('"a",b', { intoTitle: true })).toEqual([['"a",b']]);
  });
  it("uses tabs when there are any (spreadsheet copy), commas stay inside cells", () => {
    expect(parseClipboardGrid("WT, treated\t1,234\t5\r\nKO\t2\t6\r\n")).toEqual([
      ["WT, treated", "1,234", "5"],
      ["KO", "2", "6"],
    ]);
  });
  it("does not add an empty row for the trailing newline", () => {
    expect(parseClipboardGrid("1\n2\n3\n")).toEqual([["1"], ["2"], ["3"]]);
    expect(parseClipboardGrid("5\r\n")).toEqual([["5"]]);
  });
  it("handles quoted cells with line breaks from a spreadsheet", () => {
    expect(parseClipboardGrid('"two\nlines"\t3\n')).toEqual([["two\nlines", "3"]]);
  });
  it("splits a single line of plain numbers but not one number", () => {
    expect(parseClipboardGrid("1.5,2.5,3")).toEqual([["1.5", "2.5", "3"]]);
    expect(parseClipboardGrid("0,5")).toEqual([["0,5"]]);
  });
  it("reads a column of decimal-comma numbers", () => {
    const block = parseClipboardGrid("1,5\n2,25\n3,0\n");
    expect(block).toEqual([["1,5"], ["2,25"], ["3,0"]]);
    expect(detectDecimalComma(block)).toBe(true);
    expect(block.map((r) => parseCellNumber(r[0], { decimalComma: true }))).toEqual([1.5, 2.25, 3]);
    expect(parseCellNumber("1.234,5", { decimalComma: true })).toBe(1234.5);
    expect(parseCellNumber("0,5")).toBe(0.5);
    expect(detectDecimalComma([["1,234"]])).toBe(false);
  });
  it("parses ordinary numbers and rejects text", () => {
    expect(parseCellNumber(" 3.25 ")).toBe(3.25);
    expect(parseCellNumber("1e-3")).toBe(0.001);
    expect(parseCellNumber("")).toBeNull();
    expect(parseCellNumber("abc")).toBeNull();
    expect(parseCellNumber("1,2,3")).toBeNull();
  });
});

describe("replicate count", () => {
  it("lowering it removes exclusions and formulas of the removed subcolumns", () => {
    const t = newTable("grouped", { replicates: 3 });
    normalizeShape(t);
    t.excluded = ["0:0:0", "0:2:1", "1:1:0", "-1:0:2"];
    t.formulas = { "0:2:0": "=1+1", "0:0:2": "=2", "1:1:1": "=3" };
    t.replicates = 1;
    normalizeShape(t);
    pruneSubcolumnKeys(t);
    expect(t.excluded.sort()).toEqual(["-1:0:2", "0:0:0"]);
    expect(t.formulas).toEqual({ "0:0:2": "=2" });
    t.replicates = 3;
    normalizeShape(t);
    pruneSubcolumnKeys(t);
    expect(t.excluded).not.toContain("0:2:1");
    expect(t.formulas?.["0:2:0"]).toBeUndefined();
  });
});

describe("series dialog", () => {
  it("targets the formula key of the cell it writes", () => {
    expect(seriesCellKey("x", 4)).toBe("-1:0:4");
    expect(seriesCellKey("2:1", 0)).toBe("2:1:0");
  });
});

describe("deleting the open sheet", () => {
  const T = (id: string): Selection => ({ type: "table", id });
  const G = (id: string): Selection => ({ type: "graph", id });
  it("opens the next sheet, else the previous one", () => {
    const before = [T("a"), T("b"), G("ga"), G("gb")];
    expect(neighbourAfterDelete(before, T("a"), [T("b"), G("gb")])).toEqual(T("b"));
    expect(neighbourAfterDelete(before, G("gb"), [T("a"), T("b"), G("ga")])).toEqual(G("ga"));
    expect(neighbourAfterDelete(before, G("ga"), [T("a"), G("gb")])).toEqual(G("gb"));
  });
  it("returns null when nothing is left", () => {
    expect(neighbourAfterDelete([T("a")], T("a"), [])).toBeNull();
  });
});

describe("keyboard shortcuts", () => {
  it("leaves menu-bar shortcuts to the native menu in the desktop app (so they run once)", () => {
    for (const k of ["s", "S", "z", "o", "n", ","]) expect(menuOwnsShortcut(k, true)).toBe(true);
    expect(menuOwnsShortcut("y", true)).toBe(false);
    for (const k of ["s", "z", "o", "n"]) expect(menuOwnsShortcut(k, false)).toBe(false);
  });
});

describe("React hook order", () => {
  // A hook after an early `return` changes the number of hooks between renders and blanks the app
  // (e.g. the analysis dialog when ⌘Z removes its table).
  const sources = import.meta.glob(["../../components/*.tsx", "../../App.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  it("found the component sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10);
  });
  for (const [file, src] of Object.entries(sources)) {
    it(`${file.split("/").pop()}: no hook after an early return`, () => {
      const lines = src.split("\n");
      const problems: string[] = [];
      let inComponent = false;
      let returned = -1;
      lines.forEach((line, i) => {
        if (/^(export )?function [A-Z]\w*\s*[(<]/.test(line)) {
          inComponent = true;
          returned = -1;
          return;
        }
        if (/^}/.test(line)) {
          inComponent = false;
          return;
        }
        if (!inComponent) return;
        if (/^ {2}if \(.*\) return\b/.test(line)) returned = i;
        else if (returned >= 0 && /^ {2}(const|let|\[|React\.use|use)[^=]*=?\s*(React\.)?use[A-Z]\w*\(/.test(line)) problems.push(`line ${i + 1} after return on line ${returned + 1}`);
      });
      expect(problems).toEqual([]);
    });
  }
  it("the check catches the original analysis-dialog pattern", () => {
    const bad = ["export function X() {", "  const [a] = React.useState(1);", "  if (!a) return null;", '  const [q, setQ] = React.useState("");', "}"];
    const hit = bad.slice(3).some((l) => /^ {2}(const|let|\[|React\.use|use)[^=]*=?\s*(React\.)?use[A-Z]\w*\(/.test(l));
    expect(hit).toBe(true);
  });
});

describe("results sheet, status bar and default names", () => {
  it("right-aligns number-like result cells but not text", async () => {
    const { isNumericText } = await import("../../components/ResultsView");
    for (const v of ["0.0002", "<0.0001", "-4.306 to 7.29", "11.219 (2, 30)", "12.5%", "1,146.715", "1.2e-5", "−3.4"]) expect(isNumericText(v), v).toBe(true);
    for (const v of ["Yes", "ns", "****", "Balanced", "Wild type vs. Knockout", "Drug A", ""]) expect(isNumericText(v), v).toBe(false);
  });
  it("uses the singular for one item", async () => {
    const { plural } = await import("../../App");
    expect([plural(1, "table"), plural(1, "result"), plural(2, "graph"), plural(0, "layout")].join(" · ")).toBe("1 table · 1 result · 2 graphs · 0 layouts");
  });
  it("names new tables Table N, skipping names in use", async () => {
    const { nextTableName } = await import("../../components/WelcomeModal");
    expect(nextTableName(["Drug × Genotype"])).toBe("Table 2");
    expect(nextTableName(["Table 2"])).toBe("Table 3");
    expect(nextTableName([])).toBe("Table 1");
  });
});

describe("graph parts and defaults", async () => {
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { buildSample, SAMPLES } = await import("../../lib/samples");
  const { runAnalysis } = await import("../../lib/analyses");
  const { GraphView } = await import("../../graph/GraphView");
  const { axisDefaults } = await import("../../lib/styles");
  const { partStyle, partsFor } = await import("../../graph/parts");
  type Spec = import("../../types").GraphSpec;
  const draw = (id: Parameters<typeof buildSample>[0], kind: string, edit: (g: Spec) => void = () => {}, interactive = false) => {
    const p = buildSample(id);
    const g = p.graphs.find((x) => x.kind === kind)!;
    edit(g);
    const t = p.tables.find((x) => x.id === g.tableId)!;
    const results = p.analyses.filter((a) => a.tableId === t.id).map((a) => runAnalysis(a, t));
    return renderToStaticMarkup(React.createElement(GraphView, { graph: g, table: t, results, interactive }));
  };

  it("axis titles are not bold by default", () => {
    expect(axisDefaults("").titleBold).toBe(false);
  });
  it("graph titles are not bold by default either (new graphs and every sample)", () => {
    for (const s of SAMPLES) for (const g of buildSample(s.id).graphs) expect(g.format.titleBold, `${s.id}/${g.name}`).toBe(false);
  });
  it("volcano: the non-significant points can be clicked and recolored", () => {
    const plain = draw("cytokines", "volcano", () => {}, true);
    // the grey points sit in a clickable group of their own
    expect(plain).toMatch(/<g class="sp-hit"[^>]*>(<[^>]+>)*<circle[^>]*fill="#b8bfc7"/);
    const red = draw("cytokines", "volcano", (g) => void (g.format.parts = { volcanoNS: { fill: "#ff00aa", size: 9 }, volcanoGuides: { color: "#123456" }, pointLabels: { count: 2, color: "#00aa00" } }));
    expect(red).toContain('fill="#ff00aa"');
    expect(red).not.toContain('fill="#b8bfc7"');
    expect(red).toContain('stroke="#123456"');
    expect((red.match(/fill="#00aa00"/g) ?? []).length).toBe(2);
    const hidden = draw("cytokines", "volcano", (g) => void (g.format.parts = { volcanoNS: { show: false } }));
    expect(hidden).not.toContain('fill="#b8bfc7"');
  });
  it("stacked bars: segments have no border; one black outline and divider lines are drawn on top", () => {
    const svg = draw("subsets", "stacked100");
    // 4 samples × 5 subsets, each a fill-only rectangle
    const segs = svg.match(/<rect[^>]*fill-opacity="[^"]*" stroke="none"[^>]*>/g) ?? [];
    expect(segs.length).toBe(20);
    expect(svg).toMatch(/<rect[^>]*fill="none"[^>]*stroke="#000000"/);
    const off = draw("subsets", "stacked100", (g) => void (g.format.parts = { stackOutline: { show: false } }));
    expect(off).not.toMatch(/<rect[^>]*fill="none"[^>]*stroke="#000000"/);
  });
  it("part settings: user values win over automatic sizes, which win over part defaults", () => {
    const f = { fontSize: 10, axisThickness: 1, pointSize: 5 };
    expect(partStyle(f, "pointLabels").fontSize).toBe(7.5);
    expect(partStyle({ ...f, parts: { pointLabels: { fontSize: 11 } } }, "pointLabels").fontSize).toBe(11);
    expect(partStyle(f, "refLine", { color: "#bbbbbb" }).color).toBe("#bbbbbb");
    expect(partStyle({ ...f, parts: { refLine: { color: "#ff0000" } } }, "refLine", { color: "#bbbbbb" }).color).toBe("#ff0000");
    expect(partsFor("volcano")).toEqual(["volcanoNS", "volcanoGuides", "pointLabels"]);
  });
});

describe("accessibility: icon-only buttons have a name", () => {
  // A button showing only an icon is announced as "button" by screen readers unless it has
  // a title or aria-label (three delete buttons in the format panels had neither).
  const sources = import.meta.glob("../../components/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  it("every <button> whose only content is an icon has a title or aria-label", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const bad: string[] = [];
    for (const [file, s] of Object.entries(sources)) {
      const re = /<button\b/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s))) {
        let i = m.index + 7;
        let depth = 0;
        for (; i < s.length; i++) {
          const c = s[i];
          if (c === "{") depth++;
          else if (c === "}") depth--;
          else if (c === ">" && depth === 0) break;
        }
        const open = s.slice(m.index, i + 1);
        if (open.endsWith("/>") || /title=|aria-label=|\{\.\.\./.test(open)) continue;
        const body = s.slice(i + 1, s.indexOf("</button>", i));
        if (body.replace(/<[A-Z]\w*[^>]*\/>/g, "").trim() === "") bad.push(`${file}:${s.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("P value label names say what they show", () => {
  // "Exact" sounded like full precision, but it rounds to 2 significant digits (0.8896 → 0.89).
  it("2 significant digits vs 4 decimals", async () => {
    const { bracketLabel } = await import("../../lib/analyses");
    expect(bracketLabel(0.8896, "exact")).toBe("P = 0.89");
    expect(bracketLabel(0.8896, "exact4")).toBe("P = 0.8896");
    const sources = import.meta.glob(["../../components/FormatInspector.tsx", "../../components/FormatPanels.tsx", "../../components/Ribbon.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    for (const [file, s] of Object.entries(sources)) expect(s, file).not.toMatch(/"Exact P|"P = exact"/);
  });
});

describe("layout panel labels", () => {
  // The letter was drawn inside the panel's top-left corner, on top of the y axis of a graph that filled the panel.
  it("each graph is drawn below its panel letter", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { LayoutPage } = await import("../../components/LayoutPage");
    const { buildSample } = await import("../../lib/samples");
    const p = buildSample("figure");
    const l = p.layouts[0];
    const html = renderToStaticMarkup(React.createElement(LayoutPage, { layout: l, project: p, standalone: true }));
    const svgs = [...html.matchAll(/<svg x="([\d.]+)" y="([\d.]+)"/g)].map((m) => ({ x: +m[1], y: +m[2] }));
    const labels = [...html.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="16" font-weight="bold"/g)].map((m) => ({ x: +m[1], y: +m[2] }));
    expect(svgs.length).toBe(6);
    expect(labels.length).toBe(6);
    l.panels.forEach((pn, i) => {
      expect(svgs[i].y).toBeGreaterThanOrEqual(labels[i].y); // the graph starts at or below the letter's baseline
      expect(svgs[i].y - pn.y).toBeLessThanOrEqual(pn.h * 0.4);
    });
  });
  it("without labels the graph fills the panel", async () => {
    const { graphBox } = await import("../../components/LayoutPage");
    const { buildSample } = await import("../../lib/samples");
    const l = { ...buildSample("figure").layouts[0], showLabels: false };
    const pn = l.panels[0];
    expect(graphBox(l, pn)).toEqual({ x: pn.x, y: pn.y, width: pn.w, height: pn.h });
  });
});

describe("new graph defaults", () => {
  it("titles new graphs 'Y axis' and 'X axis' instead of 'Response' and nothing", async () => {
    const { newGraph } = await import("../../lib/factory");
    const g = newGraph(newTable("column", { datasets: 3, rows: 4 }));
    expect(g.format.yAxis.title).toBe("Y axis");
    expect(g.format.xAxis.title).toBe("X axis");
    const grouped = newGraph(newTable("grouped", { datasets: 2, rows: 3 }));
    expect([grouped.format.xAxis.title, grouped.format.yAxis.title]).toEqual(["X axis", "Y axis"]);
  });
  it("keeps titles that come from the data", async () => {
    const { newGraph } = await import("../../lib/factory");
    const xy = newTable("xy", { datasets: 1, rows: 4 });
    expect(newGraph(xy).format.xAxis.title).toBe("X axis"); // the table's X column is still called "X"
    xy.xTitle = "Time (min)";
    expect(newGraph(xy).format.xAxis.title).toBe("Time (min)");
    const km = newGraph(newTable("survival", { datasets: 1, rows: 4 }));
    expect([km.format.xAxis.title, km.format.yAxis.title]).toEqual(["Days elapsed", "Percent survival"]);
  });
  it("draws significance marks as plain lines on new graphs, but keeps the brackets of older files", async () => {
    const { newGraph } = await import("../../lib/factory");
    const { parseProject, serializeProject } = await import("../../lib/io");
    const { buildSample } = await import("../../lib/samples");
    expect(newGraph(newTable("column", { datasets: 2, rows: 4 })).format.bracketStyle.tipLength).toBe(0);
    const p = buildSample("groups");
    // a file saved before bracket styles were stored drew brackets with 5 pt end ticks
    const old = JSON.parse(serializeProject(p));
    for (const g of old.graphs) delete g.format.bracketStyle;
    for (const g of parseProject(JSON.stringify(old)).graphs) expect(g.format.bracketStyle.tipLength).toBe(5);
    // a stored style is kept as it is
    const lines = JSON.parse(serializeProject(p));
    for (const g of lines.graphs) g.format.bracketStyle.tipLength = 0;
    for (const g of parseProject(JSON.stringify(lines)).graphs) expect(g.format.bracketStyle.tipLength).toBe(0);
  });
  it("leaves the tutorials' category graphs without an X axis title", async () => {
    const { buildSample } = await import("../../lib/samples");
    for (const g of buildSample("groups").graphs) expect(g.format.xAxis.title).not.toBe("X axis");
  });
});
