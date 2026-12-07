import React from "react";
import { area as d3area, line as d3line } from "d3-shape";
import type { Annotation, AxisFormat, BracketStyle, DataTable, FillPattern, GraphFormat, GraphKind, GraphShape, GraphSpec, ShapeKind, SymbolShape } from "../types";
import { correlationMatrix } from "../stats/multivar";
import type { ResultSheet } from "../lib/analyses";
import { darken, hexToRgb, lighten, paletteColor, rgbToHex } from "../lib/palettes";
import { rocCurve } from "../stats/coxroc";
import { multipleTTestRows } from "../lib/analyses";
import { clean, mean as meanOf } from "../stats/descriptive";
import { histogram, qqPoints } from "../stats/extras";
import { summarize, summaryFromValues, usedRows, xyPoints, survivalSubjects, contingencyMatrix, columnValues, isSummaryMode, nestedSubjects, type Summary } from "../lib/tableData";
import { kaplanMeier } from "../stats/survival";
import type { SurvivalSubject } from "../stats/survival";
import { sd as sdOf, sortedCopy, percentile } from "../stats/descriptive";
import { hasCategoryAxis, letter } from "../lib/factory";
import { dashArray, DEFAULT_BRACKET_STYLE, resolveStyle, type ResolvedStyle } from "../lib/styles";
import { RichText, plainLength } from "./RichText";
import { buildAxis, formatTick, valueLabel, type AxisMap } from "./scales";

// ------------------------------------------------------------------ element references

export type DatasetPart = "symbols" | "bar" | "error" | "line" | "fit" | "band" | "center";
export type ElementRef =
  | { type: "dataset"; ds: number; part: DatasetPart }
  | { type: "axis"; axis: "x" | "y" }
  | { type: "axisTitle"; axis: "x" | "y" }
  | { type: "title" }
  | { type: "legend" }
  | { type: "bracket"; id: string }
  | { type: "annotation"; id: string }
  | { type: "shape"; id: string }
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

function Sym({ shape, x, y, size, fill, stroke, sw }: SymProps) {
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

export function GraphView(props: GraphViewProps) {
  const { graph, results, interactive, idSuffix = "", selected } = props;
  const isCorr = graph.kind === "corrmatrix";
  const t = React.useMemo(() => (isCorr ? corrTable(props.table) : props.table), [isCorr, props.table]);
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
  const isCategory = hasCategoryAxis(kind);
  const grouped = isCategory && !stacked && !isHeat && (t.kind === "grouped" || kind === "contingencyBar");
  const gid = `${graph.id}${idSuffix}`;
  const clipId = `clip-${gid}`;
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const [drawPreview, setDrawPreview] = React.useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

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
  const extendY = (...v: number[]) => v.forEach((x) => isFiniteNum(x) && ((yLo = Math.min(yLo, x)), (yHi = Math.max(yHi, x)), x > 0 && (yPos = Math.min(yPos, x))));
  const extendX = (...v: number[]) => v.forEach((x) => isFiniteNum(x) && ((xLo = Math.min(xLo, x)), (xHi = Math.max(xHi, x)), x > 0 && (xPos = Math.min(xPos, x))));

  type ProtoGroup = Omit<Group, "x" | "width"> & { outer: number; inner: number };
  const proto: ProtoGroup[] = [];
  let outerCount = 0;
  let innerCount = 1;
  const outerLabels: string[] = [];
  const stackRange = new Map<string, [number, number]>();
  const heat: number[][] = [];
  let heatLo = Infinity;
  let heatHi = -Infinity;
  if (isCategory) {
    if (stacked) {
      outerCount = nRows;
      for (let r = 0; r < nRows; r++) {
        outerLabels.push(t.rowTitles[r] || `Row ${r + 1}`);
        const sums = t.datasets.map((_, ds) => summarize(t, ds, r));
        const total = sums.reduce((a, s) => a + (s && s.mean > 0 ? s.mean : 0), 0);
        const k = kind === "stacked100" && total > 0 ? 100 / total : 1;
        let cum = 0;
        sums.forEach((s, ds) => {
          const v = s && s.mean > 0 ? s.mean : 0;
          stackRange.set(`${r}:${ds}`, [cum * k, (cum + v) * k]);
          cum += v;
          proto.push({ key: `${r}:${ds}`, label: t.datasets[ds].title, ds, values: [], summary: s, outer: r, inner: 0 });
        });
        extendY(0, cum * k);
      }
      [...t.datasets.keys()].reverse().forEach((ds) => legend.push({ ds, label: dsLabel(ds), kind: "bar" }));
    } else if (isHeat) {
      outerCount = t.datasets.length;
      t.datasets.forEach((d, ds) => outerLabels.push(st(ds).legendLabel ?? (d.title || letter(ds))));
      for (let r = 0; r < nRows; r++) {
        heat.push(
          t.datasets.map((_, ds) => {
            const v = summarize(t, ds, r)?.mean ?? NaN;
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
          const s = summarize(t, ds, r);
          proto.push({ key: `${r}:${ds}`, label: t.datasets[ds].title, ds, values: s?.values ?? [], summary: s, outer: r, inner: ds });
        });
      }
      t.datasets.forEach((_, ds) => legend.push({ ds, label: dsLabel(ds), kind: kind === "bar" || kind === "box" || kind === "violin" ? "bar" : "symbol" }));
    } else {
      outerCount = t.datasets.length;
      t.datasets.forEach((d, ds) => {
        const s = summaryMode ? summarize(t, ds, 0) : summarize(t, ds, null);
        outerLabels.push(st(ds).legendLabel ?? (d.title || letter(ds)));
        proto.push({ key: String(ds), label: d.title || letter(ds), ds, values: s?.values ?? [], summary: s, outer: ds, inner: 0, rowValues: columnValues(t, ds) });
      });
    }
    for (const g of proto) {
      if (!g.summary || stacked) continue;
      const e = errorExtent(g.summary, f.errorBar);
      const s = st(g.ds);
      if (kind === "bar" || kind === "contingencyBar" || kind === "scatter") extendY(e.center, e.lo, e.hi);
      if (kind === "box" || kind === "violin" || s.showSymbols || kind === "beforeAfter" || kind === "scatter") g.values.forEach((v) => extendY(v));
      if (kind === "violin" && g.values.length > 1) {
        const lo = g.values.reduce((a, b) => Math.min(a, b), Infinity);
        const hi = g.values.reduce((a, b) => Math.max(a, b), -Infinity);
        const pad = (hi - lo) * 0.15 || 1;
        extendY(lo - pad, hi + pad);
      }
      if (g.summary.fromSummary) extendY(e.lo, e.hi, e.center);
    }
  }

  // XY data
  type XYSeries = { ds: number; points: Array<{ x: number; y: number }>; means: Array<{ x: number; y: number; lo: number; hi: number }> };
  const xySeries: XYSeries[] = [];
  const curves = results.flatMap((r) => r.curves);
  if (kind === "xy") {
    t.datasets.forEach((_, ds) => {
      const pts = xyPoints(t, ds).map((p) => ({ x: p.x, y: p.y }));
      const means: XYSeries["means"] = [];
      for (let r = 0; r < nRows; r++) {
        const x = t.x[r];
        if (!isFiniteNum(x) || t.excluded.includes(`-1:0:${r}`)) continue;
        const s = summarize(t, ds, r);
        if (!s) continue;
        const e = errorExtent(s, f.errorBar);
        means.push({ x, y: e.center, lo: e.lo, hi: e.hi });
      }
      if (!pts.length && !means.length) return;
      xySeries.push({ ds, points: summaryMode ? means.map((m) => ({ x: m.x, y: m.y })) : pts, means });
      const s = st(ds);
      legend.push({ ds, label: dsLabel(ds), kind: s.lineShow ? (s.showSymbols ? "symline" : "line") : "symbol" });
      pts.forEach((p) => (extendX(p.x), f.errorBar === "none" && extendY(p.y)));
      means.forEach((m) => (extendX(m.x), extendY(m.y, m.lo, m.hi)));
    });
    curves.forEach((c) => {
      if (c.ds >= t.datasets.length || !st(c.ds).fitShow) return;
      const n = 40;
      for (let i = 0; i <= n; i++) extendY(c.predict(c.xMin + ((c.xMax - c.xMin) * i) / n));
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
      const pts = qqPoints(v).map((q) => ({ x: mu + q.theoretical * sdv, y: q.sample }));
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
      roc = { pts, auc: r.auc };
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
        ? Array.from({ length: nRows }, (_, r) => ({ x: t.x[r], y: summarize(t, c.ds, r)?.mean ?? NaN })).filter((p) => isFiniteNum(p.x) && Number.isFinite(p.y)) as Array<{ x: number; y: number }>
        : xyPoints(t, c.ds);
      const pts = raw.map((p) => ({ x: p.x, y: p.y - c.predict(p.x) })).filter((p) => Number.isFinite(p.y));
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
      const v = cm ? cm.reduce((a, row) => a + (row[ds] ?? 0), 0) : summarize(t, ds, summaryMode ? 0 : null)?.mean ?? NaN;
      if (Number.isFinite(v) && v > 0) {
        pieSlices.push({ ds, value: v });
        legend.push({ ds, label: dsLabel(ds), kind: "bar" });
      }
    });
    extendX(0, 1);
    extendY(0, 1);
  }

  // ------------------------------------------------ scales and margins
  const bracketList = isCategory && !stacked && !isHeat ? graph.brackets : [];
  const bsBase: BracketStyle = { ...DEFAULT_BRACKET_STYLE, ...(f.bracketStyle ?? {}) };
  const bstyle = (id: string): BracketStyle => ({ ...bsBase, ...(graph.brackets.find((b) => b.id === id)?.style ?? {}) });
  const yF = isPie ? { ...f.yAxis, show: false, title: "", refLines: [] } : f.yAxis;
  const xF = isPie ? { ...f.xAxis, show: false, title: "", refLines: [] } : f.xAxis;
  const plotW = f.width;
  const plotH = f.height;
  const includeZero = kind === "bar" || kind === "contingencyBar" || stacked || kind === "histogram" || kind === "volcano";
  const levels = Math.min(bracketList.length, 6);
  const headroom = bracketList.length ? Math.min(0.9, (bsBase.gap + levels * bsBase.spacing + fs * 0.4) / plotH) : 0;
  const heatRows = Math.max(1, nRows);
  const yA: AxisMap = isHeat
    ? { map: (v: number) => (v / heatRows) * plotH, domain: [heatRows, 0], major: Array.from({ length: nRows }, (_, r) => r + 0.5), minor: [], log: false }
    : buildAxis(yF, yLo, yHi, plotH, true, {
    includeZero,
    headroom,
    pad: (includeZero && kind !== "volcano") || kind === "km" || kind === "roc" ? 0 : 0.04,
    tickCount: Math.max(3, Math.round(plotH / 40)),
    minPositive: yPos,
  });
  const xA: AxisMap | null = isCategory ? null : buildAxis(xF, xLo, xHi, plotW, false, { includeZero: kind === "km", pad: kind === "km" || kind === "roc" ? 0 : 0.03, tickCount: Math.max(3, Math.round(plotW / 55)), minPositive: xPos });
  const yPx = (v: number) => {
    const p = yA.map(v);
    return Number.isFinite(p) ? p : plotH;
  };
  const xPx = (v: number) => (xA ? xA.map(v) : 0);

  const yLabelFs = yF.labelFontSize ?? fs;
  const xLabelFs = xF.labelFontSize ?? fs;
  const yTitleFs = yF.titleFontSize ?? fs * 1.05;
  const xTitleFs = xF.titleFontSize ?? fs * 1.05;
  const yTickVals = yA.major.filter((v) => {
    const p = yPx(v);
    return p >= -0.5 && p <= plotH + 0.5;
  });
  const yLabels = isHeat ? yTickVals.map((v) => t.rowTitles[Math.floor(v)] || `Row ${Math.floor(v) + 1}`) : yTickVals.map((v) => formatTick(v, yF, yA.major));
  const xTickVals = xA ? xA.major.filter((v) => xPx(v) >= -0.5 && xPx(v) <= plotW + 0.5) : [];
  const xLabelTexts = isCategory ? outerLabels : xTickVals.map((v) => formatTick(v, xF, xA!.major));

  const off = f.frame === "offset" ? f.axisOffset : 0;
  const [yOut] = tickExtent(yF, yF.tickLength);
  const [xOut] = tickExtent(xF, xF.tickLength);
  const yShow = yF.show;
  const xShow = xF.show;
  const maxYLabel = yShow && yF.showLabels ? Math.max(0, ...yLabels.map((l) => textW(l, yLabelFs, yF.labelBold))) : 0;
  const maxXLabel = xShow && xF.showLabels ? Math.max(0, ...xLabelTexts.map((l) => textW(l, xLabelFs, xF.labelBold))) : 0;
  // Category labels that would collide are tilted automatically (unless the user chose an angle)
  const catBand = plotW / Math.max(1, outerCount);
  const autoTilt = isCategory && !(xF.labelAngle > 0) && xF.showLabels && xLabelTexts.some((l) => textW(l, xLabelFs, xF.labelBold) > catBand * 0.92);
  const angle = autoTilt ? 45 : Math.max(0, Math.min(90, xF.labelAngle || 0));
  const rad = (angle * Math.PI) / 180;
  const xLabelExtent = xShow && xF.showLabels ? (angle === 0 ? xLabelFs * 1.05 : maxXLabel * Math.sin(rad) + xLabelFs * Math.cos(rad) * 0.9 + 2) : 0;

  // Legend geometry
  const legendPos = f.showLegend ? f.legendPosition : "none";
  const showLegend = legendPos !== "none" && legend.length > 0 && !(isCategory && !grouped && !stacked);
  const lfs = f.legendFontSize ?? fs;
  const swatchW = lfs * 1.7;
  const legendItemW = legend.map((l) => swatchW + lfs * 0.5 + textW(l.label, lfs));
  const horizontalLegend = legendPos === "top" || legendPos === "bottom";
  const legendPad = f.legendFrame ? 5 : 0;
  const legendW = !showLegend ? 0 : horizontalLegend ? legendItemW.reduce((a, b) => a + b + lfs, -lfs) + 2 * legendPad : Math.max(...legendItemW) + 2 * legendPad;
  const legendH = !showLegend ? 0 : horizontalLegend ? lfs * 1.45 + 2 * legendPad : legend.length * lfs * 1.45 + 2 * legendPad;

  // KM number-at-risk table
  const atRisk = kind === "km" && f.kmAtRisk && kmSeries.length > 0 && !!xA;
  const atRiskRowH = fs * 1.3;
  const atRiskH = atRisk ? (kmSeries.length + 1) * atRiskRowH + 6 : 0;
  const atRiskCountW = fs * 0.9 * 1.6;
  const atRiskLabelW = atRisk ? Math.max(...kmSeries.map((s) => textW(dsLabel(s.ds), fs * 0.9))) + atRiskCountW + 12 : 0;

  const titleFs = f.titleFontSize ?? fs * 1.25;
  const titleH = f.title ? titleFs * 1.6 : 0;
  const yTitleSpace = yF.title ? yTitleFs * 1.35 : 0;
  const xTitleSpace = xF.title ? xTitleFs * 1.5 : 0;
  const leftAxis = (yShow ? off + yOut + (yF.showLabels ? 4 + maxYLabel : 0) : 0) + yTitleSpace + 8;
  const bottomAxis = (xShow ? off + xOut + (xF.showLabels ? 4 + xLabelExtent : 0) : 0) + xTitleSpace + 6;
  const m = {
    left: Math.max(leftAxis, atRiskLabelW + 6),
    right: 14 + (showLegend && legendPos === "right" ? legendW + 12 : 0) + (isHeat ? 30 + textW("-0.000", fs * 0.85) : 0),
    top: 10 + titleH + (showLegend && legendPos === "top" ? legendH + 6 : 0),
    bottom: bottomAxis + atRiskH + (showLegend && legendPos === "bottom" ? legendH + 6 : 0),
  };
  // Leave room for the tail of rotated category labels on the left
  if (angle > 0 && xLabelTexts.length) {
    const firstX = isCategory ? plotW / Math.max(1, outerCount) / 2 : xPx(xTickVals[0] ?? 0);
    const need = textW(xLabelTexts[0], xLabelFs, xF.labelBold) * Math.cos(rad) - firstX + 6;
    if (need > m.left) m.left = need;
  }
  W = m.left + plotW + m.right;
  H = m.top + plotH + m.bottom;

  const yLog = yF.scale !== "linear";
  const yBase = yLog ? yA.map(yA.domain[0]) : yPx(Math.max(Math.min(...yA.domain), Math.min(0, Math.max(...yA.domain))));
  const zeroInY = !yLog && Math.min(...yA.domain) < 0 && Math.max(...yA.domain) > 0;
  const xAxisY = f.xAxisAt === "zero" && zeroInY ? yPx(0) : plotH + off;
  const yAxisX = -off;

  // Category positions
  const groups: Group[] = [];
  const band = plotW / Math.max(1, outerCount);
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

  // Top of drawn content for each group (px), used to place brackets
  const topPx = new Map<string, number>();
  for (const g of groups) {
    let top = plotH;
    if (g.summary) {
      const e = errorExtent(g.summary, f.errorBar);
      top = Math.min(top, yPx(e.hi), yPx(e.center));
    }
    if (g.values.length && (st(g.ds).showSymbols || kind !== "bar")) top = Math.min(top, yPx(Math.max(...g.values)));
    topPx.set(g.key, top);
  }

  // Bracket geometry with automatic stacking
  const bracketGeom: Array<{ id: string; x1: number; x2: number; y: number; label: string; style: BracketStyle }> = [];
  {
    const placed: Array<{ x1: number; x2: number; y: number }> = [];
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
      for (const p of placed) if (!(x2 < p.x1 - 2 || x1 > p.x2 + 2) && y > p.y - s.spacing) y = p.y - s.spacing;
      placed.push({ x1, x2, y });
      bracketGeom.push({ id: b.id, x1, x2, y: y + b.dy, label: b.label, style: s });
    }
  }
  // grow the canvas so brackets (and their labels) above the plot are not cut off in exports
  const bracketRise = Math.max(0, -Math.min(0, ...bracketGeom.map((b) => b.y - (b.style.fontSize ?? fs) * 1.4)));
  {
    const room = m.top - 10 - titleH - (showLegend && legendPos === "top" ? legendH + 6 : 0);
    const extra = Math.max(0, bracketRise - room);
    if (extra > 0) {
      m.top += extra;
      H += extra;
    }
    // a horizontal legend wider than the plot extends past it on both sides
    if (showLegend && horizontalLegend && legendW > plotW) {
      const side = (legendW - plotW) / 2 + 4;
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
  const errBar = (x: number, s: ResolvedStyle, lo: number, hi: number, center: number, keyp: string, maxCap?: number) => {
    const cap = Math.min(s.errorCapWidth, maxCap ?? Infinity);
    const top = s.errorDirection === "below" ? center : hi;
    const bot = s.errorDirection === "above" ? center : lo;
    const sw = s.errorWidth;
    return (
      <g key={keyp} stroke={s.errorColor} strokeWidth={sw} fill="none">
        <line x1={x} x2={x} y1={yPx(bot)} y2={yPx(top)} />
        {cap > 0 && s.errorDirection !== "below" && <line x1={x - cap / 2} x2={x + cap / 2} y1={yPx(top)} y2={yPx(top)} />}
        {cap > 0 && s.errorDirection !== "above" && <line x1={x - cap / 2} x2={x + cap / 2} y1={yPx(bot)} y2={yPx(bot)} />}
      </g>
    );
  };
  const symOf = (s: ResolvedStyle, x: number, y: number, key: string, scale = 1) => (
    <Sym key={key} shape={s.symbolShape} x={x} y={y} size={s.symbolSize * scale} fill={s.symbolFill} stroke={s.symbolBorderColor} sw={s.symbolBorderWidth} />
  );
  const dsRef = (ds: number, part: DatasetPart): ElementRef => ({ type: "dataset", ds, part });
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
  if (isCategory) {
    for (const g of groups) {
      const sm = g.summary;
      const pts = g.values;
      const s = st(g.ds);
      if (!sm) continue;
      if (isNestedPlot) {
        const subs = nestedSubjects(t, g.ds);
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
        const [lo, hi] = stackRange.get(g.key) ?? [0, 0];
        if (hi > lo)
          elements.push(
            wrap(dsRef(g.ds, "bar"), `stk${g.key}`, <rect x={g.x - g.width / 2} y={yPx(hi)} width={g.width} height={Math.max(0, yPx(lo) - yPx(hi))} fill={patternFill(g.ds)} fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? s.barBorderColor : "none"} strokeWidth={s.barBorderWidth} />),
          );
        continue;
      }
      const e = errorExtent(sm, f.errorBar);
      if (kind === "bar" || kind === "contingencyBar") {
        const y1 = yPx(e.center);
        elements.push(
          wrap(dsRef(g.ds, "bar"), `bar${g.key}`, <rect x={g.x - g.width / 2} y={Math.min(y1, yBase)} width={g.width} height={Math.abs(yBase - y1)} fill={patternFill(g.ds)} fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? s.barBorderColor : "none"} strokeWidth={s.barBorderWidth} />),
        );
        if (f.errorBar !== "none" && kind === "bar") elements.push(wrap(dsRef(g.ds, "error"), `eb${g.key}`, errBar(g.x, s, e.lo, e.hi, e.center, "e", g.width * 0.7)));
        if (s.showSymbols && kind === "bar" && pts.length) {
          const ys = pts.map(yPx);
          const offs = pointOffsets(ys, g.width, s.symbolSize, f.pointLayout, g.ds + g.x);
          elements.push(wrap(dsRef(g.ds, "symbols"), `p${g.key}`, ys.map((y, i) => symOf(s, g.x + offs[i], y, String(i)))));
        }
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
          if (s.lineShow !== false && isFiniteNum(a.v) && isFiniteNum(b.v))
            lineNodes[i].push(<line key={r} x1={a.x} x2={b.x} y1={yPx(a.v)} y2={yPx(b.v)} stroke={s.lineColor} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} />);
        }
        pts.forEach((p, i) => {
          if (isFiniteNum(p.v) && st(groups[i].ds).showSymbols) symNodes[i].push(symOf(st(groups[i].ds), p.x, yPx(p.v), String(r)));
        });
      }
      groups.forEach((g, i) => lineNodes[i].length && elements.push(wrap(dsRef(g.ds, "line"), `bal${i}`, lineNodes[i])));
      groups.forEach((g, i) => symNodes[i].length && elements.push(wrap(dsRef(g.ds, "symbols"), `bas${i}`, symNodes[i])));
    }
  }

  // ---------------- XY body
  if (kind === "xy" && xA) {
    const logX = xF.scale !== "linear";
    const [d0, d1] = xA.domain;
    curves.forEach((c, ci) => {
      if (c.ds >= t.datasets.length) return;
      const s = st(c.ds);
      if (!s.fitShow) return;
      const lo = Math.max(c.xMin, Math.min(d0, d1));
      const hi = Math.min(c.xMax, Math.max(d0, d1));
      const n = 160;
      const sample: number[] = [];
      for (let i = 0; i <= n; i++) {
        const v = logX ? Math.pow(10, Math.log10(Math.max(lo, 1e-300)) + ((Math.log10(hi) - Math.log10(Math.max(lo, 1e-300))) * i) / n) : lo + ((hi - lo) * i) / n;
        sample.push(v);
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
        .defined((v) => Number.isFinite(c.predict(v)))(sample);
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
      if (f.errorBar === "none") {
        if (s.showSymbols) elements.push(wrap(dsRef(sr.ds, "symbols"), `xp${sr.ds}`, sr.points.map((p, i) => symOf(s, xPx(p.x), yPx(p.y), String(i)))));
      } else {
        elements.push(wrap(dsRef(sr.ds, "error"), `xe${sr.ds}`, sr.means.filter((p) => p.hi > p.lo).map((p, i) => errBar(xPx(p.x), s, p.lo, p.hi, p.y, String(i)))));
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
        elements.push(
          wrap(
            dsRef(sr.ds, "symbols"),
            `ck${sr.ds}`,
            sr.ticks.map(([x, y], i) =>
              s.symbolShape === "plus" || s.symbolShape === "none" ? (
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
    t.datasets.forEach((_, ds) => {
      const cells: React.ReactNode[] = [];
      for (let r = 0; r < nRows; r++) {
        const v = heat[r]?.[ds];
        const x = ds * band;
        const y = r * ch;
        const col = Number.isFinite(v) ? heatColor((v - heatLo) / span, pal) : "#eeeeee";
        cells.push(<rect key={`c${r}`} x={x} y={y} width={band} height={ch} fill={col} stroke="#ffffff" strokeWidth={0.5} />);
        if (f.heatShowValues && Number.isFinite(v))
          cells.push(
            <text key={`t${r}`} x={x + band / 2} y={y + ch / 2} fontSize={Math.min(fs * 0.85, ch * 0.6, band / 3)} fontFamily={ff} textAnchor="middle" dominantBaseline="central" fill={textOn(col)}>
              {isCorr ? v.toFixed(2) : valueLabel(v, yF)}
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
    elements.push(
      <g key="colorbar">
        <rect x={bx} y={by} width={10} height={bh} fill={`url(#${gradId})`} stroke="#000" strokeWidth={0.5} />
        {[heatHi, (heatLo + heatHi) / 2, heatLo].map((v, i) => (
          <text key={i} x={bx + 14} y={by + (i * bh) / 2} fontSize={fs * 0.85} fontFamily={ff} dominantBaseline="central" fill="#000">
            {Number.isFinite(v) ? valueLabel(v, yF) : ""}
          </text>
        ))}
      </g>,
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
        return y > 0 ? <rect key={b} x={Math.min(px0, px1)} y={yPx(y)} width={Math.abs(px1 - px0)} height={Math.max(0, yBase - yPx(y))} fill={patternFill(sr.ds)} fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? s.barBorderColor : "none"} strokeWidth={s.barBorderWidth} /> : null;
      });
      elements.push(wrap(dsRef(sr.ds, "bar"), `hb${sr.ds}`, bars));
    });
  }

  // ---------------- QQ plot
  if (kind === "qq" && xA) {
    const [d0, d1] = xA.domain;
    const lo = Math.max(Math.min(d0, d1), Math.min(...yA.domain));
    const hi = Math.min(Math.max(d0, d1), Math.max(...yA.domain));
    elements.push(<line key="qqline" x1={xPx(lo)} y1={yPx(lo)} x2={xPx(hi)} y2={yPx(hi)} stroke="#777777" strokeWidth={Math.max(0.75, aw)} strokeDasharray="5 3" />);
    for (const sr of qqSeries) {
      const s = st(sr.ds);
      elements.push(wrap(dsRef(sr.ds, "symbols"), `qq${sr.ds}`, sr.pts.map((p, i) => symOf(s, xPx(p.x), yPx(p.y), String(i)))));
    }
  }

  // ---------------- volcano plot
  if (kind === "volcano" && xA) {
    const thrY = -Math.log10(volcanoP);
    const guide = { stroke: "#888888", strokeWidth: Math.max(0.6, aw * 0.8), strokeDasharray: "4 3" };
    elements.push(<line key="vthr" x1={0} x2={plotW} y1={yPx(thrY)} y2={yPx(thrY)} {...guide} />);
    if (volcanoDiff > 0) {
      elements.push(<line key="vd1" x1={xPx(volcanoDiff)} x2={xPx(volcanoDiff)} y1={0} y2={plotH} {...guide} />);
      elements.push(<line key="vd2" x1={xPx(-volcanoDiff)} x2={xPx(-volcanoDiff)} y1={0} y2={plotH} {...guide} />);
    }
    const up = st(0);
    const down = st(1);
    const groupsV: Array<[number, ResolvedStyle | null]> = [
      [0, null],
      [-1, down],
      [1, up],
    ];
    for (const [dir, s] of groupsV) {
      const pts = volcano.filter((p) => p.dir === dir);
      if (!pts.length) continue;
      const nodes = pts.map((p, i) =>
        s ? symOf(s, xPx(p.x), yPx(p.y), String(i)) : <Sym key={i} shape="circle" x={xPx(p.x)} y={yPx(p.y)} size={f.pointSize * 0.9} fill="#b8bfc7" stroke="#8a939d" sw={0.5} />,
      );
      elements.push(dir === 0 ? <g key="vns">{nodes}</g> : wrap(dsRef(dir === 1 ? 0 : 1, "symbols"), `v${dir}`, nodes));
    }
    // Label the most significant points, nudging labels apart so they do not overlap
    const lfsV = fs * 0.75;
    const placedV: Array<{ x0: number; x1: number; y: number }> = [];
    volcano
      .filter((p) => p.dir !== 0)
      .sort((a, b) => b.y - a.y)
      .slice(0, 15)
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
        elements.push(
          <text key={`vl${i}`} x={px} y={y} fontSize={lfsV} fontFamily={ff} textAnchor={right ? "start" : "end"} fill="#333">
            {p.label}
          </text>,
        );
      });
  }

  // ---------------- ROC curve
  if (roc && xA) {
    const s = st(1);
    elements.push(<line key="rocdiag" x1={xPx(0)} y1={yPx(0)} x2={xPx(100)} y2={yPx(100)} stroke="#9a9a9a" strokeWidth={Math.max(0.6, aw * 0.8)} strokeDasharray="4 3" />);
    const d = "M" + roc.pts.map((p) => `${xPx(p.x).toFixed(2)},${yPx(p.y).toFixed(2)}`).join("L");
    elements.push(wrap(dsRef(1, "line"), "rocl", <path d={d} fill="none" stroke={s.lineColor} strokeWidth={Math.max(1.5, s.lineWidth)} strokeDasharray={dashArray(s.lineDash, s.lineWidth)} />));
    elements.push(
      <text key="rocauc" x={xPx(96)} y={yPx(6)} fontSize={fs} fontFamily={ff} textAnchor="end" fill="#000">
        {`AUC = ${roc.auc.toFixed(3)}`}
      </text>,
    );
  }

  // ---------------- residual plot
  if (kind === "residuals" && xA) {
    elements.push(<line key="r0" x1={0} x2={plotW} y1={yPx(0)} y2={yPx(0)} stroke="#777" strokeWidth={Math.max(0.75, aw)} strokeDasharray="5 3" />);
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
      const label = mode === "percent" ? `${(100 * frac).toFixed(frac < 0.1 ? 1 : 0)}%` : mode === "value" ? valueLabel(p.value, f.yAxis) : mode === "label" ? dsLabel(p.ds) : "";
      const fillCol = s.barFill === "none" ? "#ffffff" : s.barFill;
      elements.push(
        wrap(dsRef(p.ds, "bar"), `pie${p.ds}`, [
          <path key="p" d={d} fill={patternFill(p.ds)} fillRule="evenodd" fillOpacity={s.barOpacity} stroke={s.barBorderWidth > 0 ? (s.barBorderColor === s.color ? "#ffffff" : s.barBorderColor) : "none"} strokeWidth={Math.max(0.5, s.barBorderWidth)} />,
          label && frac > 0.03 ? (
            <text key="t" x={cx + lr * Math.cos(mid)} y={cy + lr * Math.sin(mid)} fontSize={fs * 0.9} fontFamily={ff} textAnchor="middle" dominantBaseline="central" fill={textOn(fillCol)} fontWeight="bold">
              {label}
            </text>
          ) : null,
        ]),
      );
    });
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
        yAxisNodes.push(<RichText key={`yl${i}`} text={yLabels[i]} x={yAxisX - o - 4} y={yPx(v)} fontSize={yLabelFs} fontFamily={ff} anchor="end" baseline="middle" weight={yF.labelBold ? "bold" : "normal"} fill={yF.labelColor} />),
      );
  }
  if (f.frame === "box") {
    yAxisNodes.push(<line key="boxr" x1={plotW} x2={plotW} y1={0} y2={plotH} stroke={yF.color} strokeWidth={ySw} strokeLinecap="square" />);
  }

  // X axis
  const xAxisNodes: React.ReactNode[] = [];
  const xSw = xF.thickness ?? aw;
  const [xo, xin] = tickExtent(xF, xF.tickLength);
  const xLabelY = xAxisY + xo + 4;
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

  // ---------------- number at risk
  const atRiskNodes: React.ReactNode[] = [];
  if (atRisk && xA) {
    const top = plotH + bottomAxis + 4;
    atRiskNodes.push(
      <text key="arh" x={-m.left + 4} y={top + fs * 0.9} fontSize={fs * 0.9} fontFamily={ff} fontWeight="bold" fill="#000">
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
          <text key={`ar${r}-${i}`} x={xPx(v)} y={y} fontSize={fs * 0.9} fontFamily={ff} textAnchor="middle" fill="#000">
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
    const lfsz = s.fontSize ?? (isStars ? fs * 1.05 : fs * 0.85);
    const ref: ElementRef = { type: "bracket", id: b.id };
    const dy0 = graph.brackets.find((x) => x.id === b.id)?.dy ?? 0;
    return (
      <g
        key={`br${b.id}`}
        className={cls(ref)}
        onPointerDown={(e) => beginDrag(e, ref, props.onBracketDrag ? (_dx, dy) => props.onBracketDrag!(b.id, Math.round((dy0 + dy) * 10) / 10) : undefined)}
        style={interactive ? { cursor: "ns-resize" } : undefined}
      >
        {interactive && <rect x={b.x1 - 4} y={b.y - lfsz * 1.3} width={b.x2 - b.x1 + 8} height={lfsz * 1.3 + Math.max(0, s.tipLength) + 4} fill="transparent" />}
        <path d={`M${b.x1},${b.y + s.tipLength}V${b.y}H${b.x2}V${b.y + s.tipLength}`} fill="none" stroke={s.color} strokeWidth={s.lineWidth} strokeDasharray={dashArray(s.dash, s.lineWidth)} />
        <text x={(b.x1 + b.x2) / 2} y={b.y - (isStars ? 1.5 : 3)} fontSize={lfsz} fontFamily={ff} fontWeight={s.bold ? "bold" : "normal"} textAnchor="middle" fill={s.labelColor}>
          {b.label}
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
    switch (legendPos) {
      case "right":
        lx = plotW + 14;
        ly = 0;
        break;
      case "insideTopRight":
        lx = plotW - legendW - inset;
        ly = inset;
        break;
      case "insideTopLeft":
        lx = inset + 4;
        ly = inset;
        break;
      case "insideBottomRight":
        lx = plotW - legendW - inset;
        ly = plotH - legendH - inset;
        break;
      case "insideBottomLeft":
        lx = inset + 4;
        ly = plotH - legendH - inset;
        break;
      case "top":
        lx = (plotW - legendW) / 2;
        ly = -legendH - 6 - bracketRise;
        break;
      case "bottom":
        lx = (plotW - legendW) / 2;
        ly = plotH + bottomAxis + atRiskH + 4;
        break;
    }
    lx += f.legendDx;
    ly += f.legendDy;
    const items: React.ReactNode[] = [];
    let cx = legendPad;
    legend.forEach((l, i) => {
      const s = st(l.ds);
      const y = horizontalLegend ? legendPad + lfs * 0.72 : legendPad + lfs * 0.72 + i * lfs * 1.45;
      const x0 = horizontalLegend ? cx : legendPad;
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
    handleNodes.push(box(plotW, xAxisY, "ew-resize", "w", "Drag to change the graph width"));
    handleNodes.push(box(yAxisX, 0, "ns-resize", "h", "Drag up to make the graph taller"));
    handleNodes.push(box(plotW, plotH, "nwse-resize", "both", "Drag to resize the graph"));
  }

  // ---------------- graph title
  const titleNode = f.title ? (
    <g key="title" {...hit({ type: "title" })} {...dblText({ type: "title" })}>
      <RichText text={f.title} x={m.left + plotW / 2} y={10 + titleFs * 1.05} fontSize={titleFs} fontFamily={ff} weight={f.titleBold ? "bold" : "normal"} fill={f.titleColor ?? "#000"} />
    </g>
  ) : null;

  const plotBg = f.plotBackground && f.plotBackground !== "none" ? f.plotBackground : "transparent";
  // with a manual axis range, values outside it must not spill over the axes and labels
  const clipData = !isPie && !isHeat && (!yF.auto || (!!xA && !xF.auto));
  const dataClipPad = 1 + Math.max(0, ...t.datasets.map((_, i) => st(i).symbolSize / 2));
  const content = (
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
        <rect x={0} y={0} width={plotW} height={plotH} fill={plotBg} onPointerDown={interactive ? (e) => beginDrag(e, { type: "plot" }) : undefined} />
        {clipData ? <g clipPath={`url(#${clipId}-data)`}>{elements}</g> : elements}
        {refNodes}
        <g key="yaxis" {...hit({ type: "axis", axis: "y" })}>
          {yAxisNodes}
        </g>
        <g key="xaxis" {...hit({ type: "axis", axis: "x" })}>
          {xAxisNodes}
        </g>
        {yTitleNode}
        {xTitleNode}
        {atRiskNodes}
        {bracketNodes}
        {legendNode}
        {shapeNodes}
        {annotationNodes}
        {handleNodes}
        {drawLayer}
        {previewNode}
      </g>
    </>
  );

  if (props.nested) {
    const n = props.nested;
    return (
      <svg x={n.x} y={n.y} width={n.width} height={n.height} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
        {content}
      </svg>
    );
  }
  return (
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
}

/** Size of the rendered graph (in points), used by layouts to keep aspect ratio. */
export function graphOuterSize(graph: GraphSpec): { w: number; h: number } {
  const f = graph.format;
  return { w: f.width + f.fontSize * 6 + 40, h: f.height + f.fontSize * 5 + 30 };
}
