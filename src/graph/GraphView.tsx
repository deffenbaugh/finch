import React from "react";
import { area as d3area, line as d3line } from "d3-shape";
import type { Annotation, AxisFormat, BracketStyle, DataTable, FillPattern, GraphFormat, GraphKind, GraphShape, GraphSpec, ShapeKind, SymbolShape } from "../types";
import { correlationMatrix } from "../stats/multivar";
import type { ResultSheet } from "../lib/analyses";
import { darken, hexToRgb, lighten, paletteColor, rgbToHex } from "../lib/palettes";
import { rocCurve } from "../stats/coxroc";
import { liveBracketLabel, multipleTTestRows } from "../lib/analyses";
import { clean, mean as meanOf } from "../stats/descriptive";
import { histogram, qqPoints } from "../stats/extras";
import { summarize, summaryFromValues, usedRows, xyPoints, survivalSubjects, contingencyMatrix, columnValues, isSummaryMode, nestedSubjects, type Summary } from "../lib/tableData";
import { kaplanMeier } from "../stats/survival";
import type { SurvivalSubject } from "../stats/survival";
import { sd as sdOf, sortedCopy, percentile } from "../stats/descriptive";
import { hasCategoryAxis, HORIZONTAL_KINDS, letter } from "../lib/factory";
import { graphTable } from "../lib/graphVars";
import { autoAxisTitleSize, autoGraphTitleSize, axisDefaults, dashArray, DEFAULT_BRACKET_STYLE, resolveStyle, type ResolvedStyle } from "../lib/styles";
import { RichText, measureRich, plainLength } from "./RichText";
import { buildAxis, formatTick, isLogScale, valueLabel, type AxisMap } from "./scales";
import { blandAltman, bubbleDiameter, bubbleRows, ecdfSteps, estimationStats, floatingExtent, type EstimationStats } from "./plotData";
import { forestData, forestLabel, type ForestData } from "./forest";
import { feColorMatrixValues, type VisionMode } from "./colorVision";
import { scaleLinear } from "d3-scale";
import { partStyle, type GraphPartId, type PartStyle } from "./parts";

// ------------------------------------------------------------------ element references

export type DatasetPart = "symbols" | "bar" | "error" | "line" | "fit" | "band" | "center";
export type ElementRef =
  | { type: "dataset"; ds: number; part: DatasetPart }
  | { type: "axis"; axis: "x" | "y" | "y2" }
  | { type: "axisTitle"; axis: "x" | "y" | "y2" }
  | { type: "title" }
  | { type: "legend" }
  | { type: "bracket"; id: string }
  | { type: "annotation"; id: string }
  | { type: "shape"; id: string }
  | { type: "part"; part: GraphPartId }
  | { type: "plot" };

export function sameRef(a: ElementRef | null | undefined, b: ElementRef | null | undefined): boolean {
  if (!a || !b || a.type !== b.type) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface GraphViewProps {
  graph: GraphSpec;
  table: DataTable;
  results: ResultSheet[];
  interactive?: boolean;
  selected?: ElementRef | null;
  onSelect?: (ref: ElementRef | null) => void;
  onBracketDrag?: (id: string, dy: number) => void;
  onAnnotationMove?: (id: string, x: number, y: number) => void;
  onLegendMove?: (dx: number, dy: number) => void;
  onResize?: (width: number, height: number) => void;
  /** Double-click on a text element (title, axis title, annotation). */
  onEditText?: (ref: ElementRef) => void;
  /** Unique suffix for clip-path ids when several copies are rendered. */
  idSuffix?: string;
  /** Render as nested <svg> at the given position (layouts). */
  nested?: { x: number; y: number; width: number; height: number };
  /** Display magnification (does not change the exported size). */
  zoom?: number;
  /** When set, click-and-drag on the graph draws a new shape of this kind. */
  drawTool?: ShapeKind | null;
  onDrawShape?: (kind: ShapeKind, x1: number, y1: number, x2: number, y2: number) => void;
  onShapeChange?: (id: string, patch: Partial<GraphShape>) => void;
  /** Right-click on the graph: client position and the point in plot coordinates. */
  onContextMenu?: (clientX: number, clientY: number, plotX: number, plotY: number) => void;
  /** Preview the graph as seen with a colour-vision deficiency, or in grayscale (editor only; never exported). */
  vision?: VisionMode | null;
}

// ------------------------------------------------------------------ primitives

interface SymProps {
  shape: SymbolShape;
  x: number;
  y: number;
  size: number;
  fill: string;
  stroke: string;
  sw: number;
}

/** Set inside the rotated data of a horizontal graph: symbols turn back so triangles still point up. */
const SymTurn = React.createContext(0);

function Sym(props: SymProps) {
  const turn = React.useContext(SymTurn);
  if (!turn || props.shape === "circle" || props.shape === "none") return <SymShape {...props} />;
  return (
    <g transform={`rotate(${turn} ${props.x} ${props.y})`}>
      <SymShape {...props} />
    </g>
  );
}

function SymShape({ shape, x, y, size, fill, stroke, sw }: SymProps) {
  const r = size / 2;
  const common = { fill, stroke, strokeWidth: sw };
  switch (shape) {
    case "none":
      return null;
    case "square":
      return <rect x={x - r * 0.9} y={y - r * 0.9} width={r * 1.8} height={r * 1.8} {...common} />;
    case "triangle":
      return <path d={`M${x},${y - r * 1.1}L${x + r},${y + r * 0.7}L${x - r},${y + r * 0.7}Z`} {...common} />;
    case "triangleDown":
      return <path d={`M${x},${y + r * 1.1}L${x + r},${y - r * 0.7}L${x - r},${y - r * 0.7}Z`} {...common} />;
    case "diamond":
      return <path d={`M${x},${y - r * 1.2}L${x + r},${y}L${x},${y + r * 1.2}L${x - r},${y}Z`} {...common} />;
    case "hexagon": {
      const pts = Array.from({ length: 6 }, (_, i) => {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        return `${(x + r * 1.05 * Math.cos(a)).toFixed(2)},${(y + r * 1.05 * Math.sin(a)).toFixed(2)}`;
      });
      return <path d={`M${pts.join("L")}Z`} {...common} />;
    }
    case "star": {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const rr = i % 2 === 0 ? r * 1.25 : r * 0.55;
        return `${(x + rr * Math.cos(a)).toFixed(2)},${(y + rr * Math.sin(a)).toFixed(2)}`;
      });
      return <path d={`M${pts.join("L")}Z`} {...common} />;
    }
    case "plus":
    case "cross": {
      const c = fill === "none" ? stroke : fill;
      const w = Math.max(1, size / 5);
      const d = shape === "plus" ? `M${x - r},${y}H${x + r}M${x},${y - r}V${y + r}` : `M${x - r * 0.8},${y - r * 0.8}L${x + r * 0.8},${y + r * 0.8}M${x + r * 0.8},${y - r * 0.8}L${x - r * 0.8},${y + r * 0.8}`;
      return <path d={d} fill="none" stroke={c} strokeWidth={w} />;
    }
    default:
      return <circle cx={x} cy={y} r={r} {...common} />;
  }
}

function PatternDef({ id, pattern, bg, fg, width }: { id: string; pattern: FillPattern; bg: string; fg: string; width: number }) {
  const s = 6;
  const sw = Math.max(0.6, width * 0.7);
  const rot = pattern === "hatch" || pattern === "crosshatch" ? 45 : pattern === "backhatch" ? -45 : 0;
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width={s} height={s} patternTransform={rot ? `rotate(${rot})` : undefined}>
      <rect x={0} y={0} width={s} height={s} fill={bg} />
      {(pattern === "hatch" || pattern === "backhatch" || pattern === "crosshatch" || pattern === "vertical") && <line x1={s / 2} x2={s / 2} y1={0} y2={s} stroke={fg} strokeWidth={sw} />}
      {(pattern === "crosshatch" || pattern === "horizontal") && <line x1={0} x2={s} y1={s / 2} y2={s / 2} stroke={fg} strokeWidth={sw} />}
      {pattern === "dots" && <circle cx={s / 2} cy={s / 2} r={Math.max(0.8, sw)} fill={fg} />}
    </pattern>
  );
}

/** Deterministic pseudo-random in [0, 1) from an integer. */
function hash01(i: number): number {
  let x = (Math.round(i) + 1) * 2654435761;
  x ^= x >>> 13;
  x = Math.imul(x, 1274126177);
  x ^= x >>> 16;
  return ((x >>> 0) % 10000) / 10000;
}

/** Horizontal offsets for points: jitter, aligned (beeswarm-like) or centered. */
function pointOffsets(ysPx: number[], width: number, size: number, layout: GraphFormat["pointLayout"], seed: number): number[] {
  if (layout === "center") return ysPx.map(() => 0);
  if (layout === "jitter") return ysPx.map((_, i) => (hash01(i + seed * 97) - 0.5) * width * 0.6);
  const order = ysPx.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(ysPx.length).fill(0);
  const bin = size * 1.05;
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] - order[i][0] < bin) j++;
    const n = j - i + 1;
    const maxW = width * 0.45;
    const step = Math.min(size * 1.1, n > 1 ? (2 * maxW) / (n - 1) : 0);
    for (let k = 0; k < n; k++) out[order[i + k][1]] = (k - (n - 1) / 2) * step;
    i = j + 1;
  }
  return out;
}

function errorExtent(s: Summary, mode: GraphFormat["errorBar"]): { center: number; lo: number; hi: number } {
  const r = rawErrorExtent(s, mode);
  // e.g. median/IQR requested for data entered as mean, SD, N: fall back to the mean without a bar
  if (!Number.isFinite(r.center)) return { center: s.mean, lo: s.mean, hi: s.mean };
  if (!Number.isFinite(r.lo) || !Number.isFinite(r.hi)) return { center: r.center, lo: r.center, hi: r.center };
  return r;
}

function rawErrorExtent(s: Summary, mode: GraphFormat["errorBar"]): { center: number; lo: number; hi: number } {
  const c = mode === "iqr" || mode === "quartiles" ? s.median : s.mean;
  switch (mode) {
    case "sd":
      return { center: c, lo: c - s.sd, hi: c + s.sd };
    case "sem":
      return { center: c, lo: c - s.sem, hi: c + s.sem };
    case "ci":
      return { center: c, lo: c - s.ci, hi: c + s.ci };
    case "iqr":
    case "quartiles":
      return { center: c, lo: s.q1, hi: s.q3 };
    case "range":
      return { center: c, lo: s.min, hi: s.max };
    default:
      return { center: c, lo: c, hi: c };
  }
}

function kde(values: number[], grid: number[]): number[] {
  const n = values.length;
  const sdv = n > 1 ? sdOf(values) : 1;
  const s = sortedCopy(values);
  const iqr = percentile(s, 0.75, true) - percentile(s, 0.25, true);
  const h = 0.9 * Math.min(sdv || 1, (iqr || sdv || 1) / 1.34) * Math.pow(n, -0.2) || 1;
  return grid.map((g) => values.reduce((acc, v) => acc + Math.exp(-0.5 * ((g - v) / h) ** 2), 0) / (n * h * Math.sqrt(2 * Math.PI)));
}

interface Group {
  key: string;
  label: string;
  x: number;
  width: number;
  ds: number;
  values: number[];
  summary: Summary | null;
  rowValues?: Array<number | null>;
}

const isFiniteNum = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
const textW = (s: string, size: number, bold = false) => plainLength(s) * size * (bold ? 0.62 : 0.57);

/** Break rich text into lines no wider than maxW (estimated), at spaces outside ^{…} / _{…} markup. */
function wrapRich(text: string, maxW: number, size: number, bold = false): string[] {
  const words: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "{") depth++;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    if (ch === " " && depth === 0) {
      words.push(cur);
      cur = "";
    } else cur += ch;
  }
  words.push(cur);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && textW(next, size, bold) > maxW) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

/**
 * Value-space ends [bottom, top] of an error bar drawn in the given direction. For a bar below zero,
 * "above" means away from zero (so the ends swap): the error bar always points outward from the bar.
 */
export function errorEnds(lo: number, hi: number, center: number, dir: "both" | "above" | "below", negBar: boolean): [number, number] {
  const d = negBar && dir !== "both" ? (dir === "above" ? "below" : "above") : dir;
  return [d === "above" ? center : lo, d === "below" ? center : hi];
}

/** [outward, inward] tick extents. */
function tickExtent(fmt: AxisFormat, len: number): [number, number] {
  switch (fmt.tickDir) {
    case "in":
      return [0, len];
    case "cross":
      return [len, len];
    case "none":
      return [0, 0];
    default:
      return [len, 0];
  }
}

// ------------------------------------------------------------------ main component

/** The 95% prediction band of a fitted curve, when the analysis provides one (`predBand` on the curve). */
function predBandOf(c: ResultSheet["curves"][number]): ((x: number) => [number, number]) | undefined {
  const pb = (c as { predBand?: unknown }).predBand;
  return typeof pb === "function" ? (pb as (x: number) => [number, number]) : undefined;
}

const HEAT_STOPS: Record<string, string[]> = {
  viridis: ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"],
  magma: ["#000004", "#51127c", "#b73779", "#fc8961", "#fcfdbf"],
  blueRed: ["#2166ac", "#67a9cf", "#f7f7f7", "#ef8a62", "#b2182b"],
  whiteRed: ["#fff5f0", "#fcbba1", "#fb6a4a", "#cb181d", "#67000d"],
  grayscale: ["#ffffff", "#000000"],
};

/** Color for a value in [0, 1] along a sequential/diverging heat-map scale. */
export function heatColor(v: number, pal: string): string {
  const stops = HEAT_STOPS[pal] ?? HEAT_STOPS.viridis;
  const x = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = hexToRgb(stops[i]);
  const b = hexToRgb(stops[i + 1]);
  return rgbToHex(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
}

function textOn(bg: string): string {
  if (!/^#/.test(bg)) return "#000000";
  const [r, g, b] = hexToRgb(bg);
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#000000" : "#ffffff";
}

/** A multiple-variables table re-expressed as a grid of correlation coefficients (for the heat map). */
function corrTable(t: DataTable): DataTable {
  const cols = t.datasets.map((_, i) => columnValues(t, i));
  const m = correlationMatrix(cols);
  return {
    ...t,
    kind: "grouped",
    entryMode: "replicates",
    replicates: 1,
    nRows: t.datasets.length,
    rowTitles: t.datasets.map((d, i) => d.title || letter(i)),
    x: t.datasets.map(() => null),
    excluded: [],
    datasets: t.datasets.map((d, j) => ({ ...d, values: [m.r.map((row) => (Number.isFinite(row[j]) ? row[j] : null))] })),
  };
}

type DrawPreview = { x1: number; y1: number; x2: number; y2: number };
interface BuildContext {
  /** The table as drawn (a correlation matrix becomes a grid of r values). */
  t: DataTable;
  svgRef: React.MutableRefObject<SVGSVGElement | null>;
  drawPreview: DrawPreview | null;
  setDrawPreview: (p: DrawPreview | null) => void;
}

export function GraphView(props: GraphViewProps) {
  const isCorr = props.graph.kind === "corrmatrix";
  const { vars, kind } = props.graph;
  const t = React.useMemo(() => (isCorr ? corrTable(props.table) : graphTable({ vars, kind }, props.table)), [isCorr, props.table, vars, kind]);
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const [drawPreview, setDrawPreview] = React.useState<DrawPreview | null>(null);
  return buildGraph(props, { t, svgRef, drawPreview, setDrawPreview }).node;
}

/** Size of the rendered graph (in points), exactly as drawn; used by layouts to keep the aspect ratio. */
const GRAPH_SUMMARY = { allowMissingN: true };

export function graphOuterSize(graph: GraphSpec, table?: DataTable, results: ResultSheet[] = []): { w: number; h: number } {
  const f = graph.format;
  if (!table) return { w: f.width + f.fontSize * 6 + 40, h: f.height + f.fontSize * 5 + 30 };
  const t = graph.kind === "corrmatrix" ? corrTable(table) : graphTable(graph, table);
  const r = buildGraph({ graph, table, results }, { t, svgRef: { current: null }, drawPreview: null, setDrawPreview: () => {} });
  return { w: r.W, h: r.H };
}

/** Lay out and draw a graph: returns the SVG element and its size in points. */
function buildGraph(props: GraphViewProps, ctx: BuildContext): { node: React.ReactElement; W: number; H: number } {
  const { graph, results, interactive, idSuffix = "", selected } = props;
  const isCorr = graph.kind === "corrmatrix";
  const { t, svgRef, drawPreview, setDrawPreview } = ctx;
  const f = graph.format;
  const fs = f.fontSize;
  const ff = f.fontFamily;
  const aw = f.axisThickness;
  const kind: GraphKind = isCorr ? "heatmap" : graph.kind;
  const summaryMode = isSummaryMode(t);
  const nRows = Math.max(usedRows(t), kind === "contingencyBar" ? 1 : 0);
  const stacked = kind === "stacked" || kind === "stacked100";
  const isHeat = kind === "heatmap";
  const isPie = kind === "pie" || kind === "donut";
  const isNestedPlot = kind === "nestedScatter" || kind === "superplot";
  const isEstimation = kind === "estimation";
  const isFloat = kind === "floatingBar";
  const isForest = kind === "forest";
  const isCategory = hasCategoryAxis(kind);
  const grouped = isCategory && !stacked && !isHeat && (t.kind === "grouped" || kind === "contingencyBar");
  const gid = `${graph.id}${idSuffix}`;
  const clipId = `clip-${gid}`;

  const styles = new Map<number, ResolvedStyle>();
  const st = (ds: number): ResolvedStyle => {
    let s = styles.get(ds);
    if (!s) styles.set(ds, (s = resolveStyle(graph, ds, grouped)));
    return s;
  };
  const dsLabel = (ds: number) => st(ds).legendLabel ?? (t.datasets[ds]?.title || letter(ds));

  // ------------------------------------------------ interaction helpers
  const isSel = (ref: ElementRef) => !!interactive && sameRef(selected, ref);
  const cls = (ref: ElementRef) => (interactive ? `sp-hit${isSel(ref) ? " sp-sel" : ""}` : undefined);
  let W = 0;
  let H = 0;
  const beginDrag = (e: React.PointerEvent, ref: ElementRef | null, move?: (dx: number, dy: number) => void) => {
    if (!interactive) return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    props.onSelect?.(ref);
    if (!move) return;
    const svg = svgRef.current;
    const k = svg ? svg.getBoundingClientRect().width / W || 1 : 1;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / k;
      const dy = (ev.clientY - y0) / k;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      move(dx, dy);
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  const hit = (ref: ElementRef, move?: (dx: number, dy: number) => void) =>
    interactive
      ? {
          className: cls(ref),
          onPointerDown: (e: React.PointerEvent) => beginDrag(e, ref, move),
        }
      : {};
  const dblText = (ref: ElementRef) => (interactive && props.onEditText ? { onDoubleClick: (e: React.MouseEvent) => (e.stopPropagation(), props.onEditText!(ref)) } : {});

  // ------------------------------------------------ gather data & extents
  type LegendItem = { ds: number; label: string; kind: "bar" | "symbol" | "line" | "symline" };
  const legend: LegendItem[] = [];
  let yLo = Infinity;
  let yHi = -Infinity;
  let xLo = Infinity;
  let xHi = -Infinity;
  // smallest positive values too, so a log axis can start sensibly when some values are ≤ 0
  let yPos = Infinity;
  let xPos = Infinity;
  // On a log axis values ≤ 0 cannot be drawn: they are left out of the graph and do not affect the range
  // (unless the axis is set to draw them at its low end instead)
  const yLogAxis = !isPie && !isHeat && !isForest && isLogScale(f.yAxis.scale);
  const xLogAxis = !isPie && !isCategory && isLogScale(f.xAxis.scale);
  const yClipLow = yLogAxis && f.yAxis.logNonPositive === "clip";
  const xClipLow = xLogAxis && f.xAxis.logNonPositive === "clip";
  const okY = (v: number | null | undefined): v is number => isFiniteNum(v) && (!yLogAxis || v > 0 || yClipLow);
  const okX = (v: number | null | undefined): v is number => isFiniteNum(v) && (!xLogAxis || v > 0 || xClipLow);
  const okPt = (p: { x: number; y: number }) => okX(p.x) && okY(p.y);
  const okYL = okY;
  const extendY = (...v: number[]) => v.forEach((x) => okY(x) && (!yLogAxis || x > 0) && ((yLo = Math.min(yLo, x)), (yHi = Math.max(yHi, x)), x > 0 && (yPos = Math.min(yPos, x))));
  const extendX = (...v: number[]) => v.forEach((x) => okX(x) && (!xLogAxis || x > 0) && ((xLo = Math.min(xLo, x)), (xHi = Math.max(xHi, x)), x > 0 && (xPos = Math.min(xPos, x))));
  // Right-hand Y axis (XY graphs): data sets set to "right" have their own range
  const y2F: AxisFormat = { ...axisDefaults(""), ...(f.y2Axis ?? {}) };
  const isRight = (ds: number) => kind === "xy" && st(ds).rightAxis;
  const y2LogAxis = isLogScale(y2F.scale);
  const y2ClipLow = y2LogAxis && y2F.logNonPositive === "clip";
  let y2Lo = Infinity;
  let y2Hi = -Infinity;
  let y2Pos = Infinity;
  const okY2 = (v: number | null | undefined): v is number => isFiniteNum(v) && (!y2LogAxis || v > 0 || y2ClipLow);
  const extendY2 = (...v: number[]) => v.forEach((x) => okY2(x) && (!y2LogAxis || x > 0) && ((y2Lo = Math.min(y2Lo, x)), (y2Hi = Math.max(y2Hi, x)), x > 0 && (y2Pos = Math.min(y2Pos, x))));

  type ProtoGroup = Omit<Group, "x" | "width"> & { outer: number; inner: number };
  const proto: ProtoGroup[] = [];
  let outerCount = 0;
  let innerCount = 1;
  const outerLabels: string[] = [];
  const stackRange = new Map<string, [number, number]>();
  /** A 100% stacked graph cannot show negative values: they are left out with a note on the graph. */
  let stackNegativesDropped = false;
  const heat: number[][] = [];
  let heatLo = Infinity;
  let heatHi = -Infinity;
  if (isCategory) {
    if (stacked) {
      outerCount = nRows;
      for (let r = 0; r < nRows; r++) {
        outerLabels.push(t.rowTitles[r] || `Row ${r + 1}`);
        const sums = t.datasets.map((_, ds) => summarize(t, ds, r, GRAPH_SUMMARY));
        const total = sums.reduce((a, s) => a + (s && s.mean > 0 ? s.mean : 0), 0);
        const pct = kind === "stacked100";
        const k = pct && total > 0 ? 100 / total : 1;
        // diverging stacks: positive values stack up from zero, negative values stack down from zero
        let up = 0;
        let down = 0;
        sums.forEach((s, ds) => {
          const v = s && Number.isFinite(s.mean) ? s.mean : 0;
          if (v >= 0) {
            stackRange.set(`${r}:${ds}`, [up * k, (up + v) * k]);
            up += v;
          } else if (pct) {
            stackNegativesDropped = true;
            stackRange.set(`${r}:${ds}`, [0, 0]);
          } else {
            stackRange.set(`${r}:${ds}`, [(down + v) * k, down * k]);
            down += v;
          }
          proto.push({ key: `${r}:${ds}`, label: t.datasets[ds].title, ds, values: [], summary: s, outer: r, inner: 0 });
        });
        extendY(0, up * k, down * k);
      }
      // listed in the order the segments are stacked: top to bottom, or left to right when drawn sideways
      (f.horizontal ? [...t.datasets.keys()] : [...t.datasets.keys()].reverse()).forEach((ds) => legend.push({ ds, label: dsLabel(ds), kind: "bar" }));
    } else if (isHeat) {
      outerCount = t.datasets.length;
      t.datasets.forEach((d, ds) => outerLabels.push(st(ds).legendLabel ?? (d.title || letter(ds))));
      for (let r = 0; r < nRows; r++) {
        heat.push(
          t.datasets.map((_, ds) => {
            const v = summarize(t, ds, r, GRAPH_SUMMARY)?.mean ?? NaN;
            if (Number.isFinite(v)) (heatLo = Math.min(heatLo, v)), (heatHi = Math.max(heatHi, v));
            return v;
          }),
        );
      }
      if (f.heatRange) [heatLo, heatHi] = f.heatRange;
      extendY(0, Math.max(1, nRows));
    } else if (kind === "contingencyBar") {
      const m = contingencyMatrix(t);
      outerCount = m.length;
      innerCount = t.datasets.length;
      m.forEach((row, r) => {
        outerLabels.push(t.rowTitles[r] || `Row ${r + 1}`);
        row.forEach((v, ds) => {
          proto.push({ key: `${r}:${ds}`, label: t.datasets[ds].title, ds, values: [], summary: { mean: v, sd: NaN, sem: NaN, n: 1, median: v, q1: NaN, q3: NaN, min: v, max: v, ci: NaN, values: [], fromSummary: true }, outer: r, inner: ds });
          extendY(v, 0);
        });
      });
      t.datasets.forEach((_, ds) => legend.push({ ds, label: dsLabel(ds), kind: "bar" }));
    } else if (grouped) {
      outerCount = nRows;
      innerCount = t.datasets.length;
      for (let r = 0; r < nRows; r++) {
        outerLabels.push(t.rowTitles[r] || `Row ${r + 1}`);
        t.datasets.forEach((_, ds) => {
          const s = summarize(t, ds, r, GRAPH_SUMMARY);
          proto.push({ key: `${r}:${ds}`, label: t.datasets[ds].title, ds, values: s?.values ?? [], summary: s, outer: r, inner: ds });
        });
      }
      t.datasets.forEach((_, ds) => legend.push({ ds, label: dsLabel(ds), kind: kind === "bar" || kind === "box" || kind === "violin" ? "bar" : "symbol" }));
    } else {
      outerCount = isEstimation ? Math.min(2, t.datasets.length) : t.datasets.length;
      t.datasets.forEach((d, ds) => {
        if (ds >= outerCount) return;
        const s = summaryMode ? summarize(t, ds, 0, GRAPH_SUMMARY) : summarize(t, ds, null, GRAPH_SUMMARY);
        outerLabels.push(st(ds).legendLabel ?? (d.title || letter(ds)));
        proto.push({ key: String(ds), label: d.title || letter(ds), ds, values: s?.values ?? [], summary: s, outer: ds, inner: 0, rowValues: columnValues(t, ds) });
      });
    }
    for (const g of proto) {
      if (!g.summary || stacked) continue;
      const e = errorExtent(g.summary, f.errorBar);
      const s = st(g.ds);
      if (kind === "bar" || kind === "contingencyBar" || kind === "scatter") extendY(e.center, e.lo, e.hi);
      if (isFloat) {
        const fe = floatingExtent(g.summary, f.floatMode ?? "range");
        if (fe) extendY(fe.lo, fe.hi);
      }
      // superplots and nested scatter plots always draw every value and the subject means
      if (kind === "box" || kind === "violin" || s.showSymbols || kind === "beforeAfter" || kind === "scatter" || isNestedPlot || isEstimation) g.values.forEach((v) => extendY(v));
      if (isNestedPlot) {
        const means = nestedSubjects(t, g.ds).map((sj) => sj.values.reduce((a, v) => a + v, 0) / sj.values.length);
        extendY(...means);
        if (f.errorBar !== "none" && means.length > 1) {
          const ne = errorExtent(summaryFromValues(means), f.errorBar);
          const gm = means.reduce((a, v) => a + v, 0) / means.length;
          extendY(gm - (ne.center - ne.lo), gm + (ne.hi - ne.center), ne.lo, ne.hi);
        }
      }
      if (kind === "violin" && g.values.length > 1) {
        const lo = g.values.reduce((a, b) => Math.min(a, b), Infinity);
        const hi = g.values.reduce((a, b) => Math.max(a, b), -Infinity);
        const pad = (hi - lo) * 0.15 || 1;
        extendY(lo - pad, hi + pad);
      }
      if (g.summary.fromSummary && !isFloat) extendY(e.lo, e.hi, e.center);
    }
  }
  // Estimation plot: mean difference B − A with its 95% CI, on a floating axis whose zero is A's mean
  let est: EstimationStats | null = null;
  if (isEstimation && proto.length >= 2) {
    est = estimationStats(proto[0].values.filter(okY), proto[1].values.filter(okY));
    if (est) extendY(est.meanA, est.meanB, est.meanA + est.lower, est.meanA + est.upper);
  }

  // XY data
  type XYSeries = { ds: number; right: boolean; points: Array<{ x: number; y: number }>; means: Array<{ x: number; y: number; lo: number; hi: number; xe: number }> };
  const xySeries: XYSeries[] = [];
  const curves = results.flatMap((r) => r.curves);
  /** XY graphs: a data set holding the ± X error of each row (it is not plotted itself). */
  const xErrDs = kind === "xy" && f.xErrorDs != null && f.xErrorDs >= 0 && f.xErrorDs < t.datasets.length ? f.xErrorDs : null;
  if (kind === "xy") {
    t.datasets.forEach((_, ds) => {
      if (ds === xErrDs) return;
      const right = isRight(ds);
      const okYd = right ? okY2 : okY;
      const extY = right ? extendY2 : extendY;
      const pts = xyPoints(t, ds).map((p) => ({ x: p.x, y: p.y })).filter((p) => okX(p.x) && okYd(p.y));
      const means: XYSeries["means"] = [];
      for (let r = 0; r < nRows; r++) {
        const x = t.x[r];
        if (!isFiniteNum(x) || t.excluded.includes(`-1:0:${r}`)) continue;
        const s = summarize(t, ds, r, GRAPH_SUMMARY);
        if (!s) continue;
        const e = errorExtent(s, f.errorBar);
        if (!okX(x) || !okYd(e.center)) continue;
        const xe = xErrDs != null ? Math.abs(summarize(t, xErrDs, r, GRAPH_SUMMARY)?.mean ?? NaN) : NaN;
        means.push({ x, y: e.center, lo: e.lo, hi: e.hi, xe: Number.isFinite(xe) ? xe : 0 });
      }
      if (!pts.length && !means.length) return;
      xySeries.push({ ds, right, points: summaryMode ? means.map((m) => ({ x: m.x, y: m.y })) : pts, means });
      const s = st(ds);
      legend.push({ ds, label: dsLabel(ds), kind: s.lineShow ? (s.showSymbols ? "symline" : "line") : "symbol" });
      pts.forEach((p) => (extendX(p.x), f.errorBar === "none" && extY(p.y)));
      means.forEach((m) => (extendX(m.x, m.x - m.xe, m.x + m.xe), extY(m.y, m.lo, m.hi)));
    });
    curves.forEach((c) => {
      if (c.ds >= t.datasets.length || c.ds === xErrDs || !st(c.ds).fitShow) return;
      const n = 40;
      const extY = isRight(c.ds) ? extendY2 : extendY;
      const pb = predBandOf(c);
      for (let i = 0; i <= n; i++) {
        const x = c.xMin + ((c.xMax - c.xMin) * i) / n;
        extY(c.predict(x));
        if (pb && st(c.ds).predShow) extY(...pb(x).filter(Number.isFinite));
      }
    });
  }

  // Kaplan–Meier
  const kmScale = f.kmPercent ? 100 : 1;
  type KMSeries = { ds: number; path: Array<[number, number]>; upper: Array<[number, number]>; lower: Array<[number, number]>; ticks: Array<[number, number]>; subjects: SurvivalSubject[] };
  const kmSeries: KMSeries[] = [];
  if (kind === "km") {
    t.datasets.forEach((_, ds) => {
      const subj = survivalSubjects(t, ds);
      if (!subj.length) return;
      const km = kaplanMeier(subj);
      const path: Array<[number, number]> = [[0, kmScale]];
      const upper: Array<[number, number]> = [[0, kmScale]];
      const lower: Array<[number, number]> = [[0, kmScale]];
      let prev = kmScale;
      let pu = kmScale;
      let pl = kmScale;
      for (const s of km.steps.slice(1)) {
        if (s.events > 0) {
          path.push([s.time, prev], [s.time, kmScale * s.survival]);
          upper.push([s.time, pu], [s.time, kmScale * s.upper]);
          lower.push([s.time, pl], [s.time, kmScale * s.lower]);
          prev = kmScale * s.survival;
          pu = kmScale * s.upper;
          pl = kmScale * s.lower;
        }
      }
      const lastTime = Math.max(...subj.map((s) => s.time));
      path.push([lastTime, prev]);
      upper.push([lastTime, pu]);
      lower.push([lastTime, pl]);
      kmSeries.push({ ds, path, upper, lower, ticks: km.censorTicks.map((c) => [c.time, kmScale * c.survival]), subjects: subj });
      legend.push({ ds, label: dsLabel(ds), kind: "line" });
      extendX(0, lastTime);
    });
    extendY(0, kmScale);
  }

  // Histogram / QQ / volcano / pie
  const binW = f.binWidth ?? null;
  type HistSeries = { ds: number; y: number[] };
  let hist: { start: number; w: number; nb: number; series: HistSeries[] } | null = null;
  if (kind === "histogram") {
    const sets = t.datasets.map((_, ds) => clean(columnValues(t, ds)));
    const h = histogram(sets, binW);
    const series: HistSeries[] = [];
    h.counts.forEach((c, ds) => {
      if (!sets[ds].length) return;
      let y = [...c];
      if (f.histCumulative) y = y.map(((acc) => (v: number) => (acc += v))(0));
      const n = sets[ds].length;
      if (f.histRelative === "percent") y = y.map((v) => (100 * v) / n);
      if (f.histRelative === "fraction") y = y.map((v) => v / n);
      series.push({ ds, y });
      extendY(0, ...y);
      legend.push({ ds, label: dsLabel(ds), kind: f.histCumulative ? "symline" : "bar" });
    });
    hist = { start: h.start, w: h.binWidth, nb: h.centers.length, series };
    extendX(h.start, h.start + h.binWidth * Math.max(1, h.centers.length));
  }
  const qqSeries: Array<{ ds: number; pts: Array<{ x: number; y: number }> }> = [];
  if (kind === "qq") {
    t.datasets.forEach((_, ds) => {
      const v = clean(columnValues(t, ds));
      if (v.length < 3) return;
      const mu = meanOf(v);
      const sdv = sdOf(v);
      const pts = qqPoints(v).map((q) => ({ x: mu + q.theoretical * sdv, y: q.sample })).filter(okPt);
      pts.forEach((q) => (extendX(q.x), extendY(q.y)));
      qqSeries.push({ ds, pts });
      legend.push({ ds, label: dsLabel(ds), kind: "symbol" });
    });
    if (Number.isFinite(xLo) && Number.isFinite(yLo)) {
      const lo = Math.min(xLo, yLo);
      const hi = Math.max(xHi, yHi);
      extendX(lo, hi);
      extendY(lo, hi);
    }
  }
  const volcanoP = f.volcanoP ?? 0.05;
  const volcanoDiff = Math.abs(f.volcanoDiff ?? 0);
  const volcano: Array<{ x: number; y: number; label: string; dir: -1 | 0 | 1 }> = [];
  if (kind === "volcano" && t.datasets.length >= 2) {
    for (const r of multipleTTestRows(t, 0, 1)) {
      if (!Number.isFinite(r.p) || !Number.isFinite(r.diff)) continue;
      const y = -Math.log10(Math.max(r.p, 1e-300));
      if (!okX(r.diff) || !okY(y)) continue;
      const sig = r.p < volcanoP && Math.abs(r.diff) >= volcanoDiff;
      volcano.push({ x: r.diff, y, label: r.label, dir: sig ? (r.diff > 0 ? 1 : -1) : 0 });
      extendX(r.diff);
      extendY(y);
    }
    extendY(0, -Math.log10(volcanoP));
    if (volcanoDiff > 0) extendX(-volcanoDiff, volcanoDiff);
    if (Number.isFinite(xLo)) {
      const a = Math.max(Math.abs(xLo), Math.abs(xHi));
      extendX(-a, a);
    }
  }
  let roc: { pts: Array<{ x: number; y: number }>; auc: number } | null = null;
  if (kind === "roc" && t.datasets.length >= 2) {
    const c0 = clean(columnValues(t, 0));
    const c1 = clean(columnValues(t, 1));
    if (c0.length && c1.length) {
      const r = rocCurve(c0, c1);
      const pts = [{ x: 0, y: 0 }, ...r.points.map((q) => ({ x: 100 * (1 - q.specificity), y: 100 * q.sensitivity })), { x: 100, y: 100 }].sort((a, b) => a.x - b.x || a.y - b.y);
      roc = { pts: pts.filter(okPt), auc: r.auc };
      legend.push({ ds: 1, label: dsLabel(1), kind: "line" });
    }
    extendX(0, 100);
    extendY(0, 100);
  }
  const resid: Array<{ ds: number; pts: Array<{ x: number; y: number }> }> = [];
  if (kind === "residuals") {
    const curvesR = results.flatMap((r) => r.curves);
    for (const c of curvesR) {
      if (c.ds >= t.datasets.length) continue;
      const raw = summaryMode
        ? Array.from({ length: nRows }, (_, r) => ({ x: t.x[r], y: summarize(t, c.ds, r, GRAPH_SUMMARY)?.mean ?? NaN })).filter((p) => isFiniteNum(p.x) && Number.isFinite(p.y)) as Array<{ x: number; y: number }>
        : xyPoints(t, c.ds);
      const pts = raw.map((p) => ({ x: p.x, y: p.y - c.predict(p.x) })).filter((p) => Number.isFinite(p.y) && okPt(p));
      if (!pts.length || resid.some((r) => r.ds === c.ds)) continue;
      resid.push({ ds: c.ds, pts });
      pts.forEach((p) => (extendX(p.x), extendY(p.y)));
      legend.push({ ds: c.ds, label: dsLabel(c.ds), kind: "symbol" });
    }
    extendY(0);
  }
  const pieSlices: Array<{ ds: number; value: number }> = [];
  if (isPie) {
    const cm = t.kind === "contingency" ? contingencyMatrix(t) : null;
    t.datasets.forEach((_, ds) => {
      const v = cm ? cm.reduce((a, row) => a + (row[ds] ?? 0), 0) : summarize(t, ds, summaryMode ? 0 : null, GRAPH_SUMMARY)?.mean ?? NaN;
      if (Number.isFinite(v) && v > 0) {
        pieSlices.push({ ds, value: v });
        legend.push({ ds, label: dsLabel(ds), kind: "bar" });
      }
    });
    extendX(0, 1);
    extendY(0, 1);
  }

  // Bubble plot (multiple-variables table): X, Y, size and optional color variables
  const nVars = t.datasets.length;
  const varIdx = (v: number | null | undefined, def: number) => (v != null && v >= 0 && v < nVars ? v : Math.min(def, Math.max(0, nVars - 1)));
  let bubbles: { rows: ReturnType<typeof bubbleRows>; maxAbs: number; cLo: number; cHi: number; colorVar: number | null; sizeVar: number } | null = null;
  if (kind === "bubble" && nVars >= 1) {
    const vx = varIdx(f.bubbleX, 0);
    const vy = varIdx(f.bubbleY, 1);
    const vs = varIdx(f.bubbleSize, 2);
    const vc = f.bubbleColor != null && f.bubbleColor >= 0 && f.bubbleColor < nVars ? f.bubbleColor : null;
    const rows = bubbleRows(columnValues(t, vx), columnValues(t, vy), columnValues(t, vs), vc != null ? columnValues(t, vc) : null).filter((b) => okX(b.x) && okY(b.y));
    const cs = rows.map((b) => b.color ?? NaN).filter(Number.isFinite);
    bubbles = { rows, maxAbs: Math.max(0, ...rows.map((b) => Math.abs(b.size))), cLo: cs.length ? Math.min(...cs) : 0, cHi: cs.length ? Math.max(...cs) : 1, colorVar: vc, sizeVar: vs };
    rows.forEach((b) => (extendX(b.x), extendY(b.y)));
  }

  // Bland-Altman: difference (A − B, as in the analysis) against the mean of each pair, with bias and 95% limits of agreement
  const ba = kind === "blandAltman" && t.datasets.length >= 2 ? blandAltman(columnValues(t, 0), columnValues(t, 1)) : null;
  if (ba) {
    ba.points.forEach((p) => okX(p.mean) && okY(p.diff) && (extendX(p.mean), extendY(p.diff)));
    extendY(ba.bias, ba.lower, ba.upper);
    if (!yLogAxis) extendY(0);
  }

  // Cumulative distribution (empirical CDF) of each data set
  const ecdfK = f.ecdfScale === "fraction" ? 1 : 100;
  const ecdf: Array<{ ds: number; steps: Array<{ x: number; p: number }> }> = [];
  if (kind === "ecdf") {
    t.datasets.forEach((_, ds) => {
      const steps = ecdfSteps(clean(columnValues(t, ds)).filter(okX)).map((q) => ({ x: q.x, p: q.p * ecdfK }));
      if (!steps.length) return;
      ecdf.push({ ds, steps });
      legend.push({ ds, label: dsLabel(ds), kind: st(ds).showSymbols ? "symline" : "line" });
      extendX(steps[0].x, steps[steps.length - 1].x);
    });
    extendY(0, ecdfK);
  }

  // Forest plot: an estimate with its CI per row (from an analysis result, or from the table)
  const forest: ForestData | null = isForest ? forestData(props.table, results) : null;
  const forestRows = forest?.rows.filter((r) => okX(r.estimate)) ?? [];
  const forestNull = f.forestNull ?? forest?.nullValue ?? (forest?.ratio ? 1 : 0);
  if (isForest) {
    forestRows.forEach((r) => extendX(r.estimate, r.lower, r.upper));
    extendX(forestNull);
    extendY(0, Math.max(1, forestRows.length));
  }

  // ------------------------------------------------ scales and margins
  // labels follow the current results; a bracket whose P value is gone (data changed, analysis deleted) is not drawn
  const bracketList = isCategory && !stacked && !isHeat ? graph.brackets.flatMap((b) => {
    const label = liveBracketLabel(b, results, f.pLabelStyle, graph.pSourceId);
    return label === null ? [] : [label === b.label ? b : { ...b, label }];
  }) : [];
  const bsBase: BracketStyle = { ...DEFAULT_BRACKET_STYLE, ...(f.bracketStyle ?? {}) };
  const bstyle = (id: string): BracketStyle => ({ ...bsBase, ...(graph.brackets.find((b) => b.id === id)?.style ?? {}) });
  const yF = isPie ? { ...f.yAxis, show: false, title: "", refLines: [] } : f.yAxis;
  const xF = isPie ? { ...f.xAxis, show: false, title: "", refLines: [] } : f.xAxis;
  // A horizontal graph is laid out as the usual upright one (categories along plotW, values up plotH), whose
  // bars, points and brackets are then turned a quarter turn; its axes are drawn level, around the final plot.
  const horiz = !!f.horizontal && HORIZONTAL_KINDS.has(kind);
  const plotW = horiz ? f.height : f.width;
  const plotH = horiz ? f.width : f.height;
  /** The plot area as drawn (width and height on the page). */
  const outW = f.width;
  const outH = f.height;
  const includeZero = kind === "bar" || kind === "contingencyBar" || stacked || kind === "histogram" || kind === "volcano" || kind === "ecdf";
  const levels = Math.min(bracketList.length, 6);
  const headroom = bracketList.length ? Math.min(0.9, (bsBase.gap + levels * bsBase.spacing + fs * 0.4) / plotH) : 0;
  const heatRows = Math.max(1, nRows);
  const forestN = Math.max(1, forestRows.length);
  const yA: AxisMap = isHeat
    ? { map: (v: number) => (v / heatRows) * plotH, domain: [heatRows, 0], major: Array.from({ length: nRows }, (_, r) => r + 0.5), minor: [], log: false }
    : isForest
      ? { map: (v: number) => (v / forestN) * plotH, domain: [forestN, 0], major: forestRows.map((_, r) => r + 0.5), minor: [], log: false }
      : buildAxis(yF, yLo, yHi, plotH, true, {
    includeZero,
    // brackets sit above the data: on a reversed axis the top of the plot is the low end of the range
    ...(yF.reverse ? { headroomLow: headroom } : { headroom }),
    pad: (includeZero && kind !== "volcano") || kind === "km" || kind === "roc" ? 0 : 0.04,
    tickCount: Math.max(3, Math.round(plotH / 40)),
    minPositive: yPos,
  });
  // right-hand Y axis: only when a data set is plotted against it
  const hasY2 = kind === "xy" && xySeries.some((sr) => sr.right);
  const y2A: AxisMap | null = hasY2 ? buildAxis(y2F, y2Lo, y2Hi, plotH, true, { pad: 0.04, tickCount: Math.max(3, Math.round(plotH / 40)), minPositive: y2Pos }) : null;
  const y2Px = (v: number) => {
    const p = y2A ? y2A.map(v) : NaN;
    return Number.isFinite(p) ? p : plotH;
  };
  const xA: AxisMap | null = isCategory ? null : buildAxis(xF, xLo, xHi, plotW, false, { includeZero: kind === "km", pad: kind === "km" || kind === "roc" ? 0 : 0.03, tickCount: Math.max(3, Math.round(plotW / 55)), minPositive: xPos });
  /** Y pixel for a data set's value (its own axis: left or right). */
  const yPxDs = (ds: number) => (hasY2 && isRight(ds) ? y2Px : yPx);
  const yPx = (v: number) => {
    const p = yA.map(v);
    return Number.isFinite(p) ? p : plotH;
  };
  const xPx = (v: number) => (xA ? xA.map(v) : 0);

  const yLabelFs = yF.labelFontSize ?? fs;
  const xLabelFs = xF.labelFontSize ?? fs;
  const yTitleFs = yF.titleFontSize ?? autoAxisTitleSize(fs);
  const xTitleFs = xF.titleFontSize ?? autoAxisTitleSize(fs);
  const yTickVals = yA.major.filter((v) => {
    const p = yPx(v);
    return p >= -0.5 && p <= plotH + 0.5;
  });
  // axes whose values are already percentages (0–100) must not be multiplied by 100 by the percent format
  const yPercentAxis = (kind === "km" && f.kmPercent) || kind === "stacked100" || kind === "roc" || (kind === "histogram" && f.histRelative === "percent");
  const xPercentAxis = kind === "roc";
  const yPercentAxis2 = yPercentAxis || (kind === "ecdf" && ecdfK === 100);
  const yLabels = isHeat
    ? yTickVals.map((v) => t.rowTitles[Math.floor(v)] || `Row ${Math.floor(v) + 1}`)
    : isForest
      ? yTickVals.map((v) => forestRows[Math.floor(v)]?.label ?? "")
      : yTickVals.map((v) => formatTick(v, yF, yA.major, { percentAxis: yPercentAxis2 }));
  // right-hand Y axis labels
  const y2TickVals = y2A ? y2A.major.filter((v) => y2Px(v) >= -0.5 && y2Px(v) <= plotH + 0.5) : [];
  const y2Labels = y2A ? y2TickVals.map((v) => formatTick(v, y2F, y2A.major)) : [];
  const xTickVals = xA ? xA.major.filter((v) => xPx(v) >= -0.5 && xPx(v) <= plotW + 0.5) : [];
  const xLabelTexts = isCategory ? outerLabels : xTickVals.map((v) => formatTick(v, xF, xA!.major, { percentAxis: xPercentAxis }));

  const off = f.frame === "offset" ? f.axisOffset : 0;
  const [yOut] = tickExtent(yF, yF.tickLength);
  const [xOut] = tickExtent(xF, xF.tickLength);
  const yShow = yF.show;
  const xShow = xF.show;
  const maxYLabel = yShow && yF.showLabels ? Math.max(0, ...yLabels.map((l) => textW(l, yLabelFs, yF.labelBold))) : 0;
  const maxXLabel = xShow && xF.showLabels ? Math.max(0, ...xLabelTexts.map((l) => textW(l, xLabelFs, xF.labelBold))) : 0;
  // Category labels that would collide are tilted automatically (unless the user chose an angle)
  // an estimation plot keeps room on the right for the floating difference axis
  const catW = isEstimation ? plotW * 0.62 : plotW;
  const catBand = catW / Math.max(1, outerCount);
  const autoTilt = isCategory && !xF.labelAngle && xF.showLabels && xLabelTexts.some((l) => textW(l, xLabelFs, xF.labelBold) > catBand * 0.92);
  // negative angles tilt the labels the other way (reading down to the right)
  const signedAngle = autoTilt ? 45 : Math.max(-90, Math.min(90, xF.labelAngle || 0));
  const angle = Math.abs(signedAngle);
  const rad = (angle * Math.PI) / 180;
  const xLabelExtent = xShow && xF.showLabels ? (angle === 0 ? xLabelFs * 1.05 : maxXLabel * Math.sin(rad) + xLabelFs * Math.cos(rad) * 0.9 + 2) : 0;
  // extra space the user asked for between the axis and its labels, and between the labels and the axis title
  const gapOf = (a: AxisFormat, k: "labelGap" | "titleGap") => Math.max(-20, Math.min(200, Number(a[k]) || 0));
  const xLabelGap = xF.showLabels ? gapOf(xF, "labelGap") : 0;
  const yLabelGap = yF.showLabels ? gapOf(yF, "labelGap") : 0;

  // KM number-at-risk table
  const atRisk = kind === "km" && f.kmAtRisk && kmSeries.length > 0 && !!xA;
  const atRiskRowH = fs * 1.3;
  const atRiskH = atRisk ? (kmSeries.length + 1) * atRiskRowH + 6 : 0;
  const atRiskCountW = fs * 0.9 * 1.6;
  const atRiskLabelW = atRisk ? Math.max(...kmSeries.map((s) => textW(dsLabel(s.ds), fs * 0.9))) + atRiskCountW + 12 : 0;

  const titleFs = f.titleFontSize ?? autoGraphTitleSize(fs);
  let titleH = f.title ? titleFs * 1.6 : 0;
  const yTitleSpace = yF.title ? yTitleFs * 1.35 : 0;
  const xTitleSpace = xF.title ? xTitleFs * 1.5 : 0;
  const leftAxis = (yShow ? off + yOut + (yF.showLabels ? 4 + yLabelGap + maxYLabel : 0) : 0) + (yF.title ? gapOf(yF, "titleGap") : 0) + yTitleSpace + 8;
  const bottomAxis = (xShow ? off + xOut + (xF.showLabels ? 4 + xLabelGap + xLabelExtent : 0) : 0) + (xF.title ? gapOf(xF, "titleGap") : 0) + xTitleSpace + 6;

  // Legend geometry. A tall legend beside the graph wraps into several columns.
  const legendPos = f.showLegend ? f.legendPosition : "none";
  const showLegend = legendPos !== "none" && legend.length > 0 && !(isCategory && !grouped && !stacked);
  const lfs = f.legendFontSize ?? fs;
  // a legend of bars or symbols only needs room for the square or symbol; lines need a longer sample
  const swatchW = kind !== "km" && legend.every((l) => l.kind === "bar" || l.kind === "symbol") ? lfs : lfs * 1.7;
  const legendItemW = legend.map((l) => swatchW + lfs * 0.4 + measureRich(l.label, lfs, false, ff));
  const horizontalLegend = legendPos === "top" || legendPos === "bottom";
  const legendPad = f.legendFrame ? 5 : 0;
  const legendRowH = lfs * 1.45;
  const legendRows = horizontalLegend ? 1 : legendPos === "right" ? Math.max(1, Math.min(legend.length, Math.floor((Math.max(horiz ? outH : plotH, 40) + (horiz ? 0 : bottomAxis) - 2 * legendPad) / legendRowH))) : legend.length;
  const legendCols = horizontalLegend ? 1 : Math.ceil(legend.length / Math.max(1, legendRows));
  const legendColW = Array.from({ length: legendCols }, (_, c) => Math.max(0, ...legendItemW.slice(c * legendRows, (c + 1) * legendRows)));
  const legendColX = legendColW.map((_, c) => legendPad + legendColW.slice(0, c).reduce((a, w) => a + w + lfs, 0));
  const legendW = !showLegend ? 0 : horizontalLegend ? legendItemW.reduce((a, b) => a + b + lfs, -lfs) + 2 * legendPad : legendColW.reduce((a, w) => a + w + lfs, -lfs) + 2 * legendPad;
  const legendH = !showLegend ? 0 : horizontalLegend ? legendRowH + 2 * legendPad : Math.min(legend.length, legendRows) * legendRowH + 2 * legendPad;
  // A legend beside the plot sits close to it (a wider gap only when it reaches down to the X tick labels)
  const legendGap = legendH > plotH - lfs ? 14 : 8;
  // room above the plot for a warning line (negative values left out of a 100% stacked graph)
  const noteH = stackNegativesDropped ? fs * 1.2 : 0;
  // Things drawn right of the plot: the right-hand Y axis, an estimation plot's difference axis, a forest plot's values
  const y2LabelFs = y2F.labelFontSize ?? fs;
  const y2TitleFs = y2F.titleFontSize ?? autoAxisTitleSize(fs);
  const [y2Out] = tickExtent(y2F, y2F.tickLength);
  const maxY2Label = y2A && y2F.showLabels ? Math.max(0, ...y2Labels.map((l) => textW(l, y2LabelFs, y2F.labelBold))) : 0;
  const y2W = y2A && y2F.show ? off + y2Out + (y2F.showLabels ? 4 + maxY2Label : 0) + (y2F.title ? y2TitleFs * 1.35 : 0) + 4 : 0;
  // estimation plot: ticks of the difference axis (0 is at group A's mean), kept inside the Y range
  const estTicks: number[] = [];
  if (est) {
    const lo = Math.min(0, est.lower, est.diff);
    const hi = Math.max(0, est.upper, est.diff);
    const [d0, d1] = [Math.min(...yA.domain), Math.max(...yA.domain)];
    const ticks = scaleLinear().domain([lo, hi]).nice(4).ticks(4);
    estTicks.push(...ticks.filter((d) => est!.meanA + d >= d0 - 1e-9 * Math.abs(d0 || 1) && est!.meanA + d <= d1 + 1e-9 * Math.abs(d1 || 1)));
  }
  const estLabels = estTicks.map((d) => formatTick(d, { ...yF, scale: "linear", numberFormat: yF.numberFormat === "date" ? "auto" : yF.numberFormat }, estTicks));
  const estTitle = "Mean difference";
  const estW = est ? 9 + Math.max(0, ...estLabels.map((l) => textW(l, yLabelFs))) + yTitleFs * 1.4 : 0;
  const forestFs = fs * 0.85;
  const forestTexts = isForest && f.forestShowValues !== false ? forestRows.map((r) => forestLabel(r)) : [];
  const forestW = forestTexts.length ? 10 + Math.max(...forestTexts.map((l) => textW(l, forestFs))) : 0;
  // bubble plot key: two reference bubbles (and a color bar when a color variable is used)
  const bubbleMaxD = Math.max(2, Math.min(120, f.bubbleMaxSize ?? 24));
  const bubbleKeyFs = fs * 0.85;
  const bubbleKeyVals = bubbles && bubbles.maxAbs > 0 ? [bubbles.maxAbs, bubbles.maxAbs / 4].map((v) => Number(v.toPrecision(2))) : [];
  const bubbleTitle = (v: number | null) => (v == null ? "" : t.datasets[v]?.title || letter(v));
  const bubbleKeyW = bubbles && bubbles.rows.length
    ? 12 + Math.max(bubbleMaxD + 6 + Math.max(0, ...bubbleKeyVals.map((v) => textW(String(v), bubbleKeyFs))), textW(bubbleTitle(bubbles.sizeVar), bubbleKeyFs), bubbles.colorVar != null ? Math.max(textW(bubbleTitle(bubbles.colorVar), bubbleKeyFs), 16 + textW("-0.000", bubbleKeyFs)) : 0)
    : 0;
  const rightExtra = y2W + estW + forestW + bubbleKeyW;
  const m = {
    left: Math.max(leftAxis, atRiskLabelW + 6),
    right: rightExtra + (showLegend && legendPos === "right" ? legendGap + legendW + 8 : 14) + (isHeat ? 30 + textW("-0.000", fs * 0.85) : 0),
    top: 10 + titleH + noteH + (showLegend && legendPos === "top" ? legendH + 6 : 0),
    bottom: bottomAxis + atRiskH + (showLegend && legendPos === "bottom" ? legendH + 6 : 0),
  };
  // Leave room for the tail of rotated labels on the left (or, tilted the other way, on the right)
  if (signedAngle < 0 && xLabelTexts.length) {
    const lastX = isCategory ? plotW - plotW / Math.max(1, outerCount) / 2 : xPx(xTickVals[xTickVals.length - 1] ?? 0);
    const need = textW(xLabelTexts[xLabelTexts.length - 1], xLabelFs, xF.labelBold) * Math.cos(rad) - (plotW - lastX) + 6;
    if (need > m.right) m.right = need;
  } else if (angle > 0 && xLabelTexts.length) {
    const firstX = isCategory ? plotW / Math.max(1, outerCount) / 2 : xPx(xTickVals[0] ?? 0);
    const need = textW(xLabelTexts[0], xLabelFs, xF.labelBold) * Math.cos(rad) - firstX + 6;
    if (need > m.left) m.left = need;
  }
  W = m.left + plotW + m.right;
  H = m.top + plotH + m.bottom;

  // A long title wraps onto several lines within the canvas width (the top margin grows to fit)
  const titleLineH = titleFs * 1.2;
  const titleLines = f.title ? wrapRich(f.title, Math.max(plotW, W - 12), titleFs, f.titleBold) : [];
  if (titleLines.length > 1) {
    const extra = (titleLines.length - 1) * titleLineH;
    titleH += extra;
    m.top += extra;
    H += extra;
  }
  {
    // a single word wider than the canvas widens it instead
    const widest = Math.max(0, ...titleLines.map((l) => textW(l, titleFs, f.titleBold)));
    const need = widest + 12 - W;
    if (need > 0) {
      m.left += need / 2;
      m.right += need / 2;
      W += need;
    }
  }

  const yLog = isLogScale(yF.scale);
  const yBase = yLog ? yA.map(yA.domain[0]) : yPx(Math.max(Math.min(...yA.domain), Math.min(0, Math.max(...yA.domain))));
  const zeroInY = !yLog && Math.min(...yA.domain) < 0 && Math.max(...yA.domain) > 0;
  const xAxisY = f.xAxisAt === "zero" && zeroInY ? yPx(0) : plotH + off;
  const yAxisX = -off;

  // Category positions
  const groups: Group[] = [];
  const band = catW / Math.max(1, outerCount);
  if (isCategory) {
    for (const g of proto) {
      let x: number;
      let width: number;
      if (grouped) {
        const innerBand = (band * 0.85) / innerCount;
        x = g.outer * band + band * 0.075 + innerBand * (g.inner + 0.5);
        width = innerBand * f.barWidth;
      } else {
        x = (g.outer + 0.5) * band;
        width = band * f.barWidth;
      }
      groups.push({ ...g, x, width });
    }
  }
  const groupByKey = new Map(groups.map((g) => [g.key, g]));

  // Visual top (smallest pixel y) of everything drawn for each group: bar (including its zero baseline),
  // error bar, points, box, violin or subject means. Brackets are placed above it, which works for
  // negative bars and reversed axes alike.
  const topPx = new Map<string, number>();
  for (const g of groups) {
    const s = st(g.ds);
    const vals: number[] = [];
    const px: number[] = [];
    let symPad = 0;
    const sm = g.summary;
    const pts = g.values.filter(okY);
    if (sm) {
      const e = errorExtent(sm, f.errorBar);
      if (kind === "bar" || kind === "contingencyBar") {
        vals.push(e.center);
        px.push(yBase);
        if (kind === "bar" && f.errorBar !== "none") {
          const [bot, top] = errorEnds(e.lo, e.hi, e.center, s.errorDirection, e.center < 0);
          vals.push(bot, top);
        }
        if (kind === "bar" && s.showSymbols) vals.push(...pts), (symPad = s.symbolSize / 2);
      } else if (kind === "scatter") {
        const center = f.centerLine === "median" ? sm.median : sm.mean;
        vals.push(center);
        if (f.errorBar !== "none") {
          const ee = f.centerLine === "median" && f.errorBar !== "iqr" && f.errorBar !== "range" ? { lo: e.lo - e.center + center, hi: e.hi - e.center + center } : e;
          vals.push(...errorEnds(ee.lo, ee.hi, center, s.errorDirection, false));
        }
        if (s.showSymbols) vals.push(...pts), (symPad = s.symbolSize / 2);
      } else if (isFloat) {
        const fe = floatingExtent(sm, f.floatMode ?? "range");
        if (fe) vals.push(fe.lo, fe.hi);
        if (s.showSymbols) vals.push(...pts), (symPad = s.symbolSize / 2);
      } else if (kind === "violin" && pts.length > 1) {
        const lo = Math.min(...pts);
        const hi = Math.max(...pts);
        const pad = (hi - lo) * 0.15 || 1;
        vals.push(lo - pad, hi + pad);
      } else if (isNestedPlot) {
        const means = nestedSubjects(t, g.ds).map((sj) => sj.values.reduce((a, v) => a + v, 0) / sj.values.length);
        vals.push(...pts, ...means);
        if (f.errorBar !== "none" && means.length > 1) {
          const ne = errorExtent(summaryFromValues(means), f.errorBar);
          const gm = means.reduce((a, v) => a + v, 0) / means.length;
          vals.push(gm - (ne.center - ne.lo), gm + (ne.hi - ne.center));
        }
        symPad = s.symbolSize;
      } else {
        // box, before-after and other point plots
        vals.push(...pts);
        symPad = s.symbolSize / 2;
      }
    }
    const ys = [...vals.filter(isFiniteNum).map(yPx), ...px].filter((y) => Number.isFinite(y));
    topPx.set(g.key, ys.length ? Math.min(...ys) - symPad : plotH);
  }

  // Bracket geometry with automatic stacking
  const bracketGeom: Array<{ id: string; x1: number; x2: number; y: number; label: string; style: BracketStyle }> = [];
  {
    const placed: Array<{ x1: number; x2: number; y: number; w: number }> = [];
    const pairs = bracketList.filter((b) => groupByKey.has(b.keyA) && groupByKey.has(b.keyB));
    const span = (b: (typeof pairs)[number]) => Math.abs(groupByKey.get(b.keyA)!.x - groupByKey.get(b.keyB)!.x);
    pairs.sort((p, q) => span(p) - span(q));
    for (const b of pairs) {
      const s = bstyle(b.id);
      const ga = groupByKey.get(b.keyA)!;
      const gb = groupByKey.get(b.keyB)!;
      const x1 = Math.min(ga.x, gb.x);
      const x2 = Math.max(ga.x, gb.x);
      let y = Math.min(...groups.filter((g) => g.x >= x1 - 1 && g.x <= x2 + 1).map((g) => topPx.get(g.key) ?? plotH)) - s.gap;
      // sideways graphs show the labels upright beside the lines: the next bracket out clears the label's width
      const gapAfter = (p: { w: number }) => (horiz ? Math.max(s.spacing, p.w + 8) : s.spacing);
      for (const p of placed) if (!(x2 < p.x1 - 2 || x1 > p.x2 + 2) && y > p.y - gapAfter(p)) y = p.y - gapAfter(p);
      placed.push({ x1, x2, y, w: horiz ? textW(b.label, s.fontSize ?? (/^\*+$|^ns$/.test(b.label) ? fs * 1.05 : fs * 0.85), s.bold) + 4 : 0 });
      bracketGeom.push({ id: b.id, x1, x2, y: y + b.dy, label: b.label, style: s });
    }
  }
  // grow the canvas so brackets (and their labels) above the plot are not cut off in exports
  const bracketRise = Math.max(0, -Math.min(0, ...bracketGeom.map((b) => b.y - (b.style.fontSize ?? fs) * 1.4)));
  // horizontal graphs: categories down the left (the X axis), values along the bottom (the Y axis)
  const hCatLabelW = horiz && xShow && xF.showLabels ? Math.max(0, ...outerLabels.map((l) => textW(l, xLabelFs, xF.labelBold))) : 0;
  const hCatAxisW = horiz ? (xShow ? off + xOut + (xF.showLabels ? 4 + xLabelGap + hCatLabelW : 0) : 0) + (xF.title ? gapOf(xF, "titleGap") + xTitleFs * 1.35 : 0) + 8 : 0;
  const hValAxisH = horiz ? (yShow ? off + yOut + (yF.showLabels ? 4 + yLabelGap + yLabelFs * 1.05 : 0) : 0) + (yF.title ? gapOf(yF, "titleGap") + yTitleFs * 1.5 : 0) + 6 : 0;
  // upright labels to the right of the bracket lines
  const hBracketRoom = horiz && bracketGeom.length ? Math.max(0, ...bracketGeom.map((b) => -b.y + 4 + textW(b.label, b.style.fontSize ?? (/^\*+$|^ns$/.test(b.label) ? fs * 1.05 : fs * 0.85), b.style.bold))) + 6 : 0;
  {
    const room = m.top - 10 - titleH - noteH - (showLegend && legendPos === "top" ? legendH + 6 : 0);
    const extra = Math.max(0, bracketRise - room);
    if (extra > 0) {
      m.top += extra;
      H += extra;
    }
    // a legend beside the graph that is taller than the plot (and axis) area makes the canvas taller
    if (showLegend && legendPos === "right") {
      const need = m.top + Math.max(0, f.legendDy) + legendH + 4 - H;
      if (need > 0) {
        m.bottom += need;
        H += need;
      }
    }
    if (horiz) {
      m.left = hCatAxisW;
      m.right = Math.max(14, hBracketRoom + 8) + (showLegend && legendPos === "right" ? legendGap + legendW + 8 : 0);
      m.top = 10 + titleH + noteH + (showLegend && legendPos === "top" ? legendH + 6 : 0);
      m.bottom = hValAxisH + (showLegend && legendPos === "bottom" ? legendH + 6 : 0);
      W = m.left + outW + m.right;
      H = Math.max(m.top + outH + m.bottom, showLegend && legendPos === "right" ? m.top + Math.max(0, f.legendDy) + legendH + 4 : 0);
      m.bottom = H - m.top - outH;
    }
    // a horizontal legend wider than the plot extends past it on both sides
    if (showLegend && horizontalLegend && legendW > (horiz ? outW : plotW)) {
      const side = (legendW - (horiz ? outW : plotW)) / 2 + 4;
      const addL = Math.max(0, side - m.left);
      const addR = Math.max(0, side - m.right);
      m.left += addL;
      m.right += addR;
      W += addL + addR;
    }
  }

  // ------------------------------------------------ render helpers
  const defs: React.ReactNode[] = [];
  const patternFill = (ds: number): string => {
    const s = st(ds);
    if (s.barPattern === "none") return s.barFill;
    const id = `pat-${gid}-${ds}`;
    if (!defs.some((d) => (d as React.ReactElement).key === id))
      defs.push(<PatternDef key={id} id={id} pattern={s.barPattern} bg={s.barFill === "none" ? "#ffffff" : s.barFill} fg={s.barBorderColor} width={s.barBorderWidth} />);
    return `url(#${id})`;
  };
  /** Error bar; for a bar below zero (negBar), "above" means away from zero (downward) and "below" toward zero. */
  const errBar = (x: number, s: ResolvedStyle, lo: number, hi: number, center: number, keyp: string, maxCap?: number, negBar = false, yMap: (v: number) => number = yPx) => {
    const cap = Math.min(s.errorCapWidth, maxCap ?? Infinity);
    const [bot, top] = errorEnds(lo, hi, center, s.errorDirection, negBar);
    const dir = errorEnds(0, 2, 1, s.errorDirection, negBar); // [0 or 1, 1 or 2]: which ends get caps
    const sw = s.errorWidth;
    return (
      <g key={keyp} stroke={s.errorColor} strokeWidth={sw} fill="none">
        <line x1={x} x2={x} y1={yMap(bot)} y2={yMap(top)} />
        {cap > 0 && dir[1] !== 1 && <line x1={x - cap / 2} x2={x + cap / 2} y1={yMap(top)} y2={yMap(top)} />}
        {cap > 0 && dir[0] !== 1 && <line x1={x - cap / 2} x2={x + cap / 2} y1={yMap(bot)} y2={yMap(bot)} />}
      </g>
    );
  };
  const symOf = (s: ResolvedStyle, x: number, y: number, key: string, scale = 1) => (
    <Sym key={key} shape={s.symbolShape} x={x} y={y} size={s.symbolSize * scale} fill={s.symbolFill} stroke={s.symbolBorderColor} sw={s.symbolBorderWidth} />
  );
  const dsRef = (ds: number, part: DatasetPart): ElementRef => ({ type: "dataset", ds, part });
  const partRef = (part: GraphPartId): ElementRef => ({ type: "part", part });
  const ps = (id: GraphPartId, auto: PartStyle = {}) => partStyle(f, id, auto);
  /** A dashed reference line (identity, zero, no effect…), styled as the "refLine" part. */
  const refLine = (key: string, x1: number, y1: number, x2: number, y2: number, auto: PartStyle = {}) => {
    const r = ps("refLine", auto);
    if (!r.show) return null;
    return wrap(partRef("refLine"), key, <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={r.color} strokeWidth={r.width} strokeDasharray={dashArray(r.dash, r.width!)} />);
  };
  const wrap = (ref: ElementRef, key: string, children: React.ReactNode, extra: React.SVGProps<SVGGElement> = {}) => (
    <g key={key} {...hit(ref)} {...extra}>
      {children}
    </g>
  );

  const elements: React.ReactNode[] = [];

  // Grid lines
  const gridLines = (fmt: AxisFormat, vals: number[], minorVals: number[], vertical: boolean, k: string) => {
    const out: React.ReactNode[] = [];
    const draw = (v: number, i: number, minor: boolean) => {
      const p = vertical ? xPx(v) : yPx(v);
      if (p < -0.5 || p > (vertical ? plotW : plotH) + 0.5) return;
      const sw = minor ? fmt.gridWidth * 0.6 : fmt.gridWidth;
      const col = minor ? lighten(fmt.gridColor, 0.4) : fmt.gridColor;
      out.push(vertical ? <line key={`${k}${minor ? "m" : ""}${i}`} x1={p} x2={p} y1={0} y2={plotH} stroke={col} strokeWidth={sw} strokeDasharray={dashArray(fmt.gridDash, sw)} /> : <line key={`${k}${minor ? "m" : ""}${i}`} x1={0} x2={plotW} y1={p} y2={p} stroke={col} strokeWidth={sw} strokeDasharray={dashArray(fmt.gridDash, sw)} />);
    };
    if (fmt.minorGrid) minorVals.forEach((v, i) => draw(v, i, true));
    if (fmt.grid) vals.forEach((v, i) => draw(v, i, false));
    return out;
  };
  if (!isHeat && !isPie) {
    elements.push(...gridLines(yF, yA.major, yA.minor, false, "yg"));
    if (xA) elements.push(...gridLines(xF, xA.major, xA.minor, true, "xg"));
  }

  // ---------------- category graph bodies
  const stackCols = new Map<number, { x: number; w: number; edges: Set<number> }>();
  if (isCategory) {
    for (const g of groups) {
      const sm = g.summary;
      const pts = g.values.filter(okY);
      const s = st(g.ds);
      if (!sm) continue;
      if (isNestedPlot) {
        const subs = nestedSubjects(t, g.ds).map((sj) => ({ ...sj, values: sj.values.filter(okY) })).filter((sj) => sj.values.length > 0);
        if (!subs.length) continue;
        const means = subs.map((sj) => sj.values.reduce((a, v) => a + v, 0) / sj.values.length);
        const gm = means.reduce((a, v) => a + v, 0) / means.length;
        const nodes: React.ReactNode[] = [];
        if (kind === "nestedScatter") {
          const sbw = g.width / subs.length;
          subs.forEach((sj, k) => {
            const cx = g.x - g.width / 2 + sbw * (k + 0.5);
            const ys = sj.values.map(yPx);
            const offs = pointOffsets(ys, sbw * 0.8, s.symbolSize, f.pointLayout, g.ds * 31 + k);
            ys.forEach((y, i) => nodes.push(symOf(s, cx + offs[i], y, `${k}-${i}`)));
            nodes.push(<line key={`sm${k}`} x1={cx - sbw * 0.35} x2={cx + sbw * 0.35} y1={yPx(means[k])} y2={yPx(means[k])} stroke={s.centerColor} strokeWidth={Math.max(0.75, s.centerWidth * 0.7)} />);
          });
          elements.push(wrap(dsRef(g.ds, "symbols"), `ns${g.key}`, nodes));
        } else {
          const all = subs.flatMap((sj, k) => sj.values.map((v) => ({ v, k })));
          const ys = all.map((q) => yPx(q.v));
          const offs = pointOffsets(ys, g.width * 0.9, s.symbolSize * 0.8, "jitter", g.ds * 17);
          all.forEach((q, i) => nodes.push(<Sym key={`p${i}`} shape="circle" x={g.x + offs[i]} y={ys[i]} size={s.symbolSize * 0.75} fill={lighten(paletteColor(f.palette, q.k), 0.35)} stroke="none" sw={0} />));
          const mOffs = pointOffsets(means.map(yPx), g.width * 0.5, s.symbolSize * 1.8, "aligned", g.ds);
          subs.forEach((sj, k) => nodes.push(<Sym key={`m${k}`} shape={s.symbolShape === "circle" ? "circle" : s.symbolShape} x={g.x + mOffs[k]} y={yPx(means[k])} size={s.symbolSize * 1.7} fill={paletteColor(f.palette, sj.sub)} stroke={darken(paletteColor(f.palette, sj.sub), 0.45)} sw={0.9} />));
          elements.push(wrap(dsRef(g.ds, "symbols"), `sp${g.key}`, nodes));
        }
        const lw = g.width * 0.7;
        elements.push(wrap(dsRef(g.ds, "center"), `gm${g.key}`, <line x1={g.x - lw / 2} x2={g.x + lw / 2} y1={yPx(gm)} y2={yPx(gm)} stroke={s.centerColor} strokeWidth={s.centerWidth * 1.2} />));
        if (f.errorBar !== "none" && means.length > 1) {
          const ne = errorExtent(summaryFromValues(means), f.errorBar);
          // the line marks the mean of subject means; median-based modes are drawn around it
          const lo = f.errorBar === "iqr" || f.errorBar === "quartiles" || f.errorBar === "range" ? ne.lo : gm - (ne.center - ne.lo);
          const hi = f.errorBar === "iqr" || f.errorBar === "quartiles" || f.errorBar === "range" ? ne.hi : gm + (ne.hi - ne.center);
          if (hi > lo) elements.push(wrap(dsRef(g.ds, "error"), `ge${g.key}`, errBar(g.x, s, lo, hi, gm, "e", g.width * 0.35)));
        }
        continue;
      }
      if (stacked) {
        // segments are filled only; one outline per bar and the lines between segments are drawn
        // afterwards, so a segment's border never covers its neighbor
        const [lo, hi] = stackRange.get(g.key) ?? [0, 0];
        if (hi > lo) {
          elements.push(wrap(dsRef(g.ds, "bar"), `stk${g.key}`, <rect x={g.x - g.width / 2} y={Math.min(yPx(hi), yPx(lo))} width={g.width} height={Math.abs(yPx(lo) - yPx(hi))} fill={patternFill(g.ds)} fillOpacity={s.barOpacity} stroke="none" />));
          const col = stackCols.get(g.x) ?? { x: g.x, w: g.width, edges: new Set<number>() };
          col.edges.add(lo).add(hi);
          stackCols.set(g.x, col);
        }
        continue;
      }
      const e = errorExtent(sm, f.errorBar);
      if (isFloat) {
        const fe = floatingExtent(sm, f.floatMode ?? "range");
        if (fe && okY(fe.lo) && okY(fe.hi)) {
          const y0 = yPx(fe.lo);
          const y1 = yPx(fe.hi);
          elements.push(
            wrap(dsRef(g.ds, "bar"), `fb${g.key}`, <rect x={g.x - g.width / 2} y={Math.min(y0, y1)} width={g.width} height={Math.max(0.5, Math.abs(y0 - y1))} fill={patternFill(g.ds)} fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? s.barBorderColor : "none"} strokeWidth={s.barBorderWidth} />),
          );
        }
        if (s.showSymbols && pts.length) {
          const ys = pts.map(yPx);
          const offs = pointOffsets(ys, g.width, s.symbolSize, f.pointLayout, g.ds + g.x);
          elements.push(wrap(dsRef(g.ds, "symbols"), `fp${g.key}`, ys.map((y, i) => symOf(s, g.x + offs[i], y, String(i)))));
        }
        if (fe && okY(fe.lo) && okY(fe.hi) && okY(fe.mid))
          elements.push(wrap(dsRef(g.ds, "center"), `fbc${g.key}`, <line x1={g.x - g.width / 2} x2={g.x + g.width / 2} y1={yPx(fe.mid)} y2={yPx(fe.mid)} stroke={s.centerColor === "#000000" ? darken(s.color, 0.45) : s.centerColor} strokeWidth={s.centerWidth} />));
        continue;
      }
      if (isEstimation) {
        const ys = pts.map(yPx);
        const offs = pointOffsets(ys, g.width, s.symbolSize, f.pointLayout, g.ds);
        if (s.showSymbols) elements.push(wrap(dsRef(g.ds, "symbols"), `ep${g.key}`, ys.map((y, i) => symOf(s, g.x + offs[i], y, String(i)))));
        if (pts.length) {
          const mu = pts.reduce((a, v) => a + v, 0) / pts.length;
          const lw = g.width * 0.55;
          elements.push(wrap(dsRef(g.ds, "center"), `ec${g.key}`, <line x1={g.x - lw / 2} x2={g.x + lw / 2} y1={yPx(mu)} y2={yPx(mu)} stroke={s.centerColor} strokeWidth={s.centerWidth} />));
        }
        continue;
      }
      if (kind === "bar" || kind === "contingencyBar") {
        const y1 = yPx(e.center);
        if (okY(e.center))
          elements.push(
          wrap(dsRef(g.ds, "bar"), `bar${g.key}`, <rect x={g.x - g.width / 2} y={Math.min(y1, yBase)} width={g.width} height={Math.abs(yBase - y1)} fill={patternFill(g.ds)} fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? s.barBorderColor : "none"} strokeWidth={s.barBorderWidth} />),
        );
        // points first, then the error bar on top so its cap is never hidden by a point
        if (s.showSymbols && kind === "bar" && pts.length) {
          const ys = pts.map(yPx);
          const offs = pointOffsets(ys, g.width, s.symbolSize, f.pointLayout, g.ds + g.x);
          elements.push(wrap(dsRef(g.ds, "symbols"), `p${g.key}`, ys.map((y, i) => symOf(s, g.x + offs[i], y, String(i)))));
        }
        if (f.errorBar !== "none" && kind === "bar") elements.push(wrap(dsRef(g.ds, "error"), `eb${g.key}`, errBar(g.x, s, e.lo, e.hi, e.center, "e", g.width * 0.7, e.center < 0)));
      } else if (kind === "scatter") {
        const ys = pts.map(yPx);
        const offs = pointOffsets(ys, g.width, s.symbolSize, f.pointLayout, g.ds);
        if (s.showSymbols) elements.push(wrap(dsRef(g.ds, "symbols"), `p${g.key}`, ys.map((y, i) => symOf(s, g.x + offs[i], y, String(i)))));
        const center = f.centerLine === "median" ? sm.median : sm.mean;
        const lw = g.width * 0.55;
        elements.push(wrap(dsRef(g.ds, "center"), `cl${g.key}`, <line x1={g.x - lw / 2} x2={g.x + lw / 2} y1={yPx(center)} y2={yPx(center)} stroke={s.centerColor} strokeWidth={s.centerWidth} />));
        if (f.errorBar !== "none") {
          const ee = f.centerLine === "median" && f.errorBar !== "iqr" && f.errorBar !== "range" ? { ...e, lo: e.lo - e.center + center, hi: e.hi - e.center + center, center } : e;
          elements.push(wrap(dsRef(g.ds, "error"), `eb${g.key}`, errBar(g.x, s, ee.lo, ee.hi, ee.center, "e", g.width * 0.4)));
        }
      } else if (kind === "box") {
        if (pts.length < 1) continue;
        const sorted = sortedCopy(pts);
        const q1 = sm.q1;
        const q3 = sm.q3;
        const iqr = q3 - q1;
        let wlo = sorted[0];
        let whi = sorted[sorted.length - 1];
        if (f.boxWhiskers === "tukey") {
          wlo = sorted.find((v) => v >= q1 - 1.5 * iqr) ?? wlo;
          whi = [...sorted].reverse().find((v) => v <= q3 + 1.5 * iqr) ?? whi;
        } else if (f.boxWhiskers === "p10p90") {
          wlo = percentile(sorted, 0.1, true);
          whi = percentile(sorted, 0.9, true);
        } else if (f.boxWhiskers === "p5p95") {
          wlo = percentile(sorted, 0.05, true);
          whi = percentile(sorted, 0.95, true);
        }
        const bw = g.width;
        const stroke = s.barBorderColor === "#ffffff" ? s.color : s.barBorderColor;
        const sw = Math.max(0.5, s.barBorderWidth);
        elements.push(
          wrap(
            dsRef(g.ds, "bar"),
            `box${g.key}`,
            <g stroke={stroke} strokeWidth={sw}>
              <line x1={g.x} x2={g.x} y1={yPx(q3)} y2={yPx(whi)} />
              <line x1={g.x} x2={g.x} y1={yPx(q1)} y2={yPx(wlo)} />
              <line x1={g.x - bw * 0.25} x2={g.x + bw * 0.25} y1={yPx(whi)} y2={yPx(whi)} />
              <line x1={g.x - bw * 0.25} x2={g.x + bw * 0.25} y1={yPx(wlo)} y2={yPx(wlo)} />
              <rect x={g.x - bw / 2} y={Math.min(yPx(q3), yPx(q1))} width={bw} height={Math.max(0.5, Math.abs(yPx(q1) - yPx(q3)))} fill={patternFill(g.ds)} fillOpacity={s.barOpacity} />
              <line x1={g.x - bw / 2} x2={g.x + bw / 2} y1={yPx(sm.median)} y2={yPx(sm.median)} stroke={s.centerColor === "#000000" ? stroke : s.centerColor} strokeWidth={Math.max(sw * 1.6, s.centerWidth)} />
            </g>,
          ),
        );
        const outliers = f.boxWhiskers !== "minmax" ? pts.filter((v) => v < wlo || v > whi) : [];
        if (s.showSymbols) {
          const ys = pts.map(yPx);
          const offs = pointOffsets(ys, bw * 0.8, s.symbolSize * 0.9, f.pointLayout, g.ds);
          elements.push(wrap(dsRef(g.ds, "symbols"), `bp${g.key}`, ys.map((y, i) => symOf(s, g.x + offs[i], y, String(i), 0.85))));
        } else if (outliers.length)
          elements.push(
            wrap(
              dsRef(g.ds, "symbols"),
              `o${g.key}`,
              outliers.map((v, i) => <Sym key={i} shape={s.symbolShape} x={g.x} y={yPx(v)} size={s.symbolSize * 0.8} fill="none" stroke={stroke} sw={Math.max(0.8, s.symbolBorderWidth)} />),
            ),
          );
      } else if (kind === "violin") {
        if (pts.length < 2) continue;
        const lo = pts.reduce((a, b) => Math.min(a, b), Infinity);
        const hi = pts.reduce((a, b) => Math.max(a, b), -Infinity);
        const pad = (hi - lo) * 0.15 || 1;
        const grid = Array.from({ length: 60 }, (_, i) => lo - pad + ((hi - lo + 2 * pad) * i) / 59);
        const dens = kde(pts, grid);
        const maxD = Math.max(...dens);
        // extreme values (near the limits of the number range) give no usable density: draw no violin
        if (!(maxD > 0) || !Number.isFinite(maxD) || !grid.every(Number.isFinite) || !dens.every(Number.isFinite)) continue;
        const half = g.width / 2;
        const right = grid.map((v, i) => [g.x + (dens[i] / maxD) * half, yPx(v)] as [number, number]);
        const left = [...grid].reverse().map((v, i) => [g.x - (dens[grid.length - 1 - i] / maxD) * half, yPx(v)] as [number, number]);
        const d = "M" + [...right, ...left].map((p) => p.map((n) => n.toFixed(2)).join(",")).join("L") + "Z";
        const stroke = s.barBorderColor === "#ffffff" ? s.color : s.barBorderColor;
        const widthAt = (v: number) => (kde(pts, [v])[0] / maxD) * half;
        const qline = (v: number, dash: string, w: number, k: string) => {
          const hw = widthAt(v);
          return <line key={k} x1={g.x - hw} x2={g.x + hw} y1={yPx(v)} y2={yPx(v)} stroke={darken(s.color, 0.45)} strokeWidth={w} strokeDasharray={dash} />;
        };
        elements.push(
          wrap(dsRef(g.ds, "bar"), `vi${g.key}`, [
            <path key="v" clipPath={`url(#${clipId})`} d={d} fill={patternFill(g.ds)} fillOpacity={s.barOpacity} stroke={stroke} strokeWidth={s.barBorderWidth} />,
            ...(f.errorBar === "quartiles"
              ? [qline(sm.median, "4 2", Math.max(1.2, s.centerWidth), "m"), qline(sm.q1, "1.5 1.5", Math.max(0.8, aw), "q1"), qline(sm.q3, "1.5 1.5", Math.max(0.8, aw), "q3")]
              : []),
          ]),
        );
        if (f.errorBar !== "quartiles" && f.errorBar !== "none") {
          // center (mean, or median for median-based modes) plus an error bar inside the violin
          const vc = f.errorBar === "iqr" || f.errorBar === "range" ? sm.median : f.centerLine === "median" ? sm.median : sm.mean;
          const ve = f.errorBar === "iqr" || f.errorBar === "range" ? e : { lo: e.lo - e.center + vc, hi: e.hi - e.center + vc };
          const cw = Math.max(4, Math.min(widthAt(vc) * 0.9, g.width * 0.18));
          elements.push(
            wrap(dsRef(g.ds, "error"), `ve${g.key}`, [
              errBar(g.x, s, ve.lo, ve.hi, vc, "e", g.width * 0.2),
              <line key="c" x1={g.x - cw} x2={g.x + cw} y1={yPx(vc)} y2={yPx(vc)} stroke={s.centerColor === "#000000" ? darken(s.color, 0.45) : s.centerColor} strokeWidth={Math.max(1.2, s.centerWidth)} />,
            ]),
          );
        }
        if (s.showSymbols) {
          const ys = pts.map(yPx);
          const offs = pointOffsets(ys, g.width * 0.5, s.symbolSize * 0.8, "jitter", g.ds);
          elements.push(wrap(dsRef(g.ds, "symbols"), `vp${g.key}`, ys.map((y, i) => symOf(s, g.x + offs[i] * 0.6, y, String(i), 0.7))));
        }
      }
    }
    if (kind === "beforeAfter" && !grouped) {
      const rows = Math.max(0, ...groups.map((g) => g.rowValues?.length ?? 0));
      const lineNodes: React.ReactNode[][] = groups.map(() => []);
      const symNodes: React.ReactNode[][] = groups.map(() => []);
      for (let r = 0; r < rows; r++) {
        const pts = groups.map((g) => ({ x: g.x, v: g.rowValues?.[r] ?? null }));
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const s = st(groups[i].ds);
          if (s.lineShow !== false && okY(a.v) && okY(b.v))
            lineNodes[i].push(<line key={r} x1={a.x} x2={b.x} y1={yPx(a.v)} y2={yPx(b.v)} stroke={s.lineColor} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} />);
        }
        pts.forEach((p, i) => {
          if (okY(p.v) && st(groups[i].ds).showSymbols) symNodes[i].push(symOf(st(groups[i].ds), p.x, yPx(p.v), String(r)));
        });
      }
      groups.forEach((g, i) => lineNodes[i].length && elements.push(wrap(dsRef(g.ds, "line"), `bal${i}`, lineNodes[i])));
      groups.forEach((g, i) => symNodes[i].length && elements.push(wrap(dsRef(g.ds, "symbols"), `bas${i}`, symNodes[i])));
    }
    const so = ps("stackOutline");
    if (stacked && so.show && so.width! > 0 && stackCols.size) {
      const nodes: React.ReactNode[] = [];
      for (const [k, c] of stackCols) {
        const ys = [...c.edges].map(yPx).sort((a, b) => a - b);
        const x0 = c.x - c.w / 2;
        ys.slice(1, -1).forEach((y, i) => nodes.push(<line key={`${k}d${i}`} x1={x0} x2={x0 + c.w} y1={y} y2={y} stroke={so.color} strokeWidth={so.width} />));
        nodes.push(<rect key={`${k}o`} x={x0} y={ys[0]} width={c.w} height={ys[ys.length - 1] - ys[0]} fill="none" stroke={so.color} strokeWidth={so.width} />);
      }
      elements.push(wrap(partRef("stackOutline"), "stkout", nodes));
    }
  }

  // ---------------- XY body
  if (kind === "xy" && xA) {
    const logX = isLogScale(xF.scale);
    const [d0, d1] = xA.domain;
    curves.forEach((c, ci) => {
      if (c.ds >= t.datasets.length || c.ds === xErrDs) return;
      const s = st(c.ds);
      if (!s.fitShow) return;
      const yPx = yPxDs(c.ds);
      const okY = hasY2 && isRight(c.ds) ? okY2 : okYL;
      const lo = Math.max(c.xMin, Math.min(d0, d1));
      const hi = Math.min(c.xMax, Math.max(d0, d1));
      const n = 160;
      const sample: number[] = [];
      for (let i = 0; i <= n; i++) {
        const v = logX ? Math.pow(10, Math.log10(Math.max(lo, 1e-300)) + ((Math.log10(hi) - Math.log10(Math.max(lo, 1e-300))) * i) / n) : lo + ((hi - lo) * i) / n;
        sample.push(v);
      }
      const pb = predBandOf(c);
      if (s.predShow && pb) {
        const a = d3area<number>()
          .x((v) => xPx(v))
          .y0((v) => yPx(pb(v)[0]))
          .y1((v) => yPx(pb(v)[1]))
          .defined((v) => Number.isFinite(pb(v)[0]) && Number.isFinite(pb(v)[1]))(sample);
        if (a) elements.push(wrap(dsRef(c.ds, "band"), `pband${ci}`, <path d={a} fill={s.predColor} fillOpacity={s.predOpacity} stroke="none" clipPath={`url(#${clipId})`} />));
      }
      if (s.bandShow && c.band) {
        const a = d3area<number>()
          .x((v) => xPx(v))
          .y0((v) => yPx(c.band!(v)[0]))
          .y1((v) => yPx(c.band!(v)[1]))
          .defined((v) => Number.isFinite(c.band!(v)[0]))(sample);
        if (a) elements.push(wrap(dsRef(c.ds, "band"), `band${ci}`, <path d={a} fill={s.bandColor} fillOpacity={s.bandOpacity} stroke="none" clipPath={`url(#${clipId})`} />));
      }
      const ln = d3line<number>()
        .x((v) => xPx(v))
        .y((v) => yPx(c.predict(v)))
        .defined((v) => okY(c.predict(v)) && okX(v))(sample);
      if (ln)
        elements.push(
          wrap(dsRef(c.ds, "fit"), `fit${ci}`, [
            interactive ? <path key="h" d={ln} fill="none" stroke="transparent" strokeWidth={Math.max(8, s.fitWidth + 6)} clipPath={`url(#${clipId})`} /> : null,
            <path key="l" d={ln} fill="none" stroke={s.fitColor} strokeWidth={s.fitWidth} strokeDasharray={dashArray(s.fitDash, s.fitWidth)} clipPath={`url(#${clipId})`} />,
          ]),
        );
    });
    for (const sr of xySeries) {
      const s = st(sr.ds);
      const yPx = yPxDs(sr.ds);
      if (s.lineShow && sr.means.length > 1) {
        const sorted = [...sr.means].sort((a, b) => a.x - b.x);
        const ln = d3line<{ x: number; y: number }>()
          .x((p) => xPx(p.x))
          .y((p) => yPx(p.y))(sorted);
        if (ln)
          elements.push(
            wrap(dsRef(sr.ds, "line"), `cl${sr.ds}`, [
              interactive ? <path key="h" d={ln} fill="none" stroke="transparent" strokeWidth={Math.max(8, s.lineWidth + 6)} /> : null,
              <path key="l" d={ln} fill="none" stroke={s.lineColor} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} />,
            ]),
          );
      }
      // horizontal (X) error bars from the chosen data set
      const xeb = sr.means.filter((p) => p.xe > 0);
      if (xeb.length) {
        const cap = s.errorCapWidth;
        elements.push(
          wrap(
            dsRef(sr.ds, "error"),
            `xxe${sr.ds}`,
            xeb.map((p, i) => {
              const y = yPx(p.y);
              const x0 = xPx(okX(p.x - p.xe) ? p.x - p.xe : p.x);
              const x1 = xPx(okX(p.x + p.xe) ? p.x + p.xe : p.x);
              return (
                <g key={i} stroke={s.errorColor} strokeWidth={s.errorWidth} fill="none">
                  <line x1={x0} x2={x1} y1={y} y2={y} />
                  {cap > 0 && <line x1={x0} x2={x0} y1={y - cap / 2} y2={y + cap / 2} />}
                  {cap > 0 && <line x1={x1} x2={x1} y1={y - cap / 2} y2={y + cap / 2} />}
                </g>
              );
            }),
          ),
        );
      }
      if (f.errorBar === "none") {
        if (s.showSymbols) elements.push(wrap(dsRef(sr.ds, "symbols"), `xp${sr.ds}`, sr.points.map((p, i) => symOf(s, xPx(p.x), yPx(p.y), String(i)))));
      } else {
        elements.push(wrap(dsRef(sr.ds, "error"), `xe${sr.ds}`, sr.means.filter((p) => p.hi > p.lo).map((p, i) => errBar(xPx(p.x), s, p.lo, p.hi, p.y, String(i), undefined, false, yPx))));
        if (s.showSymbols) elements.push(wrap(dsRef(sr.ds, "symbols"), `xm${sr.ds}`, sr.means.map((p, i) => symOf(s, xPx(p.x), yPx(p.y), String(i), 1.1))));
      }
    }
  }

  // ---------------- KM body
  if (kind === "km" && xA) {
    const toD = (pts: Array<[number, number]>) => pts.map(([x, y]) => `${xPx(x).toFixed(2)},${yPx(y).toFixed(2)}`).join("L");
    for (const sr of kmSeries) {
      const s = st(sr.ds);
      if (s.bandShow) {
        const d = "M" + toD(sr.upper) + "L" + toD([...sr.lower].reverse()) + "Z";
        elements.push(wrap(dsRef(sr.ds, "band"), `kmb${sr.ds}`, <path d={d} fill={s.bandColor} fillOpacity={s.bandOpacity} stroke="none" clipPath={`url(#${clipId})`} />));
      }
    }
    for (const sr of kmSeries) {
      const s = st(sr.ds);
      const d = "M" + toD(sr.path);
      elements.push(
        wrap(dsRef(sr.ds, "line"), `km${sr.ds}`, [
          interactive ? <path key="h" d={d} fill="none" stroke="transparent" strokeWidth={Math.max(8, s.lineWidth + 6)} clipPath={`url(#${clipId})`} /> : null,
          <path key="l" d={d} fill="none" stroke={s.lineColor} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} clipPath={`url(#${clipId})`} />,
        ]),
      );
      if (f.showCensorTicks && s.showSymbols) {
        const half = Math.max(2, s.symbolSize * 0.8);
        const cstyle = f.kmCensorStyle ?? "auto";
        const asTick = cstyle === "tick" || (cstyle === "auto" && (s.symbolShape === "plus" || s.symbolShape === "none"));
        elements.push(
          wrap(
            dsRef(sr.ds, "symbols"),
            `ck${sr.ds}`,
            sr.ticks.map(([x, y], i) =>
              asTick ? (
                <line key={i} x1={xPx(x)} x2={xPx(x)} y1={yPx(y) - half} y2={yPx(y) + half} stroke={s.lineColor} strokeWidth={Math.max(1, s.lineWidth * 0.8)} />
              ) : (
                symOf(s, xPx(x), yPx(y), String(i), 0.8)
              ),
            ),
          ),
        );
      }
    }
  }

  // ---------------- heat map
  if (isHeat && nRows > 0) {
    const pal = f.heatPalette ?? "viridis";
    const span = heatHi - heatLo || 1;
    const ch = plotH / heatRows;
    const hd = f.heatDecimals != null && f.heatDecimals >= 0 ? Math.min(10, Math.round(f.heatDecimals)) : null;
    const heatLabel = (v: number) => (hd != null ? v.toFixed(hd) : isCorr ? v.toFixed(2) : valueLabel(v, yF));
    const hc = ps("heatCells");
    t.datasets.forEach((_, ds) => {
      const cells: React.ReactNode[] = [];
      for (let r = 0; r < nRows; r++) {
        const v = heat[r]?.[ds];
        const x = ds * band;
        const y = r * ch;
        const col = Number.isFinite(v) ? heatColor((v - heatLo) / span, pal) : hc.fill!;
        cells.push(<rect key={`c${r}`} x={x} y={y} width={band} height={ch} fill={col} stroke={hc.width! > 0 ? hc.color : "none"} strokeWidth={hc.width} />);
        if (f.heatShowValues && Number.isFinite(v))
          cells.push(
            <text key={`t${r}`} x={x + band / 2} y={y + ch / 2} fontSize={Math.min(fs * 0.85, ch * 0.6, band / 3)} fontFamily={ff} textAnchor="middle" dy={Math.min(fs * 0.85, ch * 0.6, band / 3) * 0.35} fill={textOn(col)}>
              {heatLabel(v)}
            </text>,
          );
      }
      elements.push(wrap(dsRef(ds, "bar"), `hm${ds}`, cells));
    });
    // color bar
    const gradId = `hg-${gid}`;
    const stops = Array.from({ length: 11 }, (_, i) => i / 10);
    defs.push(
      <linearGradient key={gradId} id={gradId} x1="0" y1="1" x2="0" y2="0">
        {stops.map((v) => (
          <stop key={v} offset={v} stopColor={heatColor(v, pal)} />
        ))}
      </linearGradient>,
    );
    const bx = plotW + 12;
    const bh = Math.min(plotH, 160);
    const by = (plotH - bh) / 2;
    const cb = ps("colorBar");
    if (cb.show)
      elements.push(
        wrap(partRef("colorBar"), "colorbar", [
          <rect key="r" x={bx} y={by} width={10} height={bh} fill={`url(#${gradId})`} stroke={cb.color} strokeWidth={0.5} />,
          ...[heatHi, (heatLo + heatHi) / 2, heatLo].map((v, i) => (
            <text key={i} x={bx + 14} y={by + (i * bh) / 2} fontSize={cb.fontSize} fontFamily={ff} dy={cb.fontSize! * 0.35} fill={cb.color}>
              {Number.isFinite(v) ? heatLabel(v) : ""}
            </text>
          )),
        ]),
      );
  }

  // ---------------- histogram
  if (hist && xA) {
    const K = hist.series.length;
    hist.series.forEach((sr, k) => {
      const s = st(sr.ds);
      if (f.histCumulative) {
        const pts = sr.y.map((y, b) => ({ x: hist!.start + (b + 1) * hist!.w, y }));
        const d = "M" + [{ x: hist!.start, y: 0 }, ...pts].map((p) => `${xPx(p.x).toFixed(2)},${yPx(p.y).toFixed(2)}`).join("L");
        elements.push(wrap(dsRef(sr.ds, "line"), `hcl${sr.ds}`, <path d={d} fill="none" stroke={s.lineColor} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} />));
        if (s.showSymbols) elements.push(wrap(dsRef(sr.ds, "symbols"), `hcs${sr.ds}`, pts.map((p, i) => symOf(s, xPx(p.x), yPx(p.y), String(i)))));
        return;
      }
      const bars = sr.y.map((y, b) => {
        const x0 = hist!.start + b * hist!.w + (K > 1 ? (k * hist!.w) / K : 0);
        const x1 = K > 1 ? x0 + hist!.w / K : x0 + hist!.w;
        const px0 = xPx(x0);
        const px1 = xPx(x1);
        return y > 0 && okY(y) && okX(x0) && okX(x1) ? <rect key={b} x={Math.min(px0, px1)} y={yPx(y)} width={Math.abs(px1 - px0)} height={Math.max(0, yBase - yPx(y))} fill={patternFill(sr.ds)} fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? s.barBorderColor : "none"} strokeWidth={s.barBorderWidth} /> : null;
      });
      elements.push(wrap(dsRef(sr.ds, "bar"), `hb${sr.ds}`, bars));
    });
  }

  // ---------------- QQ plot
  if (kind === "qq" && xA) {
    const [d0, d1] = xA.domain;
    const lo = Math.max(Math.min(d0, d1), Math.min(...yA.domain));
    const hi = Math.min(Math.max(d0, d1), Math.max(...yA.domain));
    elements.push(refLine("qqline", xPx(lo), yPx(lo), xPx(hi), yPx(hi)));
    for (const sr of qqSeries) {
      const s = st(sr.ds);
      elements.push(wrap(dsRef(sr.ds, "symbols"), `qq${sr.ds}`, sr.pts.map((p, i) => symOf(s, xPx(p.x), yPx(p.y), String(i)))));
    }
  }

  // ---------------- volcano plot
  if (kind === "volcano" && xA) {
    const thrY = -Math.log10(volcanoP);
    const gs = ps("volcanoGuides");
    if (gs.show) {
      const guide = { stroke: gs.color, strokeWidth: gs.width, strokeDasharray: dashArray(gs.dash, gs.width!) };
      const gl = [<line key="vthr" x1={0} x2={plotW} y1={yPx(thrY)} y2={yPx(thrY)} {...guide} />];
      if (volcanoDiff > 0) {
        gl.push(<line key="vd1" x1={xPx(volcanoDiff)} x2={xPx(volcanoDiff)} y1={0} y2={plotH} {...guide} />);
        gl.push(<line key="vd2" x1={xPx(-volcanoDiff)} x2={xPx(-volcanoDiff)} y1={0} y2={plotH} {...guide} />);
      }
      elements.push(wrap(partRef("volcanoGuides"), "vguides", gl));
    }
    const ns = ps("volcanoNS");
    const up = st(0);
    const down = st(1);
    const groupsV: Array<[number, ResolvedStyle | null]> = [
      [0, null],
      [-1, down],
      [1, up],
    ];
    for (const [dir, s] of groupsV) {
      const pts = volcano.filter((p) => p.dir === dir);
      if (!pts.length || (dir === 0 && !ns.show)) continue;
      const nodes = pts.map((p, i) =>
        s ? symOf(s, xPx(p.x), yPx(p.y), String(i)) : <Sym key={i} shape="circle" x={xPx(p.x)} y={yPx(p.y)} size={ns.size!} fill={ns.fill!} stroke={ns.color!} sw={0.5} />,
      );
      elements.push(wrap(dir === 0 ? partRef("volcanoNS") : dsRef(dir === 1 ? 0 : 1, "symbols"), `v${dir}`, nodes));
    }
    // Label the most significant points, nudging labels apart so they do not overlap
    const ls = ps("pointLabels");
    const lfsV = ls.fontSize!;
    const placedV: Array<{ x0: number; x1: number; y: number }> = [];
    const labelNodes: React.ReactNode[] = [];
    volcano
      .filter((p) => p.dir !== 0 && ls.show)
      .sort((a, b) => b.y - a.y)
      .slice(0, Math.max(0, Math.round(ls.count ?? 15)))
      .forEach((p, i) => {
        const right = p.x >= 0;
        const px = xPx(p.x) + (right ? 5 : -5);
        const w = textW(p.label, lfsV);
        const x0 = right ? px : px - w;
        const x1 = right ? px + w : px;
        let y = yPx(p.y) + lfsV * 0.35;
        for (let guard = 0; guard < 30; guard++) {
          const hitL = placedV.find((q) => !(x1 < q.x0 || x0 > q.x1) && Math.abs(q.y - y) < lfsV * 1.05);
          if (!hitL) break;
          y = hitL.y + lfsV * 1.1;
        }
        placedV.push({ x0, x1, y });
        labelNodes.push(
          <text key={`vl${i}`} x={px} y={y} fontSize={lfsV} fontFamily={ff} textAnchor={right ? "start" : "end"} fill={ls.color}>
            {p.label}
          </text>,
        );
      });
    if (labelNodes.length) elements.push(wrap(partRef("pointLabels"), "vlabels", labelNodes));
  }

  // ---------------- ROC curve
  if (roc && xA) {
    const s = st(1);
    elements.push(refLine("rocdiag", xPx(0), yPx(0), xPx(100), yPx(100)));
    const d = "M" + roc.pts.map((p) => `${xPx(p.x).toFixed(2)},${yPx(p.y).toFixed(2)}`).join("L");
    elements.push(wrap(dsRef(1, "line"), "rocl", <path d={d} fill="none" stroke={s.lineColor} strokeWidth={Math.max(1.5, s.lineWidth)} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} />));
    const auc = ps("statLabel");
    if (auc.show)
      elements.push(
      wrap(partRef("statLabel"), "rocauc", <text x={xPx(96)} y={yPx(6)} fontSize={auc.fontSize} fontFamily={ff} textAnchor="end" fill={auc.color}>
        {`AUC = ${roc.auc.toFixed(3)}`}
      </text>),
    );
  }

  // ---------------- residual plot
  if (kind === "residuals" && xA) {
    elements.push(refLine("r0", 0, yPx(0), plotW, yPx(0)));
    for (const sr of resid) {
      const s = st(sr.ds);
      elements.push(wrap(dsRef(sr.ds, "symbols"), `rs${sr.ds}`, sr.pts.map((p, i) => symOf(s, xPx(p.x), yPx(p.y), String(i)))));
    }
    if (!resid.length)
      elements.push(
        <text key="rnone" x={plotW / 2} y={plotH / 2} fontSize={fs * 0.9} fontFamily={ff} textAnchor="middle" fill="#888">
          Fit a curve or regression line to see residuals
        </text>,
      );
  }

  // ---------------- pie / donut
  if (isPie && pieSlices.length) {
    const total = pieSlices.reduce((a, p) => a + p.value, 0);
    const cx = plotW / 2;
    const cy = plotH / 2;
    const R = Math.max(10, Math.min(plotW, plotH) / 2 - 4);
    const r0 = kind === "donut" ? R * 0.55 : 0;
    let ang = -Math.PI / 2;
    pieSlices.forEach((p) => {
      const s = st(p.ds);
      const a0 = ang;
      const a1 = ang + (2 * Math.PI * p.value) / total;
      ang = a1;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const pt = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
      const full = pieSlices.length === 1;
      const d = full
        ? r0 > 0
          ? `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}ZM${cx - r0},${cy}A${r0},${r0} 0 1 0 ${cx + r0},${cy}A${r0},${r0} 0 1 0 ${cx - r0},${cy}Z`
          : `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}Z`
        : r0 > 0
          ? `M${pt(R, a0)}A${R},${R} 0 ${large} 1 ${pt(R, a1)}L${pt(r0, a1)}A${r0},${r0} 0 ${large} 0 ${pt(r0, a0)}Z`
          : `M${cx},${cy}L${pt(R, a0)}A${R},${R} 0 ${large} 1 ${pt(R, a1)}Z`;
      const mid = (a0 + a1) / 2;
      const lr = r0 > 0 ? (R + r0) / 2 : R * 0.62;
      const mode = f.pieLabels ?? "percent";
      const frac = p.value / total;
      const pd = f.pieDecimals != null && f.pieDecimals >= 0 ? Math.min(10, Math.round(f.pieDecimals)) : null;
      const label = mode === "percent" ? `${(100 * frac).toFixed(pd ?? (frac < 0.1 ? 1 : 0))}%` : mode === "value" ? (pd != null ? p.value.toFixed(pd) : valueLabel(p.value, f.yAxis)) : mode === "label" ? dsLabel(p.ds) : "";
      const fillCol = s.barFill === "none" ? "#ffffff" : s.barFill;
      elements.push(
        wrap(dsRef(p.ds, "bar"), `pie${p.ds}`, [
          <path key="p" d={d} fill={patternFill(p.ds)} fillRule="evenodd" fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? (s.barBorderColor === s.color ? "#ffffff" : s.barBorderColor) : "none"} strokeWidth={Math.max(0.5, s.barBorderWidth)} />,
          label && frac > 0.03 ? (
            <text key="t" x={cx + lr * Math.cos(mid)} y={cy + lr * Math.sin(mid)} fontSize={fs * 0.9} fontFamily={ff} textAnchor="middle" dy={fs * 0.9 * 0.35} fill={textOn(fillCol)} fontWeight="bold">
              {label}
            </text>
          ) : null,
        ]),
      );
    });
  }

  // Nodes drawn outside the clipped data area (axes and labels right of the plot)
  const sideNodes: React.ReactNode[] = [];
  const num3 = (v: number) => String(Number(v.toPrecision(3)));

  // ---------------- bubble plot
  if (bubbles && xA) {
    const s0 = st(0);
    const span = bubbles.cHi - bubbles.cLo || 1;
    const pal = f.heatPalette ?? "viridis";
    const nodes = [...bubbles.rows]
      .sort((a, b) => Math.abs(b.size) - Math.abs(a.size))
      .map((b, i) => {
        const d = bubbleDiameter(b.size, bubbles!.maxAbs, bubbleMaxD);
        const col = b.color != null ? heatColor((b.color - bubbles!.cLo) / span, pal) : s0.color;
        return <circle key={i} cx={xPx(b.x)} cy={yPx(b.y)} r={d / 2} fill={b.size < 0 ? "none" : col} fillOpacity={s0.barOpacity < 1 ? s0.barOpacity : 0.7} stroke={darken(col, 0.3)} strokeWidth={Math.max(0.5, s0.symbolBorderWidth)} />;
      });
    elements.push(wrap(dsRef(0, "symbols"), "bubbles", nodes));
    if (bubbleKeyW > 0) {
      const kx = plotW + 12 + y2W + estW + forestW;
      let ky = 0;
      sideNodes.push(
        <text key="bkt" x={kx} y={ky + bubbleKeyFs} fontSize={bubbleKeyFs} fontFamily={ff} fontWeight="bold" fill="#000">
          {bubbleTitle(bubbles.sizeVar)}
        </text>,
      );
      ky += bubbleKeyFs * 1.6;
      bubbleKeyVals.forEach((v, i) => {
        const d = bubbleDiameter(v, bubbles!.maxAbs, bubbleMaxD);
        sideNodes.push(<circle key={`bk${i}`} cx={kx + bubbleMaxD / 2} cy={ky + bubbleMaxD / 2} r={d / 2} fill="none" stroke="#555" strokeWidth={0.75} />);
        sideNodes.push(
          <text key={`bkl${i}`} x={kx + bubbleMaxD + 6} y={ky + bubbleMaxD / 2 + bubbleKeyFs * 0.35} fontSize={bubbleKeyFs} fontFamily={ff} fill="#000">
            {String(v)}
          </text>,
        );
        ky += Math.max(bubbleMaxD * (i === 0 ? 1 : 0.6), bubbleKeyFs * 1.2) + 6;
      });
      if (bubbles.colorVar != null) {
        const gradId = `bg-${gid}`;
        defs.push(
          <linearGradient key={gradId} id={gradId} x1="0" y1="1" x2="0" y2="0">
            {Array.from({ length: 11 }, (_, i) => i / 10).map((v) => (
              <stop key={v} offset={v} stopColor={heatColor(v, pal)} />
            ))}
          </linearGradient>,
        );
        ky += 4;
        sideNodes.push(
          <text key="bct" x={kx} y={ky + bubbleKeyFs} fontSize={bubbleKeyFs} fontFamily={ff} fontWeight="bold" fill="#000">
            {bubbleTitle(bubbles.colorVar)}
          </text>,
        );
        ky += bubbleKeyFs * 1.5;
        const bh = Math.max(30, Math.min(90, plotH - ky));
        sideNodes.push(<rect key="bcb" x={kx} y={ky} width={10} height={bh} fill={`url(#${gradId})`} stroke="#000" strokeWidth={0.5} />);
        sideNodes.push(
          <text key="bch" x={kx + 14} y={ky + bubbleKeyFs * 0.7} fontSize={bubbleKeyFs} fontFamily={ff} fill="#000">
            {num3(bubbles.cHi)}
          </text>,
          <text key="bcl" x={kx + 14} y={ky + bh} fontSize={bubbleKeyFs} fontFamily={ff} fill="#000">
            {num3(bubbles.cLo)}
          </text>,
        );
      }
    }
  }

  // ---------------- Bland-Altman plot
  if (ba && xA) {
    const s0 = st(0);
    const lineW = Math.max(0.75, aw);
    const lines: Array<[number, string, string | undefined]> = [
      [ba.upper, `+1.96 SD: ${num3(ba.upper)}`, "5 3"],
      [ba.bias, `Bias: ${num3(ba.bias)}`, undefined],
      [ba.lower, `-1.96 SD: ${num3(ba.lower)}`, "5 3"],
    ];
    if (!yLogAxis && Math.min(...yA.domain) < 0 && Math.max(...yA.domain) > 0) elements.push(refLine("ba0", 0, yPx(0), plotW, yPx(0), { color: "#bbbbbb", width: 0.6, dash: "solid" }));
    const lim = ps("baLimits");
    lines.forEach(([v, label, dash], i) => {
      if (!okY(v) || (i !== 1 && !lim.show)) return;
      const col = i === 1 ? s0.lineColor : lim.color!;
      const lw = i === 1 ? lineW : lim.width!;
      elements.push(
        wrap(i === 1 ? dsRef(0, "line") : partRef("baLimits"), `bal${i}`, [
          <line key="l" x1={0} x2={plotW} y1={yPx(v)} y2={yPx(v)} stroke={col} strokeWidth={lw} strokeDasharray={i === 1 ? dash : dashArray(lim.dash, lw)} />,
          <text key="t" x={plotW - 3} y={yPx(v) - 3} fontSize={fs * 0.8} fontFamily={ff} textAnchor="end" fill={col}>
            {label}
          </text>,
        ]),
      );
    });
    elements.push(wrap(dsRef(0, "symbols"), "bapts", ba.points.filter((p) => okX(p.mean) && okY(p.diff)).map((p, i) => symOf(s0, xPx(p.mean), yPx(p.diff), String(i)))));
  }
  if (kind === "blandAltman" && !ba)
    elements.push(
      <text key="banone" x={plotW / 2} y={plotH / 2} fontSize={fs * 0.9} fontFamily={ff} textAnchor="middle" fill="#888">
        Enter paired values in data sets A and B
      </text>,
    );

  // ---------------- cumulative distribution (step plot)
  if (kind === "ecdf" && xA) {
    const [d0, d1] = [Math.min(...xA.domain), Math.max(...xA.domain)];
    for (const sr of ecdf) {
      const s = st(sr.ds);
      const pts: Array<[number, number]> = [[okX(d0) ? Math.min(d0, sr.steps[0].x) : sr.steps[0].x, 0]];
      let prev = 0;
      for (const q of sr.steps) {
        pts.push([q.x, prev], [q.x, q.p]);
        prev = q.p;
      }
      pts.push([Math.max(d1, sr.steps[sr.steps.length - 1].x), prev]);
      const d = "M" + pts.map(([x, y]) => `${xPx(x).toFixed(2)},${yPx(y).toFixed(2)}`).join("L");
      if (s.lineShow)
        elements.push(
          wrap(dsRef(sr.ds, "line"), `ecdf${sr.ds}`, [
            interactive ? <path key="h" d={d} fill="none" stroke="transparent" strokeWidth={Math.max(8, s.lineWidth + 6)} clipPath={`url(#${clipId})`} /> : null,
            <path key="l" d={d} fill="none" stroke={s.lineColor} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} clipPath={`url(#${clipId})`} />,
          ]),
        );
      if (s.showSymbols) elements.push(wrap(dsRef(sr.ds, "symbols"), `ecdfs${sr.ds}`, sr.steps.map((q, i) => symOf(s, xPx(q.x), yPx(q.p), String(i), 0.8))));
    }
  }

  // ---------------- forest plot
  if (isForest && xA) {
    const s0 = st(0);
    const rowH = plotH / forestN;
    if (okX(forestNull)) elements.push(refLine("fnull", xPx(forestNull), 0, xPx(forestNull), plotH));
    const ws = forestRows.map((r) => (r.weight != null && r.weight > 0 ? r.weight : NaN));
    const wMax = Math.max(0, ...ws.filter(Number.isFinite));
    const nodes: React.ReactNode[] = [];
    forestRows.forEach((r, i) => {
      const y = yPx(i + 0.5);
      const x0 = xPx(okX(r.lower) ? r.lower : r.estimate);
      const x1 = xPx(okX(r.upper) ? r.upper : r.estimate);
      const xe = xPx(r.estimate);
      if (r.summary) {
        const h = Math.min(rowH * 0.35, 8);
        nodes.push(<path key={`d${i}`} d={`M${x0},${y}L${xe},${y - h}L${x1},${y}L${xe},${y + h}Z`} fill={s0.color} stroke={darken(s0.color, 0.35)} strokeWidth={0.75} />);
        return;
      }
      nodes.push(<line key={`l${i}`} x1={x0} x2={x1} y1={y} y2={y} stroke={s0.errorColor} strokeWidth={s0.errorWidth} />);
      const cap = Math.min(s0.errorCapWidth, rowH * 0.5);
      if (cap > 0) nodes.push(<path key={`c${i}`} d={`M${x0},${y - cap / 2}V${y + cap / 2}M${x1},${y - cap / 2}V${y + cap / 2}`} stroke={s0.errorColor} strokeWidth={s0.errorWidth} fill="none" />);
      const size = Number.isFinite(ws[i]) && wMax > 0 ? Math.max(3, s0.symbolSize * 1.8 * Math.sqrt(ws[i] / wMax)) : s0.symbolSize * 1.2;
      nodes.push(<Sym key={`s${i}`} shape={s0.symbolShape === "circle" ? "square" : s0.symbolShape} x={xe} y={y} size={size} fill={s0.symbolFill} stroke={s0.symbolBorderColor} sw={s0.symbolBorderWidth} />);
    });
    elements.push(wrap(dsRef(0, "symbols"), "forest", nodes));
    if (forestTexts.length)
      forestTexts.forEach((txt, i) =>
        sideNodes.push(
          <text key={`fv${i}`} x={plotW + 10 + y2W + estW} y={yPx(i + 0.5) + forestFs * 0.35} fontSize={forestFs} fontFamily={ff} fill="#000" fontWeight={forestRows[i]?.summary ? "bold" : "normal"}>
            {txt}
          </text>,
        ),
      );
    if (!forestRows.length)
      elements.push(
        <text key="fnone" x={plotW / 2} y={plotH / 2} fontSize={fs * 0.9} fontFamily={ff} textAnchor="middle" fill="#888">
          No estimates to show
        </text>,
      );
  }

  // ---------------- estimation plot: mean difference on a floating axis
  if (est && isEstimation && groups.length >= 2) {
    const sB = st(1);
    const yd = (d: number) => yPx(est!.meanA + d);
    const axX = plotW;
    const dotX = catW + (plotW - catW) * 0.45;
    const guide = { stroke: "#9a9a9a", strokeWidth: Math.max(0.5, aw * 0.6), strokeDasharray: "3 2" };
    sideNodes.push(<line key="eg0" x1={groups[0].x} x2={axX} y1={yPx(est.meanA)} y2={yPx(est.meanA)} {...guide} />);
    sideNodes.push(<line key="eg1" x1={groups[1].x} x2={axX} y1={yPx(est.meanB)} y2={yPx(est.meanB)} {...guide} />);
    sideNodes.push(
      wrap(dsRef(1, "error"), "ediff", [
        <line key="ci" x1={dotX} x2={dotX} y1={yd(est.lower)} y2={yd(est.upper)} stroke={sB.errorColor === "#000000" ? darken(sB.color, 0.3) : sB.errorColor} strokeWidth={Math.max(1.2, sB.errorWidth * 1.4)} />,
        <circle key="pt" cx={dotX} cy={yd(est.diff)} r={Math.max(2.5, sB.symbolSize * 0.75)} fill={sB.color} stroke={darken(sB.color, 0.35)} strokeWidth={0.75} />,
      ]),
    );
    if (estTicks.length) {
      const ySw = yF.thickness ?? aw;
      const lo = Math.min(...estTicks.map(yd));
      const hi = Math.max(...estTicks.map(yd));
      sideNodes.push(<line key="eax" x1={axX} x2={axX} y1={lo} y2={hi} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
      estTicks.forEach((d, i) => {
        sideNodes.push(<line key={`et${i}`} x1={axX} x2={axX + 5} y1={yd(d)} y2={yd(d)} stroke={yF.color} strokeWidth={ySw} />);
        sideNodes.push(<RichText key={`el${i}`} text={estLabels[i]} x={axX + 9} y={yd(d)} fontSize={yLabelFs} fontFamily={ff} anchor="start" baseline="middle" fill={yF.labelColor} />);
      });
      const tx = axX + 9 + Math.max(0, ...estLabels.map((l) => textW(l, yLabelFs))) + yTitleFs * 0.9;
      sideNodes.push(<RichText key="etitle" text={estTitle} x={tx} y={(lo + hi) / 2} fontSize={yTitleFs} fontFamily={ff} rotate={90} weight={yF.titleBold ? "bold" : "normal"} fill={yF.titleColor} />);
    }
  }

  // ---------------- reference lines (additional ticks / lines)
  const refNodes: React.ReactNode[] = [];
  yF.refLines.forEach((r) => {
    const y = yPx(r.value);
    if (y < -0.5 || y > plotH + 0.5) return;
    refNodes.push(
      wrap({ type: "axis", axis: "y" }, `ry${r.id}`, [
        <line key="l" x1={0} x2={plotW} y1={y} y2={y} stroke={r.color} strokeWidth={r.width} strokeDasharray={dashArray(r.dash, r.width)} />,
        r.label ? <RichText key="t" text={r.label} x={plotW - 2} y={y - 3} fontSize={fs * 0.85} fontFamily={ff} anchor="end" fill={r.color} /> : null,
      ]),
    );
  });
  if (xA)
    xF.refLines.forEach((r) => {
      const x = xPx(r.value);
      if (x < -0.5 || x > plotW + 0.5) return;
      refNodes.push(
        wrap({ type: "axis", axis: "x" }, `rx${r.id}`, [
          <line key="l" x1={x} x2={x} y1={0} y2={plotH} stroke={r.color} strokeWidth={r.width} strokeDasharray={dashArray(r.dash, r.width)} />,
          r.label ? <RichText key="t" text={r.label} x={x + 3} y={fs} fontSize={fs * 0.85} fontFamily={ff} anchor="start" fill={r.color} /> : null,
        ]),
      );
    });

  // ---------------- axes
  const drawLines = f.frame !== "none" && !isHeat && !isPie;
  const breakMarks = (vertical: boolean, at: number, gap: number, pos: number, color: string, sw: number, k: string) => {
    const s = 4;
    const a = at - gap / 2;
    const b = at + gap / 2;
    return vertical ? (
      <g key={k} stroke={color} strokeWidth={sw}>
        <line x1={pos - s} x2={pos + s} y1={a + 2} y2={a - 2} />
        <line x1={pos - s} x2={pos + s} y1={b + 2} y2={b - 2} />
      </g>
    ) : (
      <g key={k} stroke={color} strokeWidth={sw}>
        <line x1={a - 2} x2={a + 2} y1={pos + s} y2={pos - s} />
        <line x1={b - 2} x2={b + 2} y1={pos + s} y2={pos - s} />
      </g>
    );
  };

  // Y axis
  const yAxisNodes: React.ReactNode[] = [];
  const ySw = yF.thickness ?? aw;
  if (yShow) {
    const [o, inw] = tickExtent(yF, yF.tickLength);
    const [mo, mi] = tickExtent(yF, yF.minorTickLength);
    if (interactive) yAxisNodes.push(<rect key="hit" x={yAxisX - o - 4 - maxYLabel} y={-4} width={o + 8 + maxYLabel} height={plotH + 8} fill="transparent" />);
    if (drawLines) {
      if (yA.breakAt != null) {
        const a = Math.min(yA.breakAt - yA.breakGap! / 2, yA.breakAt + yA.breakGap! / 2);
        const b = Math.max(yA.breakAt - yA.breakGap! / 2, yA.breakAt + yA.breakGap! / 2);
        yAxisNodes.push(<line key="ya1" x1={yAxisX} x2={yAxisX} y1={0} y2={a} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
        yAxisNodes.push(<line key="ya2" x1={yAxisX} x2={yAxisX} y1={b} y2={plotH} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
        yAxisNodes.push(breakMarks(true, yA.breakAt, yA.breakGap!, yAxisX, yF.color, ySw, "ybrk"));
      } else yAxisNodes.push(<line key="ya" x1={yAxisX} x2={yAxisX} y1={0} y2={plotH} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
      yTickVals.forEach((v, i) => {
        const y = yPx(v);
        if (o || inw) yAxisNodes.push(<line key={`yt${i}`} x1={yAxisX - o} x2={yAxisX + inw} y1={y} y2={y} stroke={yF.color} strokeWidth={ySw} />);
      });
      yA.minor.forEach((v, i) => {
        const y = yPx(v);
        if (y < 0 || y > plotH || !(mo || mi)) return;
        yAxisNodes.push(<line key={`ytm${i}`} x1={yAxisX - mo} x2={yAxisX + mi} y1={y} y2={y} stroke={yF.color} strokeWidth={ySw * 0.8} />);
      });
    }
    if (yF.showLabels)
      yTickVals.forEach((v, i) =>
        yAxisNodes.push(<RichText key={`yl${i}`} text={yLabels[i]} x={yAxisX - o - 4 - yLabelGap} y={yPx(v)} fontSize={yLabelFs} fontFamily={ff} anchor="end" baseline="middle" weight={yF.labelBold ? "bold" : "normal"} fill={yF.labelColor} />),
      );
  }
  if (f.frame === "box" && !y2A) {
    yAxisNodes.push(<line key="boxr" x1={plotW} x2={plotW} y1={0} y2={plotH} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
  }

  // Right-hand Y axis
  const y2AxisNodes: React.ReactNode[] = [];
  if (y2A && y2F.show) {
    const ax = plotW + off;
    const sw = y2F.thickness ?? aw;
    const [o, inw] = tickExtent(y2F, y2F.tickLength);
    const [mo, mi] = tickExtent(y2F, y2F.minorTickLength);
    if (interactive) y2AxisNodes.push(<rect key="hit" x={ax - 4} y={-4} width={o + 8 + maxY2Label} height={plotH + 8} fill="transparent" />);
    if (f.frame !== "none") {
      y2AxisNodes.push(<line key="y2a" x1={ax} x2={ax} y1={0} y2={plotH} stroke={y2F.color} strokeWidth={sw} strokeLinecap="square" />);
      y2TickVals.forEach((v, i) => (o || inw) && y2AxisNodes.push(<line key={`y2t${i}`} x1={ax - inw} x2={ax + o} y1={y2Px(v)} y2={y2Px(v)} stroke={y2F.color} strokeWidth={sw} />));
      y2A.minor.forEach((v, i) => {
        const y = y2Px(v);
        if (y < 0 || y > plotH || !(mo || mi)) return;
        y2AxisNodes.push(<line key={`y2m${i}`} x1={ax - mi} x2={ax + mo} y1={y} y2={y} stroke={y2F.color} strokeWidth={sw * 0.8} />);
      });
    }
    if (y2F.showLabels)
      y2TickVals.forEach((v, i) =>
        y2AxisNodes.push(<RichText key={`y2l${i}`} text={y2Labels[i]} x={ax + o + 4} y={y2Px(v)} fontSize={y2LabelFs} fontFamily={ff} anchor="start" baseline="middle" weight={y2F.labelBold ? "bold" : "normal"} fill={y2F.labelColor} />),
      );
    if (y2F.title)
      y2AxisNodes.push(
        <g key="y2title" {...dblText({ type: "axisTitle", axis: "y2" })}>
          <RichText text={y2F.title} x={plotW + y2W - y2TitleFs * 0.4} y={plotH / 2} fontSize={y2TitleFs} fontFamily={ff} rotate={90} weight={y2F.titleBold ? "bold" : "normal"} italic={y2F.titleItalic} fill={y2F.titleColor} />
        </g>,
      );
  }

  // X axis
  const xAxisNodes: React.ReactNode[] = [];
  const xSw = xF.thickness ?? aw;
  const [xo, xin] = tickExtent(xF, xF.tickLength);
  const xLabelY = xAxisY + xo + 4 + xLabelGap;
  if (xShow) {
    const [mo, mi] = tickExtent(xF, xF.minorTickLength);
    if (interactive) xAxisNodes.push(<rect key="hit" x={-4} y={xAxisY - 4} width={plotW + 8} height={xo + 8 + xLabelExtent} fill="transparent" />);
    if (drawLines) {
      if (xA?.breakAt != null) {
        const a = Math.min(xA.breakAt - xA.breakGap! / 2, xA.breakAt + xA.breakGap! / 2);
        const b = Math.max(xA.breakAt - xA.breakGap! / 2, xA.breakAt + xA.breakGap! / 2);
        xAxisNodes.push(<line key="xa1" x1={0} x2={a} y1={xAxisY} y2={xAxisY} stroke={xF.color} strokeWidth={xSw} strokeLinecap="square" />);
        xAxisNodes.push(<line key="xa2" x1={b} x2={plotW} y1={xAxisY} y2={xAxisY} stroke={xF.color} strokeWidth={xSw} strokeLinecap="square" />);
        xAxisNodes.push(breakMarks(false, xA.breakAt, xA.breakGap!, xAxisY, xF.color, xSw, "xbrk"));
      } else xAxisNodes.push(<line key="xa" x1={0} x2={plotW} y1={xAxisY} y2={xAxisY} stroke={xF.color} strokeWidth={xSw} strokeLinecap="square" />);
    }
    const xLabelNode = (text: string, x: number, k: string) => {
      const common = { fontSize: xLabelFs, fontFamily: ff, weight: (xF.labelBold ? "bold" : "normal") as "bold" | "normal", fill: xF.labelColor };
      if (angle === 0) return <RichText key={k} text={text} x={x} y={xLabelY} anchor="middle" baseline="hanging" {...common} />;
      if (signedAngle < 0) return <RichText key={k} text={text} x={x - (angle >= 80 ? xLabelFs * 0.35 : 0)} y={xLabelY + xLabelFs * 0.25} anchor="start" rotate={angle} {...common} />;
      return <RichText key={k} text={text} x={x + (angle >= 80 ? xLabelFs * 0.35 : 0)} y={xLabelY + xLabelFs * 0.25} anchor="end" rotate={-angle} {...common} />;
    };
    if (isCategory) {
      outerLabels.forEach((lab, i) => {
        const x = (i + 0.5) * band;
        if (!grouped && drawLines && (xo || xin)) xAxisNodes.push(<line key={`xt${i}`} x1={x} x2={x} y1={xAxisY - xin} y2={xAxisY + xo} stroke={xF.color} strokeWidth={xSw} />);
        if (xF.showLabels) xAxisNodes.push(xLabelNode(lab, x, `xl${i}`));
      });
    } else if (xA) {
      xTickVals.forEach((v, i) => {
        const x = xPx(v);
        if (drawLines && (xo || xin)) xAxisNodes.push(<line key={`xt${i}`} x1={x} x2={x} y1={xAxisY - xin} y2={xAxisY + xo} stroke={xF.color} strokeWidth={xSw} />);
        if (xF.showLabels) xAxisNodes.push(xLabelNode(xLabelTexts[i], x, `xl${i}`));
      });
      if (drawLines)
        xA.minor.forEach((v, i) => {
          const x = xPx(v);
          if (x < 0 || x > plotW || !(mo || mi)) return;
          xAxisNodes.push(<line key={`xtm${i}`} x1={x} x2={x} y1={xAxisY - mi} y2={xAxisY + mo} stroke={xF.color} strokeWidth={xSw * 0.8} />);
        });
    }
  }
  if (f.frame === "box") xAxisNodes.push(<line key="boxt" x1={0} x2={plotW} y1={0} y2={0} stroke={xF.color} strokeWidth={xSw} strokeLinecap="square" />);

  // Axis titles
  const yTitleX = -(m.left - yTitleFs * 0.95);
  const yTitleNode = yF.title ? (
    <g key="ytitle" {...hit({ type: "axisTitle", axis: "y" })} {...dblText({ type: "axisTitle", axis: "y" })}>
      <RichText text={yF.title} x={yTitleX} y={plotH / 2} fontSize={yTitleFs} fontFamily={ff} rotate={-90} weight={yF.titleBold ? "bold" : "normal"} italic={yF.titleItalic} fill={yF.titleColor} />
    </g>
  ) : null;
  const xTitleY = plotH + bottomAxis - xTitleFs * 0.45;
  const xTitleNode = xF.title ? (
    <g key="xtitle" {...hit({ type: "axisTitle", axis: "x" })} {...dblText({ type: "axisTitle", axis: "x" })}>
      <RichText text={xF.title} x={plotW / 2} y={xTitleY} fontSize={xTitleFs} fontFamily={ff} weight={xF.titleBold ? "bold" : "normal"} italic={xF.titleItalic} fill={xF.titleColor} />
    </g>
  ) : null;

  // ---------------- horizontal graphs: level axes around the turned plot
  // Values run along the bottom (formatted as the Y axis), categories down the left (the X axis).
  const hValueNodes: React.ReactNode[] = [];
  const hCatNodes: React.ReactNode[] = [];
  let hTitles: React.ReactNode[] = [];
  if (horiz) {
    const vx = (v: number) => plotH - yPx(v);
    const baseY = outH + off;
    if (yShow) {
      const [o, inw] = tickExtent(yF, yF.tickLength);
      const [mo, mi] = tickExtent(yF, yF.minorTickLength);
      if (interactive) hValueNodes.push(<rect key="hit" x={-4} y={baseY - 4} width={outW + 8} height={o + 8 + yLabelFs * 1.2 + yLabelGap} fill="transparent" />);
      if (drawLines) {
        if (yA.breakAt != null) {
          // a broken value axis: the same gap and marks as upright, turned (upright y → plotH − y)
          const at = plotH - yA.breakAt;
          const a = Math.min(at - yA.breakGap! / 2, at + yA.breakGap! / 2);
          const b = Math.max(at - yA.breakGap! / 2, at + yA.breakGap! / 2);
          hValueNodes.push(<line key="va1" x1={0} x2={a} y1={baseY} y2={baseY} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
          hValueNodes.push(<line key="va2" x1={b} x2={outW} y1={baseY} y2={baseY} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
          hValueNodes.push(breakMarks(false, at, yA.breakGap!, baseY, yF.color, ySw, "vbrk"));
        } else hValueNodes.push(<line key="va" x1={0} x2={outW} y1={baseY} y2={baseY} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
        yTickVals.forEach((v, i) => (o || inw) && hValueNodes.push(<line key={`vt${i}`} x1={vx(v)} x2={vx(v)} y1={baseY - inw} y2={baseY + o} stroke={yF.color} strokeWidth={ySw} />));
        yA.minor.forEach((v, i) => {
          const x = vx(v);
          if (x < 0 || x > outW || !(mo || mi)) return;
          hValueNodes.push(<line key={`vtm${i}`} x1={x} x2={x} y1={baseY - mi} y2={baseY + mo} stroke={yF.color} strokeWidth={ySw * 0.8} />);
        });
      }
      if (yF.showLabels)
        yTickVals.forEach((v, i) =>
          hValueNodes.push(<RichText key={`vl${i}`} text={yLabels[i]} x={vx(v)} y={baseY + o + 4 + yLabelGap} fontSize={yLabelFs} fontFamily={ff} anchor="middle" baseline="hanging" weight={yF.labelBold ? "bold" : "normal"} fill={yF.labelColor} />),
        );
    }
    const catX = -off;
    if (xShow) {
      if (interactive) hCatNodes.push(<rect key="hit" x={catX - xo - 4 - xLabelGap - hCatLabelW} y={-4} width={xo + 8 + xLabelGap + hCatLabelW} height={outH + 8} fill="transparent" />);
      if (drawLines) hCatNodes.push(<line key="ca" x1={catX} x2={catX} y1={0} y2={outH} stroke={xF.color} strokeWidth={xSw} strokeLinecap="square" />);
      outerLabels.forEach((lab, i) => {
        const y = (i + 0.5) * band;
        if (!grouped && drawLines && (xo || xin)) hCatNodes.push(<line key={`ct${i}`} x1={catX - xo} x2={catX + xin} y1={y} y2={y} stroke={xF.color} strokeWidth={xSw} />);
        if (xF.showLabels) hCatNodes.push(<RichText key={`cl${i}`} text={lab} x={catX - xo - 4 - xLabelGap} y={y} fontSize={xLabelFs} fontFamily={ff} anchor="end" baseline="middle" weight={xF.labelBold ? "bold" : "normal"} fill={xF.labelColor} />);
      });
    }
    if (f.frame === "box") {
      hValueNodes.push(<line key="boxt" x1={0} x2={outW} y1={0} y2={0} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
      hValueNodes.push(<line key="boxr" x1={outW} x2={outW} y1={0} y2={outH} stroke={xF.color} strokeWidth={xSw} strokeLinecap="square" />);
    }
    hTitles = [
      yF.title ? (
        <g key="ytitle" {...hit({ type: "axisTitle", axis: "y" })} {...dblText({ type: "axisTitle", axis: "y" })}>
          <RichText text={yF.title} x={outW / 2} y={outH + hValAxisH - yTitleFs * 0.45} fontSize={yTitleFs} fontFamily={ff} weight={yF.titleBold ? "bold" : "normal"} italic={yF.titleItalic} fill={yF.titleColor} />
        </g>
      ) : null,
      xF.title ? (
        <g key="xtitle" {...hit({ type: "axisTitle", axis: "x" })} {...dblText({ type: "axisTitle", axis: "x" })}>
          <RichText text={xF.title} x={-(m.left - xTitleFs * 0.95)} y={outH / 2} fontSize={xTitleFs} fontFamily={ff} rotate={-90} weight={xF.titleBold ? "bold" : "normal"} italic={xF.titleItalic} fill={xF.titleColor} />
        </g>
      ) : null,
    ];
  }

  // ---------------- number at risk
  const atRiskNodes: React.ReactNode[] = [];
  if (atRisk && xA) {
    const top = plotH + bottomAxis + 4;
    const arc = ps("atRisk").color;
    atRiskNodes.push(
      <text key="arh" x={-m.left + 4} y={top + fs * 0.9} fontSize={fs * 0.9} fontFamily={ff} fontWeight="bold" fill={arc}>
        Number at risk
      </text>,
    );
    kmSeries.forEach((sr, r) => {
      const y = top + (r + 1) * atRiskRowH + fs * 0.9;
      const s = st(sr.ds);
      atRiskNodes.push(<RichText key={`arl${r}`} text={dsLabel(sr.ds)} x={-atRiskCountW - 6} y={y} fontSize={fs * 0.9} fontFamily={ff} anchor="end" fill={s.lineColor} />);
      xTickVals.forEach((v, i) => {
        const n = sr.subjects.filter((p) => p.time >= v).length;
        atRiskNodes.push(
          <text key={`ar${r}-${i}`} x={xPx(v)} y={y} fontSize={fs * 0.9} fontFamily={ff} textAnchor="middle" fill={arc}>
            {n}
          </text>,
        );
      });
    });
  }

  // ---------------- brackets
  const bracketNodes = bracketGeom.map((b) => {
    const s = b.style;
    const isStars = /^\*+$|^ns$/.test(b.label);
    // journal style: the P of "P = 0.034" / "P < 0.0001" is set in italics
    const pLead = /^([Pp])(?=\s*[=<>≤≥])/.exec(b.label);
    const lfsz = s.fontSize ?? (isStars ? fs * 1.05 : fs * 0.85);
    const ref: ElementRef = { type: "bracket", id: b.id };
    const dy0 = graph.brackets.find((x) => x.id === b.id)?.dy ?? 0;
    return (
      <g
        key={`br${b.id}`}
        className={cls(ref)}
        onPointerDown={(e) => beginDrag(e, ref, props.onBracketDrag ? (dx, dy) => props.onBracketDrag!(b.id, Math.round((dy0 + (horiz ? -dx : dy)) * 10) / 10) : undefined)}
        style={interactive ? { cursor: "ns-resize" } : undefined}
      >
        {interactive && <rect x={b.x1 - 4} y={b.y - lfsz * 1.3} width={b.x2 - b.x1 + 8} height={lfsz * 1.3 + Math.max(0, s.tipLength) + 4} fill="transparent" />}
        <path d={`M${b.x1},${b.y + s.tipLength}V${b.y}H${b.x2}V${b.y + s.tipLength}`} fill="none" stroke={s.color} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.dash, s.lineWidth)} />
        <text
          {...(horiz
            ? // sideways graph: the label stands upright to the right of the line (the group is turned a quarter turn)
              { x: (b.x1 + b.x2) / 2, y: b.y - 4, textAnchor: "start", dominantBaseline: "central", transform: `rotate(-90 ${(b.x1 + b.x2) / 2} ${b.y - 4})` }
            : { x: (b.x1 + b.x2) / 2, y: b.y - (isStars ? 1.5 : 3), textAnchor: "middle" })}
          fontSize={lfsz}
          fontFamily={ff}
          fontWeight={s.bold ? "bold" : "normal"}
          fill={s.labelColor}
        >
          {pLead ? (
            <>
              <tspan fontStyle="italic">{pLead[1]}</tspan>
              {b.label.slice(1)}
            </>
          ) : (
            b.label
          )}
        </text>
      </g>
    );
  });

  // ---------------- legend
  let legendNode: React.ReactNode = null;
  if (showLegend) {
    let lx = 0;
    let ly = 0;
    const inset = 6;
    // placed around the plot as drawn (a horizontal graph's is turned)
    const LW = horiz ? outW : plotW;
    const LH = horiz ? outH : plotH;
    switch (legendPos) {
      case "right":
        lx = LW + legendGap + (horiz ? hBracketRoom : rightExtra);
        ly = 0;
        break;
      case "insideTopRight":
        lx = LW - legendW - inset;
        ly = inset;
        break;
      case "insideTopLeft":
        lx = inset + 4;
        ly = inset;
        break;
      case "insideBottomRight":
        lx = LW - legendW - inset;
        ly = LH - legendH - inset;
        break;
      case "insideBottomLeft":
        lx = inset + 4;
        ly = LH - legendH - inset;
        break;
      case "top":
        lx = (LW - legendW) / 2;
        ly = -legendH - 6 - (horiz ? 0 : bracketRise) - noteH;
        break;
      case "bottom":
        lx = (LW - legendW) / 2;
        ly = LH + (horiz ? hValAxisH : bottomAxis + atRiskH) + 4;
        break;
    }
    lx += f.legendDx;
    ly += f.legendDy;
    const items: React.ReactNode[] = [];
    let cx = legendPad;
    legend.forEach((l, i) => {
      const s = st(l.ds);
      const y = horizontalLegend ? legendPad + lfs * 0.72 : legendPad + lfs * 0.72 + (i % legendRows) * legendRowH;
      const x0 = horizontalLegend ? cx : legendColX[Math.floor(i / legendRows)] ?? legendPad;
      const sw: React.ReactNode[] = [];
      if (l.kind === "bar") {
        const h = lfs * 0.9;
        sw.push(<rect key="s" x={x0 + (swatchW - h) / 2} y={y - h / 2} width={h} height={h} fill={patternFill(l.ds)} fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? s.barBorderColor : "none"} strokeWidth={Math.min(1.5, s.barBorderWidth)} />);
      } else {
        const line = kind === "km" ? s.lineColor : l.kind === "line" || l.kind === "symline" ? s.lineColor : null;
        const lw = kind === "km" ? s.lineWidth : s.lineWidth;
        if (line) sw.push(<line key="l" x1={x0} x2={x0 + swatchW} y1={y} y2={y} stroke={line} strokeWidth={lw} strokeDasharray={dashArray(s.lineDash, lw)} />);
        if (l.kind !== "line") sw.push(<Sym key="p" shape={s.symbolShape} x={x0 + swatchW / 2} y={y} size={Math.min(lfs, s.symbolSize * 1.1)} fill={s.symbolFill} stroke={s.symbolBorderColor} sw={s.symbolBorderWidth} />);
      }
      items.push(
        <g key={`lg${i}`} {...hit(dsRef(l.ds, l.kind === "bar" ? "bar" : l.kind === "line" ? "line" : "symbols"))}>
          {sw}
          <RichText text={l.label} x={x0 + swatchW + lfs * 0.4} y={y} fontSize={lfs} fontFamily={ff} anchor="start" baseline="middle" />
        </g>,
      );
      cx += legendItemW[i] + lfs;
    });
    const legRef: ElementRef = { type: "legend" };
    legendNode = (
      <g
        key="legend"
        transform={`translate(${lx.toFixed(2)},${ly.toFixed(2)})`}
        className={cls(legRef)}
        onPointerDown={(e) => {
          const dx0 = f.legendDx;
          const dy0 = f.legendDy;
          beginDrag(e, legRef, props.onLegendMove ? (dx, dy) => props.onLegendMove!(Math.round(dx0 + dx), Math.round(dy0 + dy)) : undefined);
        }}
        style={interactive ? { cursor: "move" } : undefined}
      >
        <rect x={0} y={0} width={legendW} height={legendH} fill={f.legendFrame ? "#ffffff" : "transparent"} stroke={f.legendFrame ? "#000000" : "none"} strokeWidth={0.75} />
        {items}
      </g>
    );
  }

  // ---------------- annotations
  const annotationNodes = (graph.annotations ?? []).map((a: Annotation) => {
    const ref: ElementRef = { type: "annotation", id: a.id };
    const font = a.fontFamily ?? ff;
    const w = textW(a.text || " ", a.fontSize, a.bold);
    const bx = a.anchor === "middle" ? a.x - w / 2 : a.anchor === "end" ? a.x - w : a.x;
    return (
      <g
        key={`an${a.id}`}
        className={cls(ref)}
        style={interactive ? { cursor: "move" } : undefined}
        onPointerDown={(e) => beginDrag(e, ref, props.onAnnotationMove ? (dx, dy) => props.onAnnotationMove!(a.id, Math.round(a.x + dx), Math.round(a.y + dy)) : undefined)}
        {...dblText(ref)}
        transform={a.rotate ? `rotate(${a.rotate} ${a.x} ${a.y})` : undefined}
      >
        {(a.box || interactive) && <rect x={bx - 3} y={a.y - a.fontSize * 0.95} width={w + 6} height={a.fontSize * 1.3} fill={a.box ? "#ffffff" : "transparent"} stroke={a.box ? a.color : "none"} strokeWidth={0.75} />}
        <RichText text={a.text || (interactive ? "Text" : "")} x={a.x} y={a.y} fontSize={a.fontSize} fontFamily={font} anchor={a.anchor} weight={a.bold ? "bold" : "normal"} italic={a.italic} underline={a.underline} fill={a.text ? a.color : "#9aa7b5"} />
      </g>
    );
  });

  // ---------------- drawn shapes (lines, arrows, rectangles, ellipses)
  const markerFor = (color: string) => {
    const id = `arw-${gid}-${color.replace(/[^\w]/g, "")}`;
    if (!defs.some((d) => (d as React.ReactElement).key === id))
      defs.push(
        <marker key={id} id={id} viewBox="0 0 10 10" refX={8.5} refY={5} markerWidth={4} markerHeight={4} orient="auto-start-reverse" markerUnits="strokeWidth">
          <path d="M0,0L10,5L0,10Z" fill={color} />
        </marker>,
      );
    return `url(#${id})`;
  };
  const shapeGeom = (sh: { kind: ShapeKind; x1: number; y1: number; x2: number; y2: number }, color: string, width: number, dash: string | undefined, fill: string, key: string) => {
    if (sh.kind === "rect")
      return <rect key={key} x={Math.min(sh.x1, sh.x2)} y={Math.min(sh.y1, sh.y2)} width={Math.abs(sh.x2 - sh.x1)} height={Math.abs(sh.y2 - sh.y1)} fill={fill} stroke={color} strokeWidth={width} strokeDasharray={dash} />;
    if (sh.kind === "ellipse")
      return <ellipse key={key} cx={(sh.x1 + sh.x2) / 2} cy={(sh.y1 + sh.y2) / 2} rx={Math.abs(sh.x2 - sh.x1) / 2} ry={Math.abs(sh.y2 - sh.y1) / 2} fill={fill} stroke={color} strokeWidth={width} strokeDasharray={dash} />;
    const m = markerFor(color);
    return (
      <line
        key={key}
        x1={sh.x1}
        y1={sh.y1}
        x2={sh.x2}
        y2={sh.y2}
        stroke={color}
        strokeWidth={width}
        strokeDasharray={dash}
        strokeLinecap="round"
        markerEnd={sh.kind === "arrow" || sh.kind === "doubleArrow" ? m : undefined}
        markerStart={sh.kind === "doubleArrow" ? m : undefined}
      />
    );
  };
  const shapeNodes = (graph.shapes ?? []).map((sh) => {
    const ref: ElementRef = { type: "shape", id: sh.id };
    const sel = isSel(ref);
    const fill = sh.fill && sh.fill !== "none" ? sh.fill : "none";
    const moveAll = props.onShapeChange ? (dx: number, dy: number) => props.onShapeChange!(sh.id, { x1: Math.round(sh.x1 + dx), y1: Math.round(sh.y1 + dy), x2: Math.round(sh.x2 + dx), y2: Math.round(sh.y2 + dy) }) : undefined;
    const handle = (which: 1 | 2, x: number, y: number) => (
      <rect
        key={`h${which}`}
        x={x - 3.5}
        y={y - 3.5}
        width={7}
        height={7}
        fill="#ffffff"
        stroke="#1a73e8"
        strokeWidth={1}
        style={{ cursor: "crosshair" }}
        onPointerDown={(e) =>
          beginDrag(e, ref, props.onShapeChange ? (dx, dy) => props.onShapeChange!(sh.id, which === 1 ? { x1: Math.round(x + dx), y1: Math.round(y + dy) } : { x2: Math.round(x + dx), y2: Math.round(y + dy) }) : undefined)
        }
      />
    );
    return (
      <g key={`sh${sh.id}`}>
        <g className={cls(ref)} style={interactive ? { cursor: "move" } : undefined} onPointerDown={(e) => beginDrag(e, ref, moveAll)}>
          {interactive && (sh.kind === "line" || sh.kind === "arrow" || sh.kind === "doubleArrow") && <line x1={sh.x1} y1={sh.y1} x2={sh.x2} y2={sh.y2} stroke="transparent" strokeWidth={Math.max(9, sh.width + 6)} />}
          {interactive && fill === "none" && (sh.kind === "rect" || sh.kind === "ellipse") && shapeGeom(sh, "transparent", Math.max(9, sh.width + 6), undefined, "none", "hit")}
          {shapeGeom(sh, sh.color, sh.width, dashArray(sh.dash, sh.width), fill, "s")}
        </g>
        {sel && [handle(1, sh.x1, sh.y1), handle(2, sh.x2, sh.y2)]}
      </g>
    );
  });

  // Drawing mode: a full-page capture layer; drag to create a shape
  let drawLayer: React.ReactNode = null;
  if (interactive && props.drawTool && props.onDrawShape) {
    const tool = props.drawTool;
    const toPlot = (cx: number, cy: number) => {
      const r = svgRef.current!.getBoundingClientRect();
      const k = r.width / W || 1;
      return { x: Math.round((cx - r.left) / k - m.left), y: Math.round((cy - r.top) / k - m.top) };
    };
    drawLayer = (
      <rect
        key="draw"
        x={-m.left}
        y={-m.top}
        width={W}
        height={H}
        fill="transparent"
        style={{ cursor: "crosshair" }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const p0 = toPlot(e.clientX, e.clientY);
          let p1 = p0;
          setDrawPreview({ x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y });
          const mv = (ev: PointerEvent) => {
            p1 = toPlot(ev.clientX, ev.clientY);
            if (ev.shiftKey && (tool === "line" || tool === "arrow" || tool === "doubleArrow")) {
              // constrain to horizontal / vertical
              if (Math.abs(p1.x - p0.x) > Math.abs(p1.y - p0.y)) p1 = { x: p1.x, y: p0.y };
              else p1 = { x: p0.x, y: p1.y };
            }
            setDrawPreview({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y });
          };
          const up = () => {
            window.removeEventListener("pointermove", mv);
            window.removeEventListener("pointerup", up);
            setDrawPreview(null);
            // A simple click creates a default-sized object
            if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 4) p1 = tool === "rect" || tool === "ellipse" ? { x: p0.x + 60, y: p0.y + 30 } : { x: p0.x + 60, y: p0.y };
            props.onDrawShape!(tool, p0.x, p0.y, p1.x, p1.y);
          };
          window.addEventListener("pointermove", mv);
          window.addEventListener("pointerup", up);
        }}
      />
    );
  }
  const previewNode = drawPreview && props.drawTool ? <g opacity={0.7}>{shapeGeom({ kind: props.drawTool, ...drawPreview }, "#1a73e8", 1.5, "4 3", "none", "pv")}</g> : null;

  // ---------------- resize handles
  const handleNodes: React.ReactNode[] = [];
  // shown only once the axes or the plot area is clicked, so the graph otherwise looks exactly as exported
  const showHandles = selected?.type === "axis" || selected?.type === "plot" || selected?.type === "axisTitle";
  if (interactive && props.onResize && showHandles) {
    const hs = 6;
    const startResize = (e: React.PointerEvent, dir: "w" | "h" | "both") => {
      const w0 = f.width;
      const h0 = f.height;
      beginDrag(e, { type: "plot" }, (dx, dy) => {
        const nw = dir === "h" ? w0 : Math.max(60, Math.round(w0 + dx));
        const nh = dir === "w" ? h0 : Math.max(50, Math.round(dir === "h" ? h0 - dy : h0 + dy));
        props.onResize!(nw, nh);
      });
    };
    const box = (x: number, y: number, cursor: string, dir: "w" | "h" | "both", title: string) => (
      <rect key={dir} x={x - hs / 2} y={y - hs / 2} width={hs} height={hs} fill="#ffffff" stroke="#1a73e8" strokeWidth={1} style={{ cursor }} onPointerDown={(e) => startResize(e, dir)}>
        <title>{title}</title>
      </rect>
    );
    handleNodes.push(box(horiz ? outW : plotW, horiz ? outH + off : xAxisY, "ew-resize", "w", "Drag to change the graph width"));
    handleNodes.push(box(horiz ? -off : yAxisX, 0, "ns-resize", "h", "Drag up to make the graph taller"));
    handleNodes.push(box(horiz ? outW : plotW, horiz ? outH : plotH, "nwse-resize", "both", "Drag to resize the graph"));
  }

  // ---------------- graph title
  const titleNode = f.title ? (
    <g key="title" {...hit({ type: "title" })} {...dblText({ type: "title" })}>
      {titleLines.map((line, i) => {
        // centred over the plot, but kept inside the canvas
        const half = textW(line, titleFs, f.titleBold) / 2;
        const cx = Math.max(half + 6, Math.min(W - half - 6, m.left + (horiz ? outW : plotW) / 2));
        return <RichText key={i} text={line} x={cx} y={10 + titleFs * 1.05 + i * titleLineH} fontSize={titleFs} fontFamily={ff} weight={f.titleBold ? "bold" : "normal"} fill={f.titleColor ?? "#000"} />;
      })}
    </g>
  ) : null;

  const plotBg = f.plotBackground && f.plotBackground !== "none" ? f.plotBackground : "transparent";
  // with a manual axis range, values outside it must not spill over the axes and labels
  const clipData = !isPie && !isHeat && (!yF.auto || (!!xA && !xF.auto));
  const dataClipPad = 1 + Math.max(0, ...t.datasets.map((_, i) => st(i).symbolSize / 2));
  const visionId = props.vision ? `cvd-${gid}-${props.vision}` : null;
  const inner = (
    <>
      <rect x={0} y={0} width={W} height={H} fill={f.pageBackground || "#ffffff"} onPointerDown={interactive ? (e) => beginDrag(e, null) : undefined} />
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={-2} width={plotW} height={plotH + 4} />
        </clipPath>
        <clipPath id={`${clipId}-data`}>
          <rect x={-dataClipPad} y={-dataClipPad} width={plotW + 2 * dataClipPad} height={plotH + 2 * dataClipPad} />
        </clipPath>
        {defs}
      </defs>
      {titleNode}
      <g transform={`translate(${m.left},${m.top})`}>
        <rect x={0} y={0} width={horiz ? outW : plotW} height={horiz ? outH : plotH} fill={plotBg} onPointerDown={interactive ? (e) => beginDrag(e, { type: "plot" }) : undefined} />
        {horiz ? (
          <>
            <g transform={`matrix(0,1,-1,0,${plotH},0)`}>
              <SymTurn.Provider value={-90}>
                {clipData ? <g clipPath={`url(#${clipId}-data)`}>{elements}</g> : elements}
                {refNodes}
                {bracketNodes}
              </SymTurn.Provider>
            </g>
            <g key="yaxis" {...hit({ type: "axis", axis: "y" })}>
              {hValueNodes}
            </g>
            <g key="xaxis" {...hit({ type: "axis", axis: "x" })}>
              {hCatNodes}
            </g>
            {hTitles}
          </>
        ) : (
          <>
            {clipData ? <g clipPath={`url(#${clipId}-data)`}>{elements}</g> : elements}
            {refNodes}
            {sideNodes}
            <g key="yaxis" {...hit({ type: "axis", axis: "y" })}>
              {yAxisNodes}
            </g>
            {y2AxisNodes.length > 0 && (
              <g key="y2axis" {...hit({ type: "axis", axis: "y2" })}>
                {y2AxisNodes}
              </g>
            )}
            <g key="xaxis" {...hit({ type: "axis", axis: "x" })}>
              {xAxisNodes}
            </g>
            {yTitleNode}
            {xTitleNode}
          </>
        )}
        {atRiskNodes.length > 0 && (
          <g key="atrisk" {...hit({ type: "part", part: "atRisk" })}>
            {atRiskNodes}
          </g>
        )}
        {noteH > 0 && (
          <text key="stknote" x={(horiz ? outW : plotW) / 2} y={-fs * 0.4} fontSize={fs * 0.8} fontFamily={ff} fontStyle="italic" textAnchor="middle" fill="#b00020">
            Negative values not shown
          </text>
        )}
        {!horiz && bracketNodes}
        {legendNode}
        {shapeNodes}
        {annotationNodes}
        {handleNodes}
        {drawLayer}
        {previewNode}
      </g>
    </>
  );
  const content = visionId ? (
    <>
      <defs>
        <filter id={visionId} x={0} y={0} width={W} height={H} filterUnits="userSpaceOnUse" colorInterpolationFilters="linearRGB">
          <feColorMatrix type="matrix" values={feColorMatrixValues(props.vision!)} />
        </filter>
      </defs>
      <g filter={`url(#${visionId})`}>{inner}</g>
    </>
  ) : (
    inner
  );

  if (props.nested) {
    const n = props.nested;
    return {
      W,
      H,
      node: (
        <svg x={n.x} y={n.y} width={n.width} height={n.height} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
          {content}
        </svg>
      ),
    };
  }
  const node = (
    <svg
      ref={svgRef}
      onContextMenu={
        interactive && props.onContextMenu
          ? (e) => {
              e.preventDefault();
              const r = svgRef.current!.getBoundingClientRect();
              const k = r.width / W || 1;
              props.onContextMenu!(e.clientX, e.clientY, Math.round((e.clientX - r.left) / k - m.left), Math.round((e.clientY - r.top) / k - m.top));
            }
          : undefined
      }
      xmlns="http://www.w3.org/2000/svg" width={W * (props.zoom ?? 1)} height={H * (props.zoom ?? 1)} viewBox={`0 0 ${W} ${H}`} style={{ display: "block", overflow: "visible" }}>
      {content}
    </svg>
  );
  return { node, W, H };
}
