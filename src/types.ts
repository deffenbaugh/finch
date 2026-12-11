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
  /** Grouped tables: name of the factor the rows stand for ("Genotype", "Time"); empty = "Row factor". */
  rowFactorTitle?: string;
  datasets: DataSet[];
  nRows: number;
  /** Excluded cells: keys "ds:sub:row" (ds = -1 for the X column). */
  excluded: string[];
  /** Cell formulas ("=A*2"), keyed like excluded cells: "ds:sub:row" (ds = -1 for X). */
  formulas?: Record<string, string>;
  /** Live link to a CSV file: the table reloads whenever the file changes. */
  link?: { path: string; modified: number; missing?: boolean };
  /**
   * Calculated table: its values come from another table through a list of steps (normalize, log…) and are
   * worked out again whenever that table changes. The values stored here are the last result.
   */
  derived?: DerivedSpec;
}

export interface DerivedStep {
  kind: "log10x" | "log10y" | "log2y" | "lny" | "multiply" | "normalizeMinMax" | "normalizeControl" | "normalizeFirstRow" | "baselineFirstRow" | "baselineDataset";
  /** Control / baseline data set (index in the source table). */
  control?: number;
  /** multiply: the factor. */
  factor?: number;
}

export interface DerivedSpec {
  sourceId: string;
  steps: DerivedStep[];
  /** Why the last calculation failed (the values are then the last good ones). */
  error?: string;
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
  | "roc"
  // counts, diagnostics and survival (src/lib/analyses/categorical.tsx)
  | "mcnemar"
  | "binomial"
  | "mantelhaenszel"
  | "roccompare"
  // group comparisons (src/lib/analyses/groups.tsx)
  | "threeway"
  | "rmtwowayboth"
  | "equivalence"
  | "ks2"
  | "pcorrect"
  // relationships, curves and multivariable models (src/lib/analyses/models.tsx)
  | "deming"
  | "blandaltman"
  | "poisson"
  | "pca"
  | "partialcorr"
  | "smoothing"
  | "mixed";

export interface AnalysisSpec {
  id: string;
  name: string;
  tableId: string;
  type: AnalysisType;
  options: AnalysisOptions;
}

export interface AnalysisOptions {
  /** Confidence level for intervals, as a fraction (default 0.95). */
  confidenceLevel?: number;
  /** Significance threshold for "Significant?" columns and stars cut-off (default 0.05). */
  alpha?: number;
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
  /** Set when one of the two compared data sets was deleted; cleared when the analysis is edited. */
  deletedDataset?: string;
  paired?: boolean;
  welch?: boolean;
  tails?: "two" | "greater" | "less";
  postHoc?: "tukey" | "dunnett" | "sidak" | "bonferroni" | "fisher" | "holm" | "gameshowell" | "dunnettt3" | "scheffe" | "none";
  control?: number;
  compare?: "withinRows" | "withinColumns" | "columnMeans" | "rowMeans" | "allCells";
  method?: "pearson" | "spearman" | "kendall";
  model?: ModelId;
  interpolate?: boolean;
  unknowns?: string;
  test?: "fisher" | "chi2" | "chi2yates";
  /** Kruskal-Wallis: also run Mood's median test. */
  medianTest?: boolean;
  /** Two-group t tests: the difference (B − A) under the null hypothesis (default 0). */
  nullDiff?: number;
  /** Linear regression: Y values to read X from (standard curve), and X values to predict Y at. */
  predictX?: string;
  /** Linear regression: list leverage, standardized residuals and Cook's distance for each point. */
  diagnostics?: boolean;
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
  // ---- counts, diagnostics and survival (src/lib/analyses/categorical.tsx)
  /** 2×2 tables: position (0/1) of the reference group column, and of the event (outcome of interest) row. */
  refGroup?: 0 | 1;
  eventOutcome?: 0 | 1;
  /** Contingency: also summarize the 2×2 table as a diagnostic test; prevalence (fraction) for predictive values. */
  diagnostic?: boolean;
  prevalence?: number | null;
  /** Contingency: chi-square test for trend across ordered columns (2-row tables). */
  trendTest?: boolean;
  /** Confidence-interval method for proportions. */
  ciMethod?: "clopper-pearson" | "wilson" | "wald";
  /** Binomial test: hypothetical proportion. */
  p0?: number;
  /** Survival: weighting of the log-rank family, correction for pairwise tests, RMST horizon, number-at-risk times. */
  survWeight?: "logrank" | "gehan-breslow" | "tarone-ware" | "peto-peto";
  pairAdjust?: "holm" | "bonferroni" | "none";
  rmstTau?: number | null;
  riskTimes?: string;
  /** ROC: partial area over this specificity range (%). */
  paucLow?: number | null;
  paucHigh?: number | null;
  /** Comparing two ROC curves: different subjects (unpaired), with the status column of curve 2. */
  rocUnpaired?: boolean;
  eventVar2?: number;
  // ---- group comparisons and describing data
  /** Paired t test from summary data: mean and SD of the differences (B - A) and number of pairs. */
  diffMean?: number;
  diffSd?: number;
  diffN?: number;
  /** One-way ANOVA: test for linear trend across the columns (left to right). */
  trend?: boolean;
  /** One-way repeated measures: sphericity correction (auto = Geisser-Greenhouse when Mauchly's P < alpha). */
  sphericity?: "none" | "gg" | "hf" | "auto";
  /** Dunn's test after Kruskal-Wallis / Friedman: all pairs or each group vs. the control, and the correction. */
  dunnCompare?: "all" | "control";
  dunnCorrection?: "bonferroni" | "sidak" | "holm" | "holmSidak" | "none";
  /** Equivalence test: margins for the difference B - A; non-inferiority uses only the lower margin. */
  eqLower?: number;
  eqUpper?: number;
  eqKind?: "equivalence" | "noninferiority";
  /** P value correction method (Correct a list of P values). */
  pMethod?: "bonferroni" | "sidak" | "holm" | "holmSidak" | "hochberg" | "bh" | "by" | "bky";
  /** Three-way ANOVA / two-way RM on both factors: factor names. */
  factorNames?: string[];
  // ---- relationships, curves and multivariable models (src/lib/analyses/models.tsx)
  /** Nonlinear regression: how each point is weighted. */
  weighting?: "none" | "1/Y^2" | "1/Y" | "1/X^2" | "1/SD^2" | "poisson";
  /** Nonlinear regression: per-parameter constraint (fixed value, or lower/upper limits; null = no limit). */
  constraints?: Record<string, { mode: "free" | "fixed" | "range"; value?: number | null; lower?: number | null; upper?: number | null }>;
  /** Nonlinear regression: initial values by parameter name (others are estimated from the data). */
  initialValues?: Record<string, number>;
  /** Nonlinear regression: robust fit; ROUT outlier removal (Q in outlierQ); profile-likelihood CIs. */
  robust?: boolean;
  removeOutliers?: boolean;
  profileCI?: boolean;
  /** Nonlinear regression: fit the typed `equation` instead of `model`. */
  useEquation?: boolean;
  equation?: string;
  /** Nonlinear regression (IC50 models): radioligand concentration and Kd for the Cheng-Prusoff Ki. */
  radioligand?: number | null;
  kd?: number | null;
  /** Linear regression: force the line through the origin or through (fixedX, fixedY). */
  lineThrough?: "none" | "origin" | "point";
  fixedX?: number;
  fixedY?: number;
  /** Multiple linear regression: X variables treated as categorical, and pairwise interactions (data-set indexes). */
  categorical?: number[];
  interactions?: Array<[number, number]>;
  /** Logistic regression: probability cutoff of the classification table. */
  cutoff?: number;
  /** Deming regression: ratio of the error variances (Y / X). */
  errorRatio?: number;
  /** Bland-Altman: compare as differences, ratios or % differences. */
  baMode?: "difference" | "ratio" | "percent";
  /** Poisson regression: exposure variable (its log is the offset), or null. */
  offsetVar?: number | null;
  /** Mixed-effects model: subject (cluster) variable, random-slope variable (or null), X variables treated as categories, outcome family. */
  subjectVar?: number;
  slopeVar?: number | null;
  factorVars?: number[];
  mixedFamily?: "gaussian" | "binomial" | "poisson";
  /** Mixed-effects model: add every two-way interaction between the fixed effects. */
  mixedInteractions?: boolean;
  /** PCA: standardise variables; number of random data sets for parallel analysis (0 = none). */
  standardize?: boolean;
  parallelIters?: number;
  /** Smoothing: method and its setting (LOWESS span, spline df, moving-average window), then derivative / integral. */
  smoothMethod?: "none" | "lowess" | "spline" | "movingAverage";
  span?: number;
  splineDf?: number;
  window?: number;
  calculus?: "none" | "derivative" | "second" | "integral";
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
  | "residuals"
  // ---- added graph kinds (estimation plot, floating bars, bubble, Bland-Altman, cumulative distribution, forest)
  | "estimation"
  | "floatingBar"
  | "bubble"
  | "blandAltman"
  | "ecdf"
  | "forest";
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
/** "symlog" = symmetric log: log-like, but handles 0 and negative values (linear within ± the threshold). */
export type AxisScale = "linear" | "log10" | "log2" | "symlog";
export type SymbolShape = "circle" | "square" | "triangle" | "triangleDown" | "diamond" | "plus" | "cross" | "star" | "hexagon" | "none";
export type LineDash = "solid" | "dash" | "longdash" | "dot" | "dashdot";
export type FillPattern = "none" | "hatch" | "backhatch" | "crosshatch" | "horizontal" | "vertical" | "dots";
export type NumberFormat = "auto" | "decimal" | "scientific" | "exponential" | "power10" | "si" | "percent" | "date";
/** How a date axis labels its ticks. */
export type DateFormat = "auto" | "iso" | "dmy" | "mdy" | "dayMonth" | "monthYear" | "month" | "year" | "time" | "dateTime";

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
  /** X axis: angle of the tick labels, -90 to 90 (0 = level, tilted automatically when they would overlap; negative tilts the other way). */
  labelAngle: number;
  /** Extra space between the axis and its numbers / labels, in points (can be negative to pull them closer). */
  labelGap?: number;
  /** Extra space between the numbers / labels and the axis title, in points. */
  titleGap?: number;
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
  // ---- optional (filled in by migrateGraph)
  /** Symmetric log axis: the axis is linear between -constant and +constant (default 1). */
  symlogConstant?: number;
  /** Log axis: values ≤ 0 are left out ("omit", default) or drawn at the bottom of the axis ("clip"). */
  logNonPositive?: "omit" | "clip";
  /** Date axis (number format "date"): label style, and what the numbers count (spreadsheet serial days, or seconds since 1970). */
  dateFormat?: DateFormat;
  dateBase?: "spreadsheet" | "unix";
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
  /** XY graphs: plot this data set against the right-hand Y axis. */
  yAxisSide?: "left" | "right";
  /** Fitted curves: shaded 95% prediction band (where the fit provides one). */
  predShow?: boolean;
  predColor?: string;
  predOpacity?: number;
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

/** Smaller graph parts that can be clicked and styled (see src/graph/parts.ts). */
export type GraphPartId =
  | "volcanoNS"
  | "volcanoGuides"
  | "pointLabels"
  | "refLine"
  | "statLabel"
  | "baLimits"
  | "heatCells"
  | "colorBar"
  | "stackOutline"
  | "atRisk";

export interface PartStyle {
  show?: boolean;
  /** Line, border or text color. */
  color?: string;
  /** Fill color (points, empty heat-map cells). */
  fill?: string;
  /** Line width (pt). */
  width?: number;
  dash?: LineDash;
  /** Point size (pt). */
  size?: number;
  fontSize?: number;
  /** How many items to label. */
  count?: number;
}

export interface GraphFormat {
  /** Bars, dots and boxes run sideways: groups down the left, values along the bottom (category graphs only). */
  horizontal?: boolean;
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
  /** stars, exact (2 significant figures) or exact4 (4 decimals). */
  pLabelStyle: "stars" | "exact" | "exact4";
  /** Keep this graph's own data set colors instead of the project's group colors. */
  independentColors?: boolean;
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
  /** Styles of graph parts (non-significant points, reference lines, labels, outlines…); unset = default. */
  parts?: Partial<Record<GraphPartId, PartStyle>>;
  /** Fixed color-scale range for heat maps (e.g. [-1, 1] for correlations). */
  heatRange?: [number, number];
  /** Default look for every data set (from Graph preferences); per-data-set overrides win. */
  datasetDefaults?: Partial<DatasetStyle>;
  // ---- optional (filled in by migrateGraph)
  /** Right-hand Y axis (XY graphs; used by data sets whose yAxisSide is "right"). */
  y2Axis?: AxisFormat;
  /** XY graphs: data set whose values are the ± X error of each row (null = no X error bars). */
  xErrorDs?: number | null;
  /** Floating bars: min to max, mean ± SD, or quartiles. */
  floatMode?: "range" | "sd" | "iqr";
  /** Bubble plot: variables (data set indexes) for X, Y, bubble size and (optional) color. */
  bubbleX?: number;
  bubbleY?: number;
  bubbleSize?: number;
  bubbleColor?: number | null;
  /** Diameter (pt) of the largest bubble. */
  bubbleMaxSize?: number;
  /** Cumulative distribution: Y as fraction (0–1) or percent (0–100). */
  ecdfScale?: "fraction" | "percent";
  /** Forest plot: line of no effect (0 for differences, 1 for ratios) and the "estimate [CI]" column. */
  forestNull?: number | null;
  forestShowValues?: boolean;
  /** Survival graphs: censored subjects shown as vertical ticks, the data set's symbol, or automatic (symbol unless it is "+"). */
  kmCensorStyle?: "auto" | "tick" | "symbol";
  /** Decimal places of heat-map cell labels and pie / donut labels (null = automatic). */
  heatDecimals?: number | null;
  pieDecimals?: number | null;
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
  /** The analysis (results sheet) the P value came from. */
  sourceId?: string;
  /** The label was typed by hand: it no longer follows the P value of the results sheet. */
  custom?: boolean;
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
  /** The analysis whose results the significance brackets use, when several analyses compare the same groups. */
  pSourceId?: string;
  /**
   * Multiple-variables tables: the graph shows variable `y` (a data set index), split into groups by the
   * values of variable `group` or by the row titles ("rows"). Unset: every variable side by side.
   */
  vars?: { y: number; group?: number | "rows" };
}

export interface LayoutPanel {
  id: string;
  /** The graph shown in the panel ("" for panels with other `content`). */
  graphId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Page of the layout the panel is on (0 = first page; missing = 0). */
  page?: number;
  /** A panel that shows something other than a graph (data table, result table, text box, line or arrow). */
  content?: LayoutContent;
}

/** Font settings of a table or text panel on a layout. */
export interface LayoutFont {
  fontSize: number;
  fontFamily: string;
  color: string;
  bold?: boolean;
  italic?: boolean;
}

export type LayoutContent =
  | ({ kind: "table"; tableId: string } & LayoutFont)
  | ({ kind: "results"; analysisId: string; /** Section index, or -1 / missing for all sections. */ section?: number } & LayoutFont)
  | ({ kind: "text"; text: string; align: "start" | "middle" | "end"; box: boolean } & LayoutFont)
  | {
      kind: "shape";
      shape: LayoutShapeKind;
      color: string;
      width: number;
      dash: LineDash;
      fill: string;
      /**
       * Lines and arrows run from the bottom-left to the top-right corner of the panel instead of top-left to bottom-right.
       * Triangles, brackets and braces are drawn upside down.
       */
      flip?: boolean;
      /** Lines and arrows run right-to-left (the arrowhead sits at the left end). */
      reverse?: boolean;
      /** Opacity of the fill, 0–1 (missing = 1). */
      fillOpacity?: number;
      /** Corner radius (points) of rounded rectangles. */
      radius?: number;
    };

/** Shapes that can be put on a layout page: the graph shapes plus a few more. */
export type LayoutShapeKind = ShapeKind | "roundRect" | "triangle" | "diamond" | "star" | "hexagon" | "bracket" | "brace";

export interface LayoutSpec {
  id: string;
  name: string;
  page: "letter" | "a4";
  orientation: "portrait" | "landscape";
  panels: LayoutPanel[];
  showLabels: boolean;
  labelSize: number;
  labelFont: string;
  /** Number of pages (missing = 1). Panels say which page they are on. */
  pages?: number;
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
  /** Mistake-checker findings the user dismissed (finding ids). */
  dismissedChecks?: string[];
  /** One color per group name (lower case) shared by every graph (see lib/groupColors.ts). */
  groupColors?: Record<string, string>;
  /** Change history, oldest first (only in saved files: while open it lives in lib/changeLog.ts). */
  history?: ChangeEntry[];
}

/** One recorded change (see lib/changeLog.ts). */
export interface ChangeEntry {
  /** Milliseconds since 1970. */
  time: number;
  kind: "data" | "analysis" | "graph" | "project";
  what: string;
  /** Cells with old → new values, changed options… */
  details?: string[];
}

export type SelectionType = "table" | "info" | "analysis" | "graph" | "layout";
export interface Selection {
  type: SelectionType;
  id: string;
}
