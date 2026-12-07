import type { ModelId } from "./stats/nonlinear";

export type TableKind = "xy" | "column" | "grouped" | "contingency" | "survival" | "nested" | "multivar";
export type EntryMode = "replicates" | "meanSdN" | "meanSemN";
export type Cell = number | null;

export interface DataSet {
  id: string;
  title: string;
  /** values[subcolumn][row] */
  values: Cell[][];
}

export interface DataTable {
  id: string;
  name: string;
  kind: TableKind;
  entryMode: EntryMode;
  /** Number of replicate subcolumns (replicates mode). */
  replicates: number;
  xTitle: string;
  /** X values (XY) or survival times (Survival). */
  x: Cell[];
  rowTitles: string[];
  datasets: DataSet[];
  nRows: number;
  /** Excluded cells: keys "ds:sub:row" (ds = -1 for the X column). */
  excluded: string[];
  /** Cell formulas ("=A*2"), keyed like excluded cells: "ds:sub:row" (ds = -1 for X). */
  formulas?: Record<string, string>;
  /** Live link to a CSV file: the table reloads whenever the file changes. */
  link?: { path: string; modified: number; missing?: boolean };
}

export type AnalysisType =
  | "multreg"
  | "logistic"
  | "corrmatrix"
  | "descriptive"
  | "ttest"
  | "mannwhitney"
  | "wilcoxon"
  | "oneway"
  | "rmanova"
  | "kruskal"
  | "friedman"
  | "twoway"
  | "correlation"
  | "linreg"
  | "nonlin"
  | "contingency"
  | "survival"
  | "normality"
  | "onesample"
  | "outliers"
  | "multiplet"
  | "auc"
  | "freqdist"
  | "nested"
  | "cox"
  | "roc";

export interface AnalysisSpec {
  id: string;
  name: string;
  tableId: string;
  type: AnalysisType;
  options: AnalysisOptions;
}

export interface AnalysisOptions {
  /** Data set indexes included in the analysis. */
  datasets?: number[];
  /** Multiple-variables table: outcome (Y) / time variable. */
  yVar?: number;
  /** Multiple-variables table: predictor (X) variables / covariates. */
  xVars?: number[];
  /** Multiple-variables table: event / censoring variable (1 = event, 0 = censored) for Cox regression. */
  eventVar?: number;
  a?: number;
  b?: number;
  paired?: boolean;
  welch?: boolean;
  tails?: "two" | "greater" | "less";
  postHoc?: "tukey" | "dunnett" | "sidak" | "bonferroni" | "fisher" | "holm" | "gameshowell" | "none";
  control?: number;
  compare?: "withinRows" | "withinColumns" | "columnMeans" | "rowMeans" | "allCells";
  method?: "pearson" | "spearman";
  model?: ModelId;
  interpolate?: boolean;
  unknowns?: string;
  test?: "fisher" | "chi2" | "chi2yates";
  /** One-sample tests: hypothetical value. */
  hypothetical?: number;
  /** Normality: also test log-transformed values. */
  lognormal?: boolean;
  outlierMethod?: "rout" | "grubbs";
  /** ROUT Q (%) or Grubbs alpha (%). */
  outlierQ?: number;
  /** Multiple t tests: test per row, and multiplicity correction. */
  mtTest?: "ttest" | "welch" | "mannwhitney";
  fdr?: "bky" | "bh" | "by" | "holm" | "sidak" | "bonferroni" | "none";
  /** Q (%) or alpha (%) used to decide discoveries / significance. */
  fdrQ?: number;
  /** Area under the curve baseline. */
  baseline?: number;
  /** Frequency distribution options. */
  binWidth?: number | null;
  cumulative?: boolean;
  relative?: "count" | "percent" | "fraction";
  /** Two-way ANOVA: subcolumns are subjects measured at every row (repeated measures / mixed model). */
  repeated?: boolean;
  /** Nonlinear regression: alternative model to compare, parameter to compare between data sets, shared (global) parameters. */
  compareModel?: ModelId | "";
  compareParam?: string;
  shared?: string[];
}

export type GraphKind =
  | "corrmatrix"
  | "bar"
  | "scatter"
  | "box"
  | "violin"
  | "beforeAfter"
  | "xy"
  | "km"
  | "contingencyBar"
  | "stacked"
  | "stacked100"
  | "heatmap"
  | "histogram"
  | "qq"
  | "volcano"
  | "pie"
  | "donut"
  | "nestedScatter"
  | "superplot"
  | "roc"
  | "residuals";
export type PaletteId =
  | "classic"
  | "colorblind"
  | "viridis"
  | "grayscale"
  | "nature"
  | "science"
  | "lancet"
  | "nejm"
  | "jama"
  | "tableau"
  | "set1"
  | "dark2"
  | "pastel"
  | "plasma"
  | "warm"
  | "cool"
  | "earth"
  | "neon";
/** "quartiles" = median and quartile lines inside violins (treated as median ± IQR elsewhere). */
export type ErrorBarMode = "sd" | "sem" | "ci" | "iqr" | "quartiles" | "range" | "none";
export type AxisScale = "linear" | "log10" | "log2";
export type SymbolShape = "circle" | "square" | "triangle" | "triangleDown" | "diamond" | "plus" | "cross" | "star" | "hexagon" | "none";
export type LineDash = "solid" | "dash" | "longdash" | "dot" | "dashdot";
export type FillPattern = "none" | "hatch" | "backhatch" | "crosshatch" | "horizontal" | "vertical" | "dots";
export type NumberFormat = "auto" | "decimal" | "scientific" | "exponential" | "power10" | "si" | "percent";

export interface ReferenceLine {
  id: string;
  value: number;
  color: string;
  width: number;
  dash: LineDash;
  label: string;
}

export interface AxisFormat {
  title: string;
  scale: AxisScale;
  auto: boolean;
  min: number;
  max: number;
  /** Major tick interval (null = automatic). */
  major: number | null;
  minorCount: number;
  tickDir: "out" | "in" | "cross" | "none";
  labelAngle: number;
  grid: boolean;
  // ---- appearance
  show: boolean;
  /** null = use the graph's axis thickness */
  thickness: number | null;
  color: string;
  tickLength: number;
  minorTickLength: number;
  reverse: boolean;
  // ---- title
  titleFontSize: number | null;
  titleBold: boolean;
  titleItalic: boolean;
  titleColor: string;
  // ---- tick labels
  showLabels: boolean;
  labelFontSize: number | null;
  labelBold: boolean;
  labelColor: string;
  numberFormat: NumberFormat;
  decimals: number | null;
  thousands: boolean;
  prefix: string;
  suffix: string;
  // ---- grid lines
  gridColor: string;
  gridWidth: number;
  gridDash: LineDash;
  minorGrid: boolean;
  // ---- additional ticks and grid lines
  refLines: ReferenceLine[];
  // ---- discontinuous axis (linear only)
  breakEnabled: boolean;
  breakFrom: number;
  breakTo: number;
  /** Fraction of the axis length given to the lower segment. */
  breakPosition: number;
}

/** Per-data-set appearance overrides (anything unset falls back to graph defaults). */
export interface DatasetStyle {
  color?: string;
  legendLabel?: string;
  // symbols
  showSymbols?: boolean;
  symbolShape?: SymbolShape;
  symbolSize?: number;
  symbolFill?: string;
  symbolHollow?: boolean;
  symbolBorderColor?: string;
  symbolBorderWidth?: number;
  // bars / boxes / violins
  barFill?: string;
  barOpacity?: number;
  barBorderColor?: string;
  barBorderWidth?: number;
  barPattern?: FillPattern;
  // error bars
  errorColor?: string;
  errorWidth?: number;
  errorCapWidth?: number;
  errorDirection?: "both" | "above" | "below";
  // connecting line / survival line
  lineShow?: boolean;
  lineColor?: string;
  lineWidth?: number;
  lineDash?: LineDash;
  // curve fit / regression
  fitShow?: boolean;
  fitColor?: string;
  fitWidth?: number;
  fitDash?: LineDash;
  bandShow?: boolean;
  bandColor?: string;
  bandOpacity?: number;
  // center line (scatter dot plot)
  centerColor?: string;
  centerWidth?: number;
}

export interface BracketStyle {
  lineWidth: number;
  color: string;
  dash: LineDash;
  tipLength: number;
  fontSize: number | null;
  labelColor: string;
  bold: boolean;
  /** Gap between data and lowest bracket (pt). */
  gap: number;
  /** Vertical spacing between stacked brackets (pt). */
  spacing: number;
}

export interface Annotation {
  id: string;
  text: string;
  /** Position in points relative to the plot area's top-left corner. */
  x: number;
  y: number;
  fontSize: number;
  fontFamily: string | null;
  bold: boolean;
  italic: boolean;
  color: string;
  rotate: number;
  anchor: "start" | "middle" | "end";
  box: boolean;
  underline?: boolean;
}

export type ShapeKind = "line" | "arrow" | "doubleArrow" | "rect" | "ellipse";

/** A drawn object on a graph (coordinates in points relative to the plot area's top-left). */
export interface GraphShape {
  id: string;
  kind: ShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  dash: LineDash;
  /** Fill for rectangles / ellipses ("none" = transparent). */
  fill: string;
}

export type LegendPosition = "right" | "insideTopRight" | "insideTopLeft" | "insideBottomRight" | "insideBottomLeft" | "top" | "bottom" | "none";

export interface GraphFormat {
  width: number;
  height: number;
  title: string;
  titleFontSize: number | null;
  titleBold: boolean;
  titleColor?: string;
  fontFamily: string;
  fontSize: number;
  axisThickness: number;
  palette: PaletteId;
  errorBar: ErrorBarMode;
  showPoints: boolean;
  pointSize: number;
  pointLayout: "jitter" | "aligned" | "center";
  barFill: "solid" | "light" | "hollow";
  barWidth: number;
  boxWhiskers: "tukey" | "minmax" | "p10p90" | "p5p95";
  centerLine: "mean" | "median";
  connectLine: boolean;
  /** Before-after graphs: draw lines joining each subject's values (default on). */
  pairedLines?: boolean;
  showFit: boolean;
  showBand: boolean;
  showCensorTicks: boolean;
  showLegend: boolean;
  pLabelStyle: "stars" | "exact";
  xAxis: AxisFormat;
  yAxis: AxisFormat;
  // ---- frame & background
  frame: "axes" | "offset" | "box" | "none";
  axisOffset: number;
  /** Where the X axis crosses the Y axis. */
  xAxisAt: "bottom" | "zero";
  plotBackground: string;
  pageBackground: string;
  // ---- legend
  legendPosition: LegendPosition;
  legendFontSize: number | null;
  legendFrame: boolean;
  legendDx: number;
  legendDy: number;
  // ---- significance brackets
  bracketStyle: BracketStyle;
  // ---- survival
  kmShowBand: boolean;
  kmAtRisk: boolean;
  kmPercent: boolean;
  // ---- histograms, heat maps, pies, volcano plots
  binWidth?: number | null;
  histCumulative?: boolean;
  histRelative?: "count" | "percent" | "fraction";
  heatPalette?: "viridis" | "magma" | "blueRed" | "whiteRed" | "grayscale";
  heatShowValues?: boolean;
  pieLabels?: "percent" | "value" | "label" | "none";
  volcanoP?: number;
  volcanoDiff?: number;
  /** Fixed color-scale range for heat maps (e.g. [-1, 1] for correlations). */
  heatRange?: [number, number];
  /** Default look for every data set (from Graph preferences); per-data-set overrides win. */
  datasetDefaults?: Partial<DatasetStyle>;
}

export interface Bracket {
  id: string;
  keyA: string;
  keyB: string;
  label: string;
  /** Vertical drag offset in points (negative = up). */
  dy: number;
  /** Optional per-bracket style overrides. */
  style?: Partial<BracketStyle>;
}

export interface GraphSpec {
  id: string;
  name: string;
  tableId: string;
  kind: GraphKind;
  format: GraphFormat;
  brackets: Bracket[];
  datasetStyles?: Record<number, DatasetStyle>;
  annotations?: Annotation[];
  shapes?: GraphShape[];
}

export interface LayoutPanel {
  id: string;
  graphId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutSpec {
  id: string;
  name: string;
  page: "letter" | "a4";
  orientation: "portrait" | "landscape";
  panels: LayoutPanel[];
  showLabels: boolean;
  labelSize: number;
  labelFont: string;
}

export interface InfoSheet {
  id: string;
  name: string;
  title: string;
  date: string;
  experimenter: string;
  protocol: string;
  notes: string;
}

export interface Project {
  version: 1;
  name: string;
  tables: DataTable[];
  infos: InfoSheet[];
  analyses: AnalysisSpec[];
  graphs: GraphSpec[];
  layouts: LayoutSpec[];
}

export type SelectionType = "table" | "info" | "analysis" | "graph" | "layout";
export interface Selection {
  type: SelectionType;
  id: string;
}
