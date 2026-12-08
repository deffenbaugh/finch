/** Layout editor: line ends, hit testing, box selection, handle resizing, new shapes and duplicate. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { boundsOf, hitsPanel, lineEnds, lineFromEnds, panelAt, panelsInBox, polygonPoints, resizeBox, snapAngle } from "../../lib/layoutGeometry";
import { arrange } from "../../components/LayoutView";
import { LayoutContentSvg } from "../../components/LayoutContent";
import { newContent } from "../../lib/dataActions";
import { parseProject, serializeProject } from "../../lib/io";
import type { LayoutPanel, LayoutSpec, Project } from "../../types";

const panel = (id: string, x: number, y: number, w: number, h: number, content?: LayoutPanel["content"]): LayoutPanel => ({ id, graphId: content ? "" : "g", x, y, w, h, content });

describe("line and arrow ends", () => {
  it("round-trips every direction through the panel box", () => {
    const cases: Array<[number, number, number, number]> = [
      [10, 10, 110, 60], // down-right
      [110, 60, 10, 10], // up-left (reversed)
      [10, 60, 110, 10], // up-right (flipped)
      [110, 10, 10, 60], // down-left (flipped, reversed)
    ];
    for (const [x1, y1, x2, y2] of cases) {
      const g = lineFromEnds({ x: x1, y: y1 }, { x: x2, y: y2 });
      const [a, b] = lineEnds(g, g);
      expect([a.x, a.y, b.x, b.y]).toEqual([x1, y1, x2, y2]);
    }
  });
  it("keeps the arrowhead at the end after dragging an end past the other one", () => {
    const g = lineFromEnds({ x: 200, y: 50 }, { x: 100, y: 50 });
    expect(g.reverse).toBe(true);
    expect(lineEnds(g, g)[1]).toEqual({ x: 100, y: 50 });
  });
  it("snaps to 45° steps", () => {
    const p = snapAngle({ x: 0, y: 0 }, { x: 100, y: 8 });
    expect(p.x).toBeCloseTo(Math.hypot(100, 8));
    expect(p.y).toBeCloseTo(0);
  });
});

describe("hit testing and box selection", () => {
  const line: LayoutPanel = panel("ln", 0, 0, 100, 100, newContent("line"));
  const graph = panel("gr", 200, 200, 100, 80);
  it("a diagonal line is hit only near the line itself, not anywhere in its box", () => {
    expect(hitsPanel(line, { x: 50, y: 51 })).toBe(true);
    expect(hitsPanel(line, { x: 90, y: 10 })).toBe(false);
  });
  it("picks the topmost item", () => {
    const top = panel("top", 210, 210, 20, 20, newContent("rect"));
    expect(panelAt([graph, top], { x: 215, y: 215 })?.id).toBe("top");
    expect(panelAt([graph, top], { x: 280, y: 270 })?.id).toBe("gr");
    expect(panelAt([graph, top], { x: 500, y: 500 })).toBeNull();
  });
  it("selects every item the box touches", () => {
    expect(panelsInBox([line, graph], { x: 150, y: 150, w: 60, h: 60 })).toEqual(["gr"]);
    // the box covers part of the line's bounding box but not the line: not selected
    expect(panelsInBox([line, graph], { x: 70, y: 5, w: 20, h: 20 })).toEqual([]);
    // crossing the line selects it
    expect(panelsInBox([line, graph], { x: 40, y: 0, w: 20, h: 100 })).toEqual(["ln"]);
  });
  it("bounds several items", () => {
    expect(boundsOf([line, graph])).toEqual({ x: 0, y: 0, w: 300, h: 280 });
  });
});

describe("resize handles", () => {
  const r = { x: 100, y: 100, w: 200, h: 100 };
  const min = { w: 40, h: 30 };
  it("moves only the dragged edges", () => {
    expect(resizeBox(r, "e", 50, 99, min)).toEqual({ x: 100, y: 100, w: 250, h: 100 });
    expect(resizeBox(r, "nw", -20, -10, min)).toEqual({ x: 80, y: 90, w: 220, h: 110 });
  });
  it("never lets edges cross or the box get too small", () => {
    expect(resizeBox(r, "w", 500, 0, min)).toEqual({ x: 260, y: 100, w: 40, h: 100 });
  });
  it("keeps the proportions with Shift on a corner", () => {
    const q = resizeBox(r, "se", 200, 0, min, true);
    expect(q.w / q.h).toBeCloseTo(2);
    expect(q.w).toBe(400);
  });
});

describe("new layout shapes", () => {
  const project = { tables: [], analyses: [], graphs: [] } as unknown as Project;
  it("draws every shape", () => {
    for (const k of ["roundRect", "triangle", "diamond", "star", "hexagon", "bracket", "brace", "doubleArrow"] as const) {
      const svg = renderToStaticMarkup(React.createElement("svg", null, React.createElement(LayoutContentSvg, { pn: panel("s", 10, 10, 80, 60, newContent(k)), project })));
      expect(svg).toMatch(/<(rect|polygon|path|line)/);
    }
  });
  it("draws fills with their opacity, and never fills open shapes", () => {
    const filled = { ...newContent("star"), fill: "#ff0000", fillOpacity: 0.5 } as LayoutPanel["content"];
    expect(renderToStaticMarkup(React.createElement("svg", null, React.createElement(LayoutContentSvg, { pn: panel("s", 0, 0, 50, 50, filled), project })))).toContain('fill-opacity="0.5"');
    const brace = { ...newContent("brace"), fill: "#ff0000" } as LayoutPanel["content"];
    expect(renderToStaticMarkup(React.createElement("svg", null, React.createElement(LayoutContentSvg, { pn: panel("s", 0, 0, 50, 50, brace), project })))).not.toContain("#ff0000");
  });
  it("star and polygons fill their box", () => {
    const pts = polygonPoints("star", 100, 100);
    expect(Math.min(...pts.map((p) => p.x))).toBeCloseTo(0, 1);
    expect(Math.max(...pts.map((p) => p.x))).toBeCloseTo(100, 1);
    expect(Math.min(...pts.map((p) => p.y))).toBeCloseTo(0, 1);
    expect(Math.max(...pts.map((p) => p.y))).toBeCloseTo(100, 1);
  });
  it("new shapes survive saving and reopening", () => {
    const p = { version: 1, name: "x", tables: [], infos: [], analyses: [], graphs: [], layouts: [] } as unknown as Project;
    const l: LayoutSpec = { id: "L", name: "L", page: "letter", orientation: "portrait", showLabels: true, labelSize: 14, labelFont: "Arial", panels: [panel("s", 1, 2, 3, 4, { ...newContent("hexagon"), fillOpacity: 0.3, reverse: true } as LayoutPanel["content"])] };
    p.layouts.push(l);
    const back = parseProject(serializeProject(p));
    expect(back.layouts[0].panels[0].content).toMatchObject({ kind: "shape", shape: "hexagon", fillOpacity: 0.3, reverse: true });
  });
});

describe("duplicate", () => {
  it("gives the copies the requested ids so they can be selected", () => {
    const l = { panels: [panel("a", 0, 0, 10, 10, newContent("rect"))] } as LayoutSpec;
    arrange(l, ["a"], "duplicate", { w: 612, h: 792 }, ["copy1"]);
    expect(l.panels.map((p) => p.id)).toEqual(["a", "copy1"]);
    expect(l.panels[1]).toMatchObject({ x: 18, y: 18 });
    expect(l.panels[1].content).not.toBe(l.panels[0].content);
  });
});

describe("undo after a drag", () => {
  it("undoes a whole drag in one step, even when the drag pauses", async () => {
    const { useStore, emptyProject } = await import("../../store/project");
    const { vi } = await import("vitest");
    const p = emptyProject();
    p.layouts.push({ id: "L", name: "L", page: "letter", orientation: "portrait", showLabels: true, labelSize: 14, labelFont: "Arial", panels: [panel("s", 0, 0, 10, 10, newContent("rect"))] });
    useStore.getState().load(p);
    vi.useFakeTimers();
    try {
      for (let i = 1; i <= 3; i++) {
        useStore.getState().apply((d) => void (d.layouts[0].panels[0].x = i * 10), "gesture:layout-move-s-1");
        vi.advanceTimersByTime(2000); // a pause longer than the usual merge window
      }
    } finally {
      vi.useRealTimers();
    }
    expect(useStore.getState().project.layouts[0].panels[0].x).toBe(30);
    useStore.getState().undo();
    expect(useStore.getState().project.layouts[0].panels[0].x).toBe(0);
  });
});
