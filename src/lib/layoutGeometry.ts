/**
 * Geometry of layout items: line end points, hit testing, box selection and resizing by handles.
 * Pure functions (no UI), shared by the layout view and its tests. All values are in points.
 */
import type { LayoutContent, LayoutPanel, LayoutShapeKind } from "../types";

export interface Pt {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Shapes drawn as a single segment between two end points. */
export const LINEAR_SHAPES: LayoutShapeKind[] = ["line", "arrow", "doubleArrow"];
/** Closed shapes that can be filled. */
export const CLOSED_SHAPES: LayoutShapeKind[] = ["rect", "roundRect", "ellipse", "triangle", "diamond", "star", "hexagon"];

export const SHAPE_LABEL: Record<LayoutShapeKind, string> = {
  line: "Line",
  arrow: "Arrow",
  doubleArrow: "Double arrow",
  rect: "Rectangle",
  roundRect: "Rounded rectangle",
  ellipse: "Ellipse",
  triangle: "Triangle",
  diamond: "Diamond",
  star: "Star",
  hexagon: "Hexagon",
  bracket: "Bracket",
  brace: "Curly brace",
};

export const isLinear = (c: LayoutContent | undefined): c is Extract<LayoutContent, { kind: "shape" }> => c?.kind === "shape" && LINEAR_SHAPES.includes(c.shape);

/** Start and end point of a line or arrow panel (the arrowhead is at the end). */
export function lineEnds(pn: Pick<LayoutPanel, "x" | "y" | "w" | "h">, c: { flip?: boolean; reverse?: boolean }): [Pt, Pt] {
  const a = c.flip ? { x: pn.x, y: pn.y + pn.h } : { x: pn.x, y: pn.y };
  const b = c.flip ? { x: pn.x + pn.w, y: pn.y } : { x: pn.x + pn.w, y: pn.y + pn.h };
  return c.reverse ? [b, a] : [a, b];
}

/** Panel box and direction flags of a line running from `p1` to `p2`. */
export function lineFromEnds(p1: Pt, p2: Pt): { x: number; y: number; w: number; h: number; flip: boolean; reverse: boolean } {
  const r = (v: number) => Math.round(v * 10) / 10;
  const x = Math.min(p1.x, p2.x);
  const y = Math.min(p1.y, p2.y);
  const w = Math.max(0.01, r(Math.abs(p2.x - p1.x)));
  const h = Math.max(0.01, r(Math.abs(p2.y - p1.y)));
  const flip = (p2.x - p1.x) * (p2.y - p1.y) < 0;
  const box = { x: r(x), y: r(y), w, h };
  const [a, b] = lineEnds(box, { flip });
  const reverse = Math.hypot(p1.x - a.x, p1.y - a.y) > Math.hypot(p1.x - b.x, p1.y - b.y);
  return { ...box, flip, reverse };
}

/** Snap a line's end point to the nearest 45° direction from its other end (Shift while dragging). */
export function snapAngle(from: Pt, to: Pt): Pt {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  const a = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + len * Math.cos(a), y: from.y + len * Math.sin(a) };
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** True when point `p` is on the panel: within `tol` of a line, or inside the box of anything else. */
export function hitsPanel(pn: LayoutPanel, p: Pt, tol = 4): boolean {
  const pad = pn.content?.kind === "shape" ? tol : 0;
  if (isLinear(pn.content)) {
    const [a, b] = lineEnds(pn, pn.content);
    return distToSegment(p, a, b) <= tol + pn.content.width / 2;
  }
  return p.x >= pn.x - pad && p.x <= pn.x + pn.w + pad && p.y >= pn.y - pad && p.y <= pn.y + pn.h + pad;
}

/** Topmost panel under the point (later panels are drawn on top), or null. */
export function panelAt(panels: LayoutPanel[], p: Pt, tol = 4): LayoutPanel | null {
  for (let i = panels.length - 1; i >= 0; i--) if (hitsPanel(panels[i], p, tol)) return panels[i];
  return null;
}

/** Rectangle spanned by two points. */
export function rectFrom(a: Pt, b: Pt): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

/** Ids of panels touched by a selection box (a line counts only when the box touches the line itself). */
export function panelsInBox(panels: LayoutPanel[], box: Rect): string[] {
  const inside = (p: Pt) => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
  return panels
    .filter((pn) => {
      if (isLinear(pn.content)) {
        const [a, b] = lineEnds(pn, pn.content);
        if (inside(a) || inside(b)) return true;
        const c = [
          { x: box.x, y: box.y },
          { x: box.x + box.w, y: box.y },
          { x: box.x + box.w, y: box.y + box.h },
          { x: box.x, y: box.y + box.h },
        ];
        return c.some((p, i) => segmentsCross(a, b, p, c[(i + 1) % 4]));
      }
      return pn.x <= box.x + box.w && pn.x + pn.w >= box.x && pn.y <= box.y + box.h && pn.y + pn.h >= box.y;
    })
    .map((pn) => pn.id);
}

/** Bounding box around several panels. */
export function boundsOf(panels: Rect[]): Rect | null {
  if (!panels.length) return null;
  const x = Math.min(...panels.map((p) => p.x));
  const y = Math.min(...panels.map((p) => p.y));
  return { x, y, w: Math.max(...panels.map((p) => p.x + p.w)) - x, h: Math.max(...panels.map((p) => p.y + p.h)) - y };
}

/** A resize handle: which edges it moves ("n", "se", "w"…). */
export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/**
 * The box after dragging handle `h` by (dx, dy). Edges never cross; the box keeps at least `min` points.
 * With `keepRatio`, a corner handle keeps the starting width:height ratio.
 */
export function resizeBox(start: Rect, h: Handle, dx: number, dy: number, min: { w: number; h: number }, keepRatio = false): Rect {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (h.includes("w")) left = Math.min(right - min.w, left + dx);
  if (h.includes("e")) right = Math.max(left + min.w, right + dx);
  if (h.includes("n")) top = Math.min(bottom - min.h, top + dy);
  if (h.includes("s")) bottom = Math.max(top + min.h, bottom + dy);
  if (keepRatio && h.length === 2 && start.w > 0 && start.h > 0) {
    const ratio = start.w / start.h;
    const w = right - left;
    const hh = bottom - top;
    // follow whichever edge moved further, relative to the size
    if (w / start.w > hh / start.h) {
      const nh = w / ratio;
      if (h.includes("n")) top = bottom - nh;
      else bottom = top + nh;
    } else {
      const nw = hh * ratio;
      if (h.includes("w")) left = right - nw;
      else right = left + nw;
    }
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Smallest size of an item: graphs and tables stay readable, shapes may be thin. */
export function minSize(c: LayoutContent | undefined): { w: number; h: number } {
  if (c?.kind === "shape") return { w: 2, h: 2 };
  if (c?.kind === "text") return { w: 20, h: 12 };
  return { w: 40, h: 30 };
}

/** Outline points (relative to the panel's top-left) of polygon shapes. */
export function polygonPoints(shape: LayoutShapeKind, w: number, h: number, flip = false): Pt[] {
  let pts: Pt[];
  if (shape === "triangle")
    pts = [
      { x: w / 2, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];
  else if (shape === "diamond")
    pts = [
      { x: w / 2, y: 0 },
      { x: w, y: h / 2 },
      { x: w / 2, y: h },
      { x: 0, y: h / 2 },
    ];
  else if (shape === "hexagon")
    pts = [
      { x: w * 0.25, y: 0 },
      { x: w * 0.75, y: 0 },
      { x: w, y: h / 2 },
      { x: w * 0.75, y: h },
      { x: w * 0.25, y: h },
      { x: 0, y: h / 2 },
    ];
  else if (shape === "star") {
    pts = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 0.4 : 1;
      // the outer points span x ∈ [-0.951, 0.951] and y ∈ [-1, 0.809] of the unit circle: stretch them to fill the box
      pts.push({ x: w / 2 + ((w / 2) * r * Math.cos(a)) / 0.9511, y: (h * (r * Math.sin(a) + 1)) / 1.809 });
    }
  } else
    pts = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];
  return flip ? pts.map((p) => ({ x: p.x, y: h - p.y })) : pts;
}
