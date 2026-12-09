/** Round-2 glue: page-aware auto-arrange, multi-page export, "apply formatting" keys, the menu, and the two standalone tools. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  tauri: false,
  written: [] as string[],
  savePath: "/out/Fig.svg",
  dir: "/dir",
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => fake.tauri,
  invoke: async (cmd: string, args: { path?: string }) => {
    if (cmd === "write_text_file" || cmd === "write_binary_file") fake.written.push(args.path!);
    return null;
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: async () => fake.savePath,
  open: async () => fake.dir,
  message: async () => "Cancel",
  ask: async () => true,
}));
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};
(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true };

import { useStore } from "../../store/project";
import { buildSample } from "../../lib/samples";
import { autoArrangeLayout, createLayoutWith, exportAllGraphs, exportCurrent, makeUniform, UNIFORM_AXIS_KEYS, UNIFORM_FORMAT_KEYS, UNIFORM_NOT_COPIED } from "../../lib/actions";
import { arrangeLayoutPages, newContent, pageFileName, pageSiblingPath } from "../../lib/dataActions";
import { AXIS_EXTRA_DEFAULTS, FORMAT_EXTRA_DEFAULTS, migrateGraph } from "../../lib/styles";
import { pageCount, pageSize, panelsOnPage, setShownLayoutPage, shownLayoutPage } from "../../components/LayoutPage";
import { panelHeading, panelDescription } from "../../components/FormatInspector";
import { menuOwnsShortcut } from "../../App";
import { correctPValueList, DEFAULT_POWER_SPEC, parsePValueList, powerCurve, powerInputProblems, pValueRowsTsv, solvePower, type PowerSpec } from "../../lib/tools";
import { uid } from "../../lib/ids";
import type { LayoutPanel } from "../../types";

beforeEach(() => {
  fake.tauri = false;
  fake.written = [];
});

/** A project with n copies of the first graph and a layout holding them all. */
function layoutProject(n: number) {
  const p = buildSample("groups");
  const g0 = p.graphs[0];
  for (let i = 1; i < n; i++) p.graphs.push({ ...structuredClone(g0), id: "g" + i, name: `Graph ${i}` });
  useStore.getState().load(p);
  createLayoutWith(useStore.getState().project.graphs.map((g) => g.id));
  const l = useStore.getState().project.layouts[useStore.getState().project.layouts.length - 1];
  return l.id;
}
const layoutOf = (id: string) => useStore.getState().project.layouts.find((l) => l.id === id)!;

// ---------------------------------------------------------------- 1. auto-arrange

describe("auto-arrange is page-aware (one implementation)", () => {
  it("spills 8 graphs onto 2 pages, keeps them on the page, and takes table panels along", () => {
    const id = layoutProject(8);
    expect(arrangeLayoutPages).toBe(autoArrangeLayout);
    const l = layoutOf(id);
    expect(pageCount(l)).toBe(2);
    expect(panelsOnPage(l, 0)).toHaveLength(6);
    const { w, h } = pageSize(l);
    for (const pn of l.panels) {
      expect(pn.x + pn.w).toBeLessThanOrEqual(w);
      expect(pn.y + pn.h).toBeLessThanOrEqual(h);
    }
    // a data-table panel and a text box: the table is arranged, the text stays where it is
    const tableId = useStore.getState().project.tables[0].id;
    useStore.getState().apply((d) => {
      const ll = d.layouts.find((x) => x.id === id)!;
      ll.panels.push({ id: "tbl", graphId: "", x: 900, y: 900, w: 10, h: 10, page: 5, content: newContent("table", tableId) });
      ll.panels.push({ id: "txt", graphId: "", x: 7, y: 8, w: 50, h: 20, page: 0, content: newContent("text") });
    });
    autoArrangeLayout(id);
    const l2 = layoutOf(id);
    const tbl = l2.panels.find((p) => p.id === "tbl")!;
    expect(tbl.x).toBeLessThan(w);
    expect(tbl.page).toBeLessThan(pageCount(l2));
    expect(l2.panels.find((p) => p.id === "txt")).toMatchObject({ x: 7, y: 8, page: 0 });
    expect(pageCount(l2)).toBe(3); // 9 graph / table panels at 4 per page (tables present)
  });

  it("uses the graphs' drawn shape for the panels", () => {
    const id = layoutProject(2);
    useStore.getState().apply((d) => d.graphs.forEach((g) => ((g.format.width = 400), (g.format.height = 120), (g.format.showLegend = false))));
    autoArrangeLayout(id);
    const pn = layoutOf(id).panels[0];
    expect(pn.h / pn.w).toBeLessThan(0.6);
  });
});

describe("layout inspector describes every kind of panel", () => {
  it("graphs, tables, results, text and shapes", () => {
    const id = layoutProject(2);
    const p = useStore.getState().project;
    const l = layoutOf(id);
    const t = p.tables[0];
    const graphPanel = l.panels[1];
    expect(panelHeading(l, graphPanel)).toBe("Selected graph (B)");
    expect(panelDescription(p, graphPanel)).toBe(p.graphs[1].name);
    const mk = (content: LayoutPanel["content"]): LayoutPanel => ({ id: uid("pn"), graphId: "", x: 0, y: 0, w: 1, h: 1, content });
    expect(panelHeading(l, mk(newContent("table", t.id)))).toBe("Selected data table");
    expect(panelDescription(p, mk(newContent("table", t.id)))).toBe(`Data table: ${t.name}`);
    expect(panelDescription(p, mk(newContent("results", "nope")))).toBe("Results: none chosen");
    const txt = mk({ ...newContent("text"), text: "Figure 1\nmain result" } as LayoutPanel["content"]);
    expect(panelHeading(l, txt)).toBe("Selected text box");
    expect(panelDescription(p, txt)).toBe("Text: “Figure 1 main result”");
    expect(panelHeading(l, mk(newContent("arrow")))).toBe("Selected arrow");
    expect(panelDescription(p, mk(newContent("rect")))).toBe("Rectangle, 1.25 pt");
  });
});

// ---------------------------------------------------------------- 2. multi-page export

describe("multi-page export", () => {
  it("names the pages Fig, Fig-p2, Fig-p3", () => {
    expect([0, 1, 2].map((i) => pageFileName("Fig", i, "png"))).toEqual(["Fig.png", "Fig-p2.png", "Fig-p3.png"]);
    expect(pageSiblingPath("/a.b/Fig.png", 1)).toBe("/a.b/Fig-p2.png");
    expect(pageSiblingPath("/a.b/Fig", 2)).toBe("/a.b/Fig-p3");
    expect(pageSiblingPath("/x/Fig.svg", 0)).toBe("/x/Fig.svg");
  });

  it("exporting a 2-page layout as SVG writes one file per page", async () => {
    const id = layoutProject(8);
    fake.tauri = true;
    useStore.getState().select({ type: "layout", id });
    await exportCurrent("svg");
    expect(fake.written).toEqual(["/out/Fig.svg", "/out/Fig-p2.svg"]);
  }, 60000);

  it("export all writes every graph and every layout page", async () => {
    layoutProject(7);
    const nGraphs = useStore.getState().project.graphs.length;
    fake.tauri = true;
    await exportAllGraphs("svg");
    const layoutName = useStore.getState().project.layouts[0].name;
    expect(fake.written).toContain(`/dir/${layoutName}.svg`);
    expect(fake.written).toContain(`/dir/${layoutName}-p2.svg`);
    expect(fake.written.filter((f) => !f.includes(layoutName))).toHaveLength(nGraphs);
  }, 60000);

  it("copy uses the page shown on screen", () => {
    const id = layoutProject(8);
    const l = layoutOf(id);
    expect(shownLayoutPage(l)).toBe(0);
    setShownLayoutPage(id, 1);
    expect(shownLayoutPage(l)).toBe(1);
    setShownLayoutPage(id, 9); // a removed page: back within the layout
    expect(shownLayoutPage(l)).toBe(1);
  });
});

// ---------------------------------------------------------------- 3. apply formatting to other graphs

describe("apply formatting copies the round-1 keys", () => {
  it("every graph and axis setting is either copied by some part or deliberately left out", () => {
    const g = migrateGraph(structuredClone(buildSample("groups").graphs[0]));
    const copied = new Set<string>(Object.values(UNIFORM_FORMAT_KEYS).flat());
    const notCopied = new Set<string>(UNIFORM_NOT_COPIED);
    for (const k of [...Object.keys(g.format), ...Object.keys(FORMAT_EXTRA_DEFAULTS)]) expect(copied.has(k) || notCopied.has(k), k).toBe(true);
    const axisCopied = new Set<string>([...UNIFORM_AXIS_KEYS.text, ...UNIFORM_AXIS_KEYS.range, ...UNIFORM_AXIS_KEYS.axisStyle, "title", "refLines"]);
    for (const k of [...Object.keys(g.format.yAxis), ...Object.keys(AXIS_EXTRA_DEFAULTS)]) expect(axisCopied.has(k), k).toBe(true);
  });

  it("copies symlog / log / date settings and the right-hand Y axis", () => {
    useStore.getState().load(buildSample("twoWay"));
    const [a, b] = useStore.getState().project.graphs.length > 1 ? useStore.getState().project.graphs : [useStore.getState().project.graphs[0], useStore.getState().project.graphs[0]];
    let bId = b.id;
    if (a.id === b.id) {
      bId = "copy";
      useStore.getState().apply((d) => void d.graphs.push({ ...structuredClone(d.graphs[0]), id: "copy" }));
    }
    useStore.getState().apply((d) => {
      const f = d.graphs.find((x) => x.id === a.id)!.format;
      Object.assign(f.yAxis, { scale: "symlog", symlogConstant: 10, logNonPositive: "clip" });
      Object.assign(f.xAxis, { dateFormat: "ymd", dateBase: "unix", numberFormat: "date" });
      f.y2Axis = { ...f.yAxis, min: 3, max: 33, auto: false, labelFontSize: 15, title: "Right" };
      f.kmCensorStyle = "tick";
      f.heatDecimals = 2;
    });
    makeUniform(a.id, [bId], ["yRange", "axisStyle", "text", "data"]);
    const f = useStore.getState().project.graphs.find((x) => x.id === bId)!.format;
    expect(f.yAxis.symlogConstant).toBe(10);
    expect(f.yAxis.logNonPositive).toBe("clip");
    expect(f.xAxis.dateFormat).toBe("ymd");
    expect(f.xAxis.dateBase).toBe("unix");
    expect(f.y2Axis).toMatchObject({ min: 3, max: 33, auto: false, labelFontSize: 15 });
    expect(f.kmCensorStyle).toBe("tick");
    expect(f.heatDecimals).toBe(2);
  });
});

// ---------------------------------------------------------------- 4. native menu

describe("native menu", () => {
  const src = import.meta.glob(["../../../src-tauri/src/lib.rs", "../../lib/commands.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const rs = src["../../../src-tauri/src/lib.rs"];
  const cmds = src["../../lib/commands.ts"];
  const rows = [...rs.matchAll(/item\(app, "([a-z_]+)", "[^"]*", "([^"]*)"\)/g), ...rs.matchAll(/\("([a-z_]+)", "[^"]*", "([^"]*)"\)/g)].map((m) => ({ id: m[1], accel: m[2] }));

  it("has the new items, each handled by runCommand", () => {
    for (const id of ["find_replace", "fill_down", "fill_right", "import", "import_quick", "export_options", "export_workbook", "revert", "tool_power", "tool_pvalues", "tool_methods", "tool_guide", "tool_history", "reuse_project"]) {
      expect(rows.some((r) => r.id === id), id).toBe(true);
      expect(cmds.includes(`case "${id}"`), id).toBe(true);
    }
    expect(rs).toMatch(/&tools_menu/);
  });

  it("no shortcut is used twice, and ⌘F belongs to the menu in the desktop app", () => {
    const accels = rows.map((r) => r.accel).filter(Boolean);
    expect(new Set(accels).size).toBe(accels.length);
    expect(rows.find((r) => r.id === "find_replace")?.accel).toBe("CmdOrCtrl+F");
    expect(menuOwnsShortcut("f", true)).toBe(true);
    expect(menuOwnsShortcut("f", false)).toBe(false);
    // ⌘R stays with the data grid (fill right): no menu item claims it
    expect(accels).not.toContain("CmdOrCtrl+R");
  });
});

// ---------------------------------------------------------------- 5. power and sample size

const spec = (p: Partial<PowerSpec>): PowerSpec => ({ ...DEFAULT_POWER_SPEC, ...p });

describe("power and sample size tool", () => {
  it("unpaired t: power for n = 12 and a difference of 1.5 SD", () => {
    const r = solvePower(spec({ design: "unpaired", solveFor: "power", n: 12, effect: 1.5 }));
    // R: power.t.test(n=12, delta=1.5, sd=1)$power  → 0.939388542459
    expect(r.power).toBeCloseTo(0.939388542459, 6);
    expect(r.sentence).toBe("With 12 subjects per group, a difference of 1.5 SD would be detected with 93.9% power at alpha = 0.05 (two-sided).");
  });

  it("unpaired t: n for 80% power", () => {
    const r = solvePower(spec({ design: "unpaired", solveFor: "n", effect: 1.5, power: 0.8 }));
    // R: power.t.test(delta=1.5, sd=1, power=0.8, tol=1e-12)$n  → 8.06030909053
    expect(r.n).toBeCloseTo(8.06030909053, 6);
    expect(r.nCeiling).toBe(9);
    expect(r.total).toBe(18);
    expect(r.sentence).toBe("With 9 subjects per group (18 in total), a difference of 1.5 SD would be detected with at least 80% power at alpha = 0.05 (two-sided).");
  });

  it("paired t: detectable difference; one-sample one-sided power with SD 2", () => {
    // R: power.t.test(n=12, power=0.8, type="paired", tol=1e-12)$delta  → 0.888655145415
    expect(solvePower(spec({ design: "paired", solveFor: "effect", n: 12, power: 0.8 })).effect).toBeCloseTo(0.888655145415, 8);
    // R: power.t.test(n=10, delta=3, sd=2, type="one.sample", alternative="one.sided")$power  → 0.99661525567
    const r = solvePower(spec({ design: "oneSample", solveFor: "power", n: 10, effect: 3, sd: 2, tails: "one" }));
    expect(r.power).toBeCloseTo(0.99661525567, 6);
    expect(r.sentence).toContain("a difference from the hypothetical value of 3 (1.5 SD)");
    expect(r.sentence).toContain("(one-sided)");
  });

  it("ANOVA, two proportions, correlation, log-rank: sample sizes", () => {
    // R: f <- function(n) power.anova.test(groups=3, n=n, between.var=0.25, within.var=1)$power - 0.8
    //    uniroot(f, c(2, 100), tol=1e-12)$root  → 20.3020502424
    const a = solvePower(spec({ design: "anova", solveFor: "n", groups: 3, effect: 0.5, sd: 1, power: 0.8 }));
    expect(a.n).toBeCloseTo(20.3020502424, 6);
    expect(a.total).toBe(63);
    expect(a.sentence).toMatch(/^With 21 subjects per group in 3 groups \(63 in total\), group means with an SD of 0\.5 \(Cohen's f = 0\.408\)/);
    // R: power.prop.test(p1=0.3, p2=0.5, power=0.8, tol=1e-12)$n  → 92.9988448275
    const pr = solvePower(spec({ design: "proportions", solveFor: "n", p1: 0.3, effect: 0.5 }));
    expect(pr.n).toBeCloseTo(92.9988448275, 6);
    expect(pr.sentence).toContain("proportions of 30% vs. 50%");
    // R: ((qnorm(.975)+qnorm(.8))/atanh(.3))^2+3  → 84.9278111158
    expect(solvePower(spec({ design: "correlation", solveFor: "n", effect: 0.3 })).n).toBeCloseTo(84.9278111158, 6);
    // R: (qnorm(.975)+qnorm(.8))^2/(.25*log(1.8)^2)  → 90.8716069085
    const lr = solvePower(spec({ design: "logrank", solveFor: "n", effect: 1.8, eventProbability: 0.5 }));
    expect(lr.n).toBeCloseTo(90.8716069085, 6);
    expect(lr.total).toBe(182);
    expect(lr.sentence).toContain("With 91 events (about 182 subjects, if 50% have an event), a hazard ratio of 1.8");
  });

  it("explains impossible input instead of failing, and draws a rising curve through the answer", () => {
    expect(powerInputProblems(spec({ solveFor: "n", power: 0.01 }))[0]).toMatch(/Power must be above alpha/);
    expect(() => solvePower(spec({ design: "correlation", solveFor: "power", effect: 1.2 }))).toThrow(/between −1 and 1/);
    const s = spec({ design: "unpaired", solveFor: "n", effect: 1.5 });
    const r = solvePower(s);
    const pts = powerCurve(s, r.effect, r.nCeiling);
    expect(pts[0].n).toBe(2);
    expect(pts[pts.length - 1].n).toBeGreaterThanOrEqual(18);
    for (let i = 1; i < pts.length; i++) expect(pts[i].power).toBeGreaterThanOrEqual(pts[i - 1].power - 1e-12);
  });
});

// ---------------------------------------------------------------- 6. correcting a list of P values

describe("correct a list of P values", () => {
  it("reads plain values, names with tabs, commas or spaces, and flags bad lines", () => {
    const e = parsePValueList("0.01\nGene A\t0.02\n\nGene B, 0.03\nIL 6 <0.04\n0.2\nfoo\n1.5");
    expect(e.map((x) => x.name)).toEqual(["P1", "Gene A", "Gene B", "IL 6", "P5", "Line 6", "Line 7"]);
    expect(e.slice(0, 5).map((x) => x.p)).toEqual([0.01, 0.02, 0.03, 0.04, 0.2]);
    expect(e[5].problem).toMatch(/not a number/);
    expect(e[6].problem).toMatch(/not between 0 and 1/);
  });

  it("matches R p.adjust and leaves bad lines out of the family", () => {
    const e = parsePValueList("0.01\n0.02\nx\n0.03\n0.04\n0.2");
    // R: p.adjust(c(0.01,0.02,0.03,0.04,0.2), "holm")  → 0.05 0.08 0.09 0.09 0.20
    const holm = correctPValueList(e, "holm", 0.05);
    expect(holm.result.m).toBe(5);
    const adj = holm.rows.filter((r) => !r.problem).map((r) => r.adjusted);
    [0.05, 0.08, 0.09, 0.09, 0.2].forEach((v, i) => expect(adj[i]).toBeCloseTo(v, 12));
    expect(holm.rows.filter((r) => r.discovery)).toHaveLength(0); // 0.05 is not < 0.05
    // R: p.adjust(c(0.01,0.02,0.03,0.04,0.2), "BH")  → 0.05 0.05 0.05 0.05 0.20
    const bh = correctPValueList(e, "bh", 0.05);
    expect(bh.rows.filter((r) => r.discovery).map((r) => r.p)).toEqual([0.01, 0.02, 0.03, 0.04]);
    const tsv = pValueRowsTsv(bh.rows, "bh").split("\n");
    expect(tsv[0]).toBe("Name\tP value\tq value\tDiscovery");
    expect(tsv[1]).toBe("P1\t0.01\t0.05\tYes");
    expect(tsv[3]).toMatch(/^Line 3\t\t\t“x” is not a number$/);
  });
});

describe("tool dialogs render", () => {
  it("power and P-value dialogs draw without a data table", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { PowerDialog } = await import("../../components/PowerDialog");
    const { PValueTool } = await import("../../components/PValueTool");
    const power = renderToStaticMarkup(React.createElement(PowerDialog, { onClose: () => {} }));
    expect(power).toContain("Power and sample size");
    // default question: n for 80% power, difference 1 SD. R: ceiling(power.t.test(delta=1, power=0.8)$n)  → 17
    expect(power).toContain("With 17 subjects per group (34 in total), a difference of 1 SD would be detected with at least 80% power");
    expect(power).toContain("<path");
    expect(renderToStaticMarkup(React.createElement(PValueTool, { onClose: () => {} }))).toContain("Type or paste P values");
  });
});
