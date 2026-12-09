import { getSettings } from "./settings";
import type { AxisFormat, BracketStyle, DatasetStyle, GraphFormat, GraphKind, GraphSpec, LineDash, SymbolShape } from "../types";
import { darken, lighten, paletteColor, paletteRound } from "./palettes";

export const SYMBOL_SHAPES: SymbolShape[] = ["circle", "square", "triangle", "diamond", "triangleDown", "hexagon", "star", "plus", "cross"];

/** Line styles and fill patterns used after the palette's colours have all been used once. */
const LINE_CYCLE: LineDash[] = ["solid", "dash", "dot", "dashdot", "longdash"];
const PATTERN_CYCLE: Array<NonNullable<DatasetStyle["barPattern"]>> = ["hatch", "dots", "backhatch", "crosshatch", "horizontal", "vertical"];

export const DASH_ARRAY: Record<LineDash, string | undefined> = {
  solid: undefined,
  dash: "5 3",
  longdash: "10 4",
  dot: "1.2 2.4",
  dashdot: "7 3 1.5 3",
};

export function dashArray(d: LineDash | undefined, width = 1): string | undefined {
  const base = DASH_ARRAY[d ?? "solid"];
  if (!base) return undefined;
  const k = Math.max(1, width);
  return base
    .split(" ")
    .map((x) => String(Math.round(Number(x) * k * 10) / 10))
    .join(" ");
}

export const DEFAULT_BRACKET_STYLE: BracketStyle = {
  lineWidth: 1,
  color: "#000000",
  dash: "solid",
  tipLength: 0, // plain lines; the inspector's "Bracket" shape gives them end ticks
  fontSize: null,
  labelColor: "#000000",
  bold: false,
  gap: 9,
  spacing: 18,
};

export function axisDefaults(title: string): AxisFormat {
  return {
    title,
    scale: "linear",
    auto: true,
    min: 0,
    max: 100,
    major: null,
    minorCount: 0,
    tickDir: "out",
    labelAngle: 0,
    grid: false,
    show: true,
    thickness: null,
    color: "#000000",
    tickLength: 5,
    minorTickLength: 3,
    reverse: false,
    titleFontSize: null,
    titleBold: false,
    titleItalic: false,
    titleColor: "#000000",
    showLabels: true,
    labelFontSize: null,
    labelBold: false,
    labelColor: "#000000",
    numberFormat: "auto",
    decimals: null,
    thousands: false,
    prefix: "",
    suffix: "",
    gridColor: "#d9d9d9",
    gridWidth: 0.5,
    gridDash: "solid",
    minorGrid: false,
    refLines: [],
    breakEnabled: false,
    breakFrom: 0,
    breakTo: 0,
    breakPosition: 0.3,
  };
}

/** Optional axis settings added after the first file format (filled in by migrateGraph). */
export const AXIS_EXTRA_DEFAULTS: Required<Pick<AxisFormat, "symlogConstant" | "logNonPositive" | "dateFormat" | "dateBase">> = {
  symlogConstant: 1,
  logNonPositive: "omit",
  dateFormat: "auto",
  dateBase: "spreadsheet",
};

/** Optional graph settings added after the first file format (filled in by migrateGraph). */
export const FORMAT_EXTRA_DEFAULTS = {
  xErrorDs: null,
  floatMode: "range",
  bubbleX: 0,
  bubbleY: 1,
  bubbleSize: 2,
  bubbleColor: null,
  bubbleMaxSize: 24,
  ecdfScale: "percent",
  forestNull: null,
  forestShowValues: true,
  kmCensorStyle: "auto",
  heatDecimals: null,
  pieDecimals: null,
} satisfies Partial<GraphFormat>;

/**
 * Automatic text sizes, one coherent scale built on the base font size: tick labels, category labels
 * and the legend use the base size; axis titles are 1 pt larger and the graph title 3 pt larger.
 * A size the user set on an element always wins over these.
 */
export const autoAxisTitleSize = (base: number) => base + 1;
export const autoGraphTitleSize = (base: number) => base + 3;

export function formatDefaults(): Omit<GraphFormat, "xAxis" | "yAxis"> {
  const pref = getSettings();
  return {
    width: 260,
    height: 220,
    title: "",
    titleFontSize: null,
    titleBold: false,
    fontFamily: pref.graphFont,
    fontSize: pref.graphFontSize,
    axisThickness: 1,
    palette: pref.palette,
    errorBar: pref.errorBar === "auto" ? "sd" : pref.errorBar,
    showPoints: true,
    pointSize: 5,
    pointLayout: "aligned",
    barFill: "light",
    barWidth: 0.7,
    boxWhiskers: "tukey",
    centerLine: "mean",
    connectLine: false,
    showFit: true,
    showBand: true,
    showCensorTicks: true,
    showLegend: true,
    pLabelStyle: pref.pLabelStyle,
    frame: "axes",
    axisOffset: 6,
    xAxisAt: "bottom",
    plotBackground: "#ffffff",
    pageBackground: "#ffffff",
    legendPosition: "right",
    legendFontSize: null,
    legendFrame: false,
    legendDx: 0,
    legendDy: 0,
    bracketStyle: { ...DEFAULT_BRACKET_STYLE },
    kmShowBand: false,
    kmAtRisk: false,
    kmPercent: true,
  };
}

/** Fill in any formatting fields missing from older project files. */
export function migrateGraph(g: GraphSpec): GraphSpec {
  const f = g.format as Partial<GraphFormat>;
  g.format = {
    ...formatDefaults(),
    ...f,
    // files from before lines became the default (1.4.3) drew brackets with 5 pt end ticks
    bracketStyle: { ...DEFAULT_BRACKET_STYLE, tipLength: 5, ...(f.bracketStyle ?? {}) },
    ...Object.fromEntries(Object.entries(FORMAT_EXTRA_DEFAULTS).filter(([k]) => (f as Record<string, unknown>)[k] === undefined)),
    xAxis: { ...axisDefaults(""), ...AXIS_EXTRA_DEFAULTS, ...(f.xAxis ?? {}) },
    yAxis: { ...axisDefaults(""), ...AXIS_EXTRA_DEFAULTS, ...(f.yAxis ?? {}) },
    y2Axis: { ...axisDefaults(""), ...AXIS_EXTRA_DEFAULTS, ...(f.y2Axis ?? {}) },
  } as GraphFormat;
  g.brackets ??= [];
  g.datasetStyles ??= {};
  g.annotations ??= [];
  g.shapes ??= [];
  return g;
}

/** Fully resolved appearance for one data set. */
export interface ResolvedStyle {
  color: string;
  legendLabel?: string;
  showSymbols: boolean;
  symbolShape: SymbolShape;
  symbolSize: number;
  symbolFill: string;
  symbolBorderColor: string;
  symbolBorderWidth: number;
  barFill: string;
  barOpacity: number;
  barBorderColor: string;
  barBorderWidth: number;
  barPattern: NonNullable<DatasetStyle["barPattern"]>;
  errorColor: string;
  errorWidth: number;
  errorCapWidth: number;
  errorDirection: "both" | "above" | "below";
  lineShow: boolean;
  lineColor: string;
  lineWidth: number;
  lineDash: LineDash;
  fitShow: boolean;
  fitColor: string;
  fitWidth: number;
  fitDash: LineDash;
  bandShow: boolean;
  bandColor: string;
  bandOpacity: number;
  centerColor: string;
  centerWidth: number;
  /** XY graphs: drawn against the right-hand Y axis. */
  rightAxis: boolean;
  predShow: boolean;
  predColor: string;
  predOpacity: number;
}

export function resolveStyle(graph: GraphSpec, ds: number, grouped = false): ResolvedStyle {
  const kind: GraphKind = graph.kind;
  const f = graph.format;
  const o: DatasetStyle = { ...(f.datasetDefaults ?? {}), ...(graph.datasetStyles?.[ds] ?? {}) };
  const color = o.color ?? paletteColor(f.palette, ds);
  const aw = Math.max(0.75, f.axisThickness);
  const isBarLike = kind === "bar" || kind === "contingencyBar" || kind === "box" || kind === "violin" || kind === "stacked" || kind === "stacked100" || kind === "histogram" || kind === "pie" || kind === "donut" || kind === "heatmap" || kind === "floatingBar";
  const solid = f.barFill === "solid";
  const defaultBarFill = f.barFill === "solid" ? color : f.barFill === "light" ? lighten(color, 0.6) : "#ffffff";
  // Once the palette's colours run out, later data sets get a different symbol, line style and fill
  // pattern, so data set 9 never looks exactly like data set 1. Symbol shapes cycle on a period (9)
  // that differs from every palette's length, so colour + shape pairs stay unique for many data sets.
  const round = paletteRound(f.palette, ds);
  const defaultShape: SymbolShape =
    kind === "km" ? (round ? SYMBOL_SHAPES[(round - 1) % SYMBOL_SHAPES.length] : "plus") : kind === "xy" || grouped ? SYMBOL_SHAPES[ds % SYMBOL_SHAPES.length] : round ? SYMBOL_SHAPES[round % SYMBOL_SHAPES.length] : "circle";
  const defaultDash: LineDash = round ? LINE_CYCLE[round % LINE_CYCLE.length] : "solid";
  const defaultPattern: NonNullable<DatasetStyle["barPattern"]> = round ? PATTERN_CYCLE[(round - 1) % PATTERN_CYCLE.length] : "none";
  const defaultSymbolFill = kind === "bar" && solid ? "#1b1b1b" : kind === "box" || kind === "violin" ? darken(color, 0.2) : color;
  const hollow = !!o.symbolHollow;
  return {
    color,
    legendLabel: o.legendLabel,
    showSymbols: o.showSymbols ?? (isBarLike ? f.showPoints : kind === "ecdf" ? false : true),
    symbolShape: o.symbolShape ?? defaultShape,
    symbolSize: o.symbolSize ?? f.pointSize,
    symbolFill: hollow ? "none" : o.symbolFill ?? defaultSymbolFill,
    symbolBorderColor: o.symbolBorderColor ?? (kind === "bar" && solid ? "#ffffff" : darken(color, 0.35)),
    symbolBorderWidth: o.symbolBorderWidth ?? (hollow ? 1.2 : 0.6),
    barFill: o.barFill ?? defaultBarFill,
    barOpacity: o.barOpacity ?? 1,
    barBorderColor: o.barBorderColor ?? (solid ? darken(color, 0.35) : color),
    barBorderWidth: o.barBorderWidth ?? aw,
    barPattern: o.barPattern ?? defaultPattern,
    errorColor: o.errorColor ?? (kind === "xy" ? color : solid || kind === "scatter" ? "#000000" : darken(color, 0.2)),
    errorWidth: o.errorWidth ?? aw,
    errorCapWidth: o.errorCapWidth ?? 8,
    errorDirection: o.errorDirection ?? "both",
    lineShow: o.lineShow ?? (kind === "km" || kind === "ecdf" ? true : kind === "beforeAfter" ? f.pairedLines !== false : f.connectLine),
    lineColor: o.lineColor ?? (kind === "beforeAfter" ? "#555555" : color),
    lineWidth: o.lineWidth ?? (kind === "km" || kind === "ecdf" ? Math.max(1.2, f.axisThickness * 1.5) : kind === "beforeAfter" ? Math.max(0.6, f.axisThickness * 0.8) : Math.max(1, f.axisThickness * 1.2)),
    lineDash: o.lineDash ?? defaultDash,
    fitShow: o.fitShow ?? f.showFit,
    fitColor: o.fitColor ?? color,
    fitWidth: o.fitWidth ?? Math.max(1.2, f.axisThickness * 1.5),
    fitDash: o.fitDash ?? "solid",
    bandShow: o.bandShow ?? (kind === "km" ? f.kmShowBand : f.showBand),
    bandColor: o.bandColor ?? color,
    bandOpacity: o.bandOpacity ?? 0.15,
    centerColor: o.centerColor ?? "#000000",
    centerWidth: o.centerWidth ?? Math.max(1, f.axisThickness * 1.4),
    rightAxis: kind === "xy" && o.yAxisSide === "right",
    predShow: o.predShow ?? false,
    predColor: o.predColor ?? color,
    predOpacity: o.predOpacity ?? 0.08,
  };
}
