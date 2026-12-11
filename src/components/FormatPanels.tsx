import React from "react";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useStore } from "../store/project";
import type { Annotation, AxisFormat, BracketStyle, DataTable, DatasetStyle, FillPattern, GraphFormat, GraphShape, GraphSpec, LegendPosition, LineDash, NumberFormat, ShapeKind, SymbolShape } from "../types";
import { NumberInput, Select, TextInput, useRowLabel } from "./common";
import { ColorButton } from "./ColorPicker";
import { autoAxisTitleSize, autoGraphTitleSize, axisDefaults, AXIS_EXTRA_DEFAULTS, DEFAULT_BRACKET_STYLE, SYMBOL_SHAPES, resolveStyle, dashArray } from "../lib/styles";
import { RICH_TEXT_HELP } from "../graph/RichText";
import { DATE_FORMATS } from "../graph/dates";
import { PALETTES } from "../lib/palettes";
import { hasCategoryAxis, letter } from "../lib/factory";
import { uid } from "../lib/ids";
import { bracketLabel } from "../lib/analyses";
import { addPValueBrackets, bracketP, relabelBrackets, setKmPercent, shownBracketLabel } from "../lib/actions";
import type { DatasetPart } from "../graph/GraphView";
import { PART_INFO, partLabel, partStyle, partsFor } from "../graph/parts";
import type { GraphPartId, PartStyle } from "../types";

/** Axis number formats, shown in the axis panel, the toolbar and Graph preferences. */
export const NUMBER_FORMATS: Array<{ value: NumberFormat; label: string }> = [
  { value: "auto", label: "Automatic" },
  { value: "decimal", label: "Decimal (1,234.5)" },
  { value: "power10", label: "Scientific (1.2×10³)" },
  { value: "scientific", label: "E notation (1.2E3)" },
  { value: "exponential", label: "Exponential (1.2e+3)" },
  { value: "si", label: "SI prefix (1.2k, 5µ)" },
  { value: "percent", label: "Percent (×100 %)" },
];

// ------------------------------------------------------------------ layout helpers

export function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  const { ref, labelId } = useRowLabel();
  return (
    <div className="insp-row" title={hint} ref={ref}>
      <label id={labelId}>{label}</label>
      <div className="flex items-center gap-1">{children}</div>
    </div>
  );
}

export function Sec({ title, children, defaultOpen = true, highlight = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean; highlight?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  React.useEffect(() => {
    if (highlight) setOpen(true);
  }, [highlight]);
  return (
    <div className={`border-b border-[#dde4ec] ${highlight ? "bg-[#f2f7ff]" : ""}`}>
      <button className="flex w-full items-center gap-1 px-2.5 py-1.5 text-left text-[11.5px] font-semibold text-[#23405f] hover:bg-[#f3f6fa]" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {title}
      </button>
      {open && <div className="px-3 pb-2">{children}</div>}
    </div>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="my-1 flex cursor-default items-center gap-2 text-[11.5px]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

const DASHES: Array<{ value: LineDash; label: string }> = [
  { value: "solid", label: "Solid" },
  { value: "dash", label: "Dashed" },
  { value: "longdash", label: "Long dash" },
  { value: "dot", label: "Dotted" },
  { value: "dashdot", label: "Dash-dot" },
];

export function DashSelect({ value, onChange }: { value: LineDash; onChange: (v: LineDash) => void }) {
  return (
    <div className="flex items-center gap-1">
      <svg width={34} height={10}>
        <line x1={1} x2={33} y1={5} y2={5} stroke="#222" strokeWidth={1.5} strokeDasharray={dashArray(value, 1.5)} />
      </svg>
      <Select value={value} onChange={onChange} options={DASHES} width={92} />
    </div>
  );
}

const SHAPE_LABEL: Record<SymbolShape, string> = {
  circle: "●",
  square: "■",
  triangle: "▲",
  triangleDown: "▼",
  diamond: "◆",
  hexagon: "⬢",
  star: "★",
  plus: "+",
  cross: "×",
  none: "∅",
};

export function ShapePicker({ value, onChange }: { value: SymbolShape; onChange: (v: SymbolShape) => void }) {
  return (
    <div className="flex flex-wrap gap-[2px]" style={{ maxWidth: 160 }}>
      {[...SYMBOL_SHAPES, "none" as SymbolShape].map((s) => (
        <button
          key={s}
          title={s}
          className={`h-[22px] w-[22px] rounded border text-[13px] leading-none ${value === s ? "border-sp-blue bg-[#dbe9fb]" : "border-[#c5d0dc] bg-white hover:bg-[#f0f4f9]"}`}
          onClick={() => onChange(s)}
        >
          {SHAPE_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

const PATTERNS: Array<{ value: FillPattern; label: string }> = [
  { value: "none", label: "Solid fill" },
  { value: "hatch", label: "Diagonal ////" },
  { value: "backhatch", label: "Diagonal \\\\\\\\" },
  { value: "crosshatch", label: "Cross-hatch" },
  { value: "horizontal", label: "Horizontal" },
  { value: "vertical", label: "Vertical" },
  { value: "dots", label: "Dots" },
];

const FONTS = ["Arial", "Helvetica", "Times New Roman", "Georgia", "Courier New", "Verdana"];

// ------------------------------------------------------------------ mutation helpers

export function useGraphEdit(graphId: string) {
  const apply = useStore((s) => s.apply);
  const g = (d: { graphs: GraphSpec[] }) => d.graphs.find((x) => x.id === graphId)!;
  return {
    setF: (patch: Partial<GraphFormat>, key = Object.keys(patch).join(",")) => apply((d) => void Object.assign(g(d).format, patch), `fmt-${graphId}-${key}`),
    setAxis: (which: "xAxis" | "yAxis" | "y2Axis", patch: Partial<AxisFormat>) =>
      apply((d) => {
        const fm = g(d).format;
        fm[which] = { ...axisDefaults(""), ...(fm[which] ?? {}), ...patch };
      }, `ax-${graphId}-${which}-${Object.keys(patch).join(",")}`),
    setDs: (dsList: number[], patch: Partial<DatasetStyle>) =>
      apply((d) => {
        const gr = g(d);
        gr.datasetStyles ??= {};
        for (const ds of dsList) gr.datasetStyles[ds] = { ...(gr.datasetStyles[ds] ?? {}), ...patch };
      }, `ds-${graphId}-${dsList.join(".")}-${Object.keys(patch).join(",")}`),
    resetDs: (dsList: number[]) =>
      apply((d) => {
        const gr = g(d);
        for (const ds of dsList) delete gr.datasetStyles?.[ds];
      }),
    setBracketStyle: (patch: Partial<BracketStyle>) => apply((d) => void (g(d).format.bracketStyle = { ...DEFAULT_BRACKET_STYLE, ...g(d).format.bracketStyle, ...patch }), `bs-${graphId}-${Object.keys(patch).join(",")}`),
    setBracket: (id: string, patch: { label?: string; style?: Partial<BracketStyle> | undefined; dy?: number; custom?: boolean }) =>
      apply((d) => {
        const b = g(d).brackets.find((x) => x.id === id);
        if (!b) return;
        if (patch.label !== undefined) {
          b.label = patch.label;
          b.custom = true;
        }
        if (patch.custom === false) delete b.custom;
        if (patch.dy !== undefined) b.dy = patch.dy;
        if ("style" in patch) b.style = patch.style ? { ...(b.style ?? {}), ...patch.style } : undefined;
      }, `br-${id}-${Object.keys(patch).join(",")}`),
    removeBracket: (id: string) => apply((d) => void (g(d).brackets = g(d).brackets.filter((b) => b.id !== id))),
    setAnnotation: (id: string, patch: Partial<Annotation>) => apply((d) => void Object.assign(g(d).annotations!.find((a) => a.id === id)!, patch), `an-${id}-${Object.keys(patch).join(",")}`),
    removeAnnotation: (id: string) => apply((d) => void (g(d).annotations = (g(d).annotations ?? []).filter((a) => a.id !== id))),
    setShape: (id: string, patch: Partial<GraphShape>) => apply((d) => void Object.assign(g(d).shapes!.find((x) => x.id === id)!, patch), `shape-${id}-${Object.keys(patch).join(",")}`),
    setPart: (id: GraphPartId, patch: Partial<PartStyle> | null) =>
      apply((d) => {
        const fm = g(d).format;
        fm.parts ??= {};
        if (patch === null) delete fm.parts[id];
        else fm.parts[id] = { ...(fm.parts[id] ?? {}), ...patch };
      }, `part-${graphId}-${id}-${patch ? Object.keys(patch).join(",") : "reset"}`),
    removeShape: (id: string) => apply((d) => void (g(d).shapes = (g(d).shapes ?? []).filter((x) => x.id !== id))),
    addShape: (kind: ShapeKind, x1: number, y1: number, x2: number, y2: number, style?: Partial<GraphShape>): string => {
      const id = uid("sh");
      apply((d) => {
        const gr = g(d);
        gr.shapes ??= [];
        gr.shapes.push({ id, kind, x1, y1, x2, y2, color: "#000000", width: 1, dash: "solid", fill: "none", ...style });
      });
      return id;
    },
    addAnnotation: (a?: Partial<Annotation>): string => {
      const id = uid("tx");
      apply((d) => {
        const gr = g(d);
        gr.annotations ??= [];
        gr.annotations.push({ id, text: "Text", x: gr.format.width / 2, y: 14, fontSize: gr.format.fontSize, fontFamily: null, bold: false, italic: false, color: "#000000", rotate: 0, anchor: "middle", box: false, ...a });
      });
      return id;
    },
  };
}

// ------------------------------------------------------------------ data set panel

const PART_SECTIONS: Record<DatasetPart, string> = { symbols: "symbols", bar: "bar", error: "error", line: "line", fit: "fit", band: "fit", center: "center" };

export function DatasetPanel({ graph, table, ds, part, onDsChange }: { graph: GraphSpec; table: DataTable; ds: number; part?: DatasetPart; onDsChange?: (ds: number) => void }) {
  const ed = useGraphEdit(graph.id);
  const [all, setAll] = React.useState(false);
  const kind = graph.kind;
  const grouped = table.kind === "grouped" || kind === "contingencyBar";
  const s = resolveStyle(graph, ds, grouped);
  const o = graph.datasetStyles?.[ds] ?? {};
  const targets = all ? table.datasets.map((_, i) => i) : [ds];
  const set = (p: Partial<DatasetStyle>) => ed.setDs(targets, p);
  const focus = part ? PART_SECTIONS[part] : null;
  const f = graph.format;
  const barLike = kind === "bar" || kind === "contingencyBar" || kind === "box" || kind === "violin" || kind === "stacked" || kind === "stacked100" || kind === "histogram" || kind === "pie" || kind === "donut" || kind === "floatingBar";
  const hasSymbols = kind !== "contingencyBar";
  const hasErrors = kind === "bar" || kind === "scatter" || kind === "forest" || kind === "estimation" || (kind === "xy" && (f.errorBar !== "none" || f.xErrorDs != null));
  const hasLine = kind === "xy" || kind === "km" || kind === "beforeAfter" || kind === "ecdf" || kind === "blandAltman";
  const hasFit = kind === "xy";
  const hasCenter = kind === "scatter" || kind === "box" || kind === "floatingBar" || kind === "estimation";

  return (
    <div>
      <div className="border-b border-[#dde4ec] px-3 py-2">
        <Row label="Data set">
          <Select value={ds} onChange={(v) => onDsChange?.(v)} options={table.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }))} width={150} />
        </Row>
        <Toggle label="Apply changes to all data sets" checked={all} onChange={setAll} />
        <Row label="Color">
          <ColorButton
            value={s.color}
            onChange={(c) =>
              ed.setDs(targets, {
                color: c,
                symbolFill: undefined,
                symbolBorderColor: undefined,
                barFill: undefined,
                barBorderColor: undefined,
                errorColor: undefined,
                lineColor: undefined,
                fitColor: undefined,
                bandColor: undefined,
              })
            }
          />
          <span className="text-[10px] text-[#8a97a6]">sets every part</span>
        </Row>
        <Row label="Legend / label">
          <TextInput value={o.legendLabel ?? ""} onChange={(v) => set({ legendLabel: v || undefined })} width={150} placeholder={table.datasets[ds]?.title} />
        </Row>
        {kind === "xy" && (
          <Row label="Y axis" hint="Plot this data set against the left or the right-hand Y axis (each has its own range and scale)">
            <Select
              value={o.yAxisSide ?? "left"}
              onChange={(v) => set({ yAxisSide: v === "right" ? "right" : undefined })}
              options={[
                { value: "left", label: "Left" },
                { value: "right", label: "Right (second Y axis)" },
              ]}
              width={150}
            />
          </Row>
        )}
      </div>

      {hasSymbols && (
        <Sec title={kind === "km" ? "Censored-subject symbols" : "Symbols (data points)"} highlight={focus === "symbols"} defaultOpen={!focus || focus === "symbols"}>
          <Toggle label="Show symbols" checked={s.showSymbols} onChange={(v) => set({ showSymbols: v })} />
          <Row label="Shape">
            <ShapePicker value={s.symbolShape} onChange={(v) => set({ symbolShape: v })} />
          </Row>
          <Row label="Size (pt)">
            <NumberInput value={s.symbolSize} onChange={(v) => set({ symbolSize: Math.max(0.5, Math.min(40, v)) })} step={0.5} width={60} />
            <input type="range" min={1} max={20} step={0.5} value={s.symbolSize} onChange={(e) => set({ symbolSize: Number(e.target.value) })} className="w-[70px]" />
          </Row>
          <Row label="Fill">
            <Toggle label="Hollow" checked={!!o.symbolHollow} onChange={(v) => set({ symbolHollow: v })} />
            {!o.symbolHollow && <ColorButton value={s.symbolFill} onChange={(c) => set({ symbolFill: c })} />}
          </Row>
          <Row label="Border">
            <ColorButton value={s.symbolBorderColor} onChange={(c) => set({ symbolBorderColor: c })} />
            <NumberInput value={s.symbolBorderWidth} onChange={(v) => set({ symbolBorderWidth: Math.max(0, Math.min(6, v)) })} step={0.1} width={56} />
            <span className="text-[10px] text-[#8a97a6]">pt</span>
          </Row>
        </Sec>
      )}

      {barLike && (
        <Sec title={kind === "box" ? "Box" : kind === "violin" ? "Violin" : "Bars"} highlight={focus === "bar"} defaultOpen={!focus || focus === "bar"}>
          <Row label="Fill color">
            <ColorButton value={s.barFill} onChange={(c) => set({ barFill: c })} allowNone />
          </Row>
          <Row label="Pattern">
            <Select value={s.barPattern} onChange={(v) => set({ barPattern: v })} options={PATTERNS} width={130} />
          </Row>
          <Row label="Opacity">
            <input type="range" min={0} max={1} step={0.05} value={s.barOpacity} onChange={(e) => set({ barOpacity: Number(e.target.value) })} className="w-[100px]" />
            <span className="w-8 text-right tabular-nums">{Math.round(s.barOpacity * 100)}%</span>
          </Row>
          {kind === "stacked" || kind === "stacked100" ? (
            <Sec title="Bar outlines (all bars)" defaultOpen>
              <PartPanel graph={graph} id="stackOutline" compact />
            </Sec>
          ) : (
            <Row label="Border">
              <ColorButton value={s.barBorderColor} onChange={(c) => set({ barBorderColor: c })} />
              <NumberInput value={s.barBorderWidth} onChange={(v) => set({ barBorderWidth: Math.max(0, Math.min(8, v)) })} step={0.25} width={56} />
              <span className="text-[10px] text-[#8a97a6]">pt</span>
            </Row>
          )}
          <Row label="Width (all bars)">
            <input type="range" min={0.2} max={1} step={0.05} value={f.barWidth} onChange={(e) => ed.setF({ barWidth: Number(e.target.value) })} className="w-[100px]" />
          </Row>
        </Sec>
      )}

      {hasErrors && (
        <Sec title="Error bars" highlight={focus === "error"} defaultOpen={!focus || focus === "error"}>
          <Row label="Plot (all data sets)">
            <Select
              value={f.errorBar}
              onChange={(v) => ed.setF({ errorBar: v })}
              options={[
                { value: "sd", label: "Mean ± SD" },
                { value: "sem", label: "Mean ± SEM" },
                { value: "ci", label: "Mean ± 95% CI" },
                { value: "iqr", label: "Median ± IQR" },
                { value: "range", label: "Range" },
                { value: "none", label: "None" },
              ]}
              width={130}
            />
          </Row>
          <Row label="Direction">
            <Select
              value={s.errorDirection}
              onChange={(v) => set({ errorDirection: v })}
              options={[
                { value: "both", label: "Both (↕)" },
                { value: "above", label: "Above (↑)" },
                { value: "below", label: "Below (↓)" },
              ]}
              width={130}
            />
          </Row>
          <Row label="Color">
            <ColorButton value={s.errorColor} onChange={(c) => set({ errorColor: c })} />
          </Row>
          <Row label="Thickness (pt)">
            <NumberInput value={s.errorWidth} onChange={(v) => set({ errorWidth: Math.max(0.1, Math.min(8, v)) })} step={0.25} width={60} />
          </Row>
          <Row label="Cap width (pt)">
            <NumberInput value={s.errorCapWidth} onChange={(v) => set({ errorCapWidth: Math.max(0, Math.min(40, v)) })} step={1} width={60} />
          </Row>
        </Sec>
      )}

      {hasLine && (
        <Sec title={kind === "km" ? "Survival curve line" : kind === "beforeAfter" ? "Connecting lines" : "Connecting line"} highlight={focus === "line"} defaultOpen={!focus || focus === "line"}>
          {kind !== "km" && <Toggle label="Show line" checked={s.lineShow} onChange={(v) => set({ lineShow: v })} />}
          <Row label="Color">
            <ColorButton value={s.lineColor} onChange={(c) => set({ lineColor: c })} />
          </Row>
          <Row label="Thickness (pt)">
            <NumberInput value={s.lineWidth} onChange={(v) => set({ lineWidth: Math.max(0.1, Math.min(10, v)) })} step={0.25} width={60} />
          </Row>
          <Row label="Style">
            <DashSelect value={s.lineDash} onChange={(v) => set({ lineDash: v })} />
          </Row>
          {kind === "km" && (
            <>
              <Toggle label="Show censored ticks" checked={f.showCensorTicks} onChange={(v) => ed.setF({ showCensorTicks: v })} />
              {f.showCensorTicks && (
                <Row label="Censored marks">
                  <Select
                    value={f.kmCensorStyle ?? "auto"}
                    onChange={(v) => ed.setF({ kmCensorStyle: v })}
                    options={[
                      { value: "auto", label: "Automatic" },
                      { value: "tick", label: "Vertical ticks" },
                      { value: "symbol", label: "Symbols" },
                    ]}
                    width={130}
                  />
                </Row>
              )}
              <Toggle label="Shade 95% confidence band" checked={s.bandShow} onChange={(v) => set({ bandShow: v })} />
              {s.bandShow && (
                <Row label="Band">
                  <ColorButton value={s.bandColor} onChange={(c) => set({ bandColor: c })} />
                  <input type="range" min={0.05} max={0.8} step={0.05} value={s.bandOpacity} onChange={(e) => set({ bandOpacity: Number(e.target.value) })} className="w-[80px]" />
                </Row>
              )}
            </>
          )}
        </Sec>
      )}

      {hasFit && (
        <Sec title="Fitted curve / regression line" highlight={focus === "fit"} defaultOpen={!focus || focus === "fit"}>
          <Toggle label="Show curve" checked={s.fitShow} onChange={(v) => set({ fitShow: v })} />
          <Row label="Color">
            <ColorButton value={s.fitColor} onChange={(c) => set({ fitColor: c })} />
          </Row>
          <Row label="Thickness (pt)">
            <NumberInput value={s.fitWidth} onChange={(v) => set({ fitWidth: Math.max(0.1, Math.min(10, v)) })} step={0.25} width={60} />
          </Row>
          <Row label="Style">
            <DashSelect value={s.fitDash} onChange={(v) => set({ fitDash: v })} />
          </Row>
          <Toggle label="Shade 95% confidence band" checked={s.bandShow} onChange={(v) => set({ bandShow: v })} />
          {s.bandShow && (
            <>
              <Row label="Band color">
                <ColorButton value={s.bandColor} onChange={(c) => set({ bandColor: c })} />
              </Row>
              <Row label="Band opacity">
                <input type="range" min={0.05} max={0.8} step={0.05} value={s.bandOpacity} onChange={(e) => set({ bandOpacity: Number(e.target.value) })} className="w-[100px]" />
              </Row>
            </>
          )}
          <Toggle label="Shade 95% prediction band" checked={s.predShow} onChange={(v) => set({ predShow: v })} />
          {s.predShow && (
            <>
              <Row label="Prediction band">
                <ColorButton value={s.predColor} onChange={(c) => set({ predColor: c })} />
                <input type="range" min={0.03} max={0.6} step={0.01} value={s.predOpacity} onChange={(e) => set({ predOpacity: Number(e.target.value) })} className="w-[80px]" />
              </Row>
              <div className="text-[10px] text-[#8a97a6]">Where new single values are expected to fall (wider than the confidence band). Shown when the fit provides it.</div>
            </>
          )}
        </Sec>
      )}

      {hasCenter && (
        <Sec title={kind === "box" ? "Median line" : kind === "floatingBar" || kind === "estimation" ? "Mean line" : "Mean / median line"} highlight={focus === "center"} defaultOpen={!focus || focus === "center"}>
          {kind === "scatter" && (
            <Row label="Line at">
              <Select
                value={f.centerLine}
                onChange={(v) => ed.setF({ centerLine: v })}
                options={[
                  { value: "mean", label: "Mean" },
                  { value: "median", label: "Median" },
                ]}
                width={100}
              />
            </Row>
          )}
          <Row label="Color">
            <ColorButton value={s.centerColor} onChange={(c) => set({ centerColor: c })} />
          </Row>
          <Row label="Thickness (pt)">
            <NumberInput value={s.centerWidth} onChange={(v) => set({ centerWidth: Math.max(0.1, Math.min(10, v)) })} step={0.25} width={60} />
          </Row>
        </Sec>
      )}

      <div className="px-3 py-2">
        <button className="btn w-full" onClick={() => ed.resetDs(targets)}>
          Revert {all ? "all data sets" : "this data set"} to graph defaults
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ axis panel

export function AxisPanel({ graph, which, focusTitle = false }: { graph: GraphSpec; which: "x" | "y" | "y2"; focusTitle?: boolean }) {
  const ed = useGraphEdit(graph.id);
  const key = which === "x" ? "xAxis" : which === "y" ? "yAxis" : "y2Axis";
  const a: AxisFormat = { ...axisDefaults(""), ...AXIS_EXTRA_DEFAULTS, ...(graph.format[key] ?? {}) };
  const isLog = a.scale === "log10" || a.scale === "log2";
  const set = (p: Partial<AxisFormat>) => ed.setAxis(key, p);
  const isCategory = which === "x" && hasCategoryAxis(graph.kind);
  const titleRef = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    if (focusTitle && titleRef.current) {
      titleRef.current.focus();
      titleRef.current.select();
    }
  }, [focusTitle]);
  const fs = graph.format.fontSize;

  return (
    <div>
      <Sec title="Title" highlight={focusTitle}>
        <input ref={titleRef} className="insp-input w-full" value={a.title} onFocus={(e) => e.target.select()} onChange={(e) => set({ title: e.target.value })} />
        <div className="mt-0.5 text-[10px] text-[#8a97a6]" title={RICH_TEXT_HELP}>
          ^{"{"}…{"}"} superscript · _{"{"}…{"}"} subscript · \mu → μ (hover for more)
        </div>
        {which === "y2" && <div className="mt-1 text-[10px] text-[#8a97a6]">Data sets use this axis when “Plot against the right Y axis” is chosen in their format panel.</div>}
        <Row label="Font size (pt)">
          <NumberInput value={a.titleFontSize ?? autoAxisTitleSize(fs)} onChange={(v) => set({ titleFontSize: Math.max(4, Math.min(72, v)) })} width={56} step={0.5} />
        </Row>
        <Row label="Style">
          <Toggle label="Bold" checked={a.titleBold} onChange={(v) => set({ titleBold: v })} />
          <Toggle label="Italic" checked={a.titleItalic} onChange={(v) => set({ titleItalic: v })} />
          <ColorButton value={a.titleColor} onChange={(c) => set({ titleColor: c })} />
        </Row>
      </Sec>

      {!isCategory && (
        <Sec title="Range & scale">
          <Row label="Scale">
            <Select
              value={a.scale}
              onChange={(v) => set({ scale: v, auto: true, major: null, breakEnabled: v === "linear" ? a.breakEnabled : false })}
              options={[
                { value: "linear", label: "Linear" },
                { value: "log10", label: "Log 10" },
                { value: "log2", label: "Log 2" },
                { value: "symlog", label: "Symmetric log (allows 0 and negatives)" },
              ]}
              width={110}
            />
          </Row>
          {a.scale === "symlog" && (
            <Row label="Linear within ±" hint="Between minus and plus this value the axis is linear; beyond it, logarithmic">
              <NumberInput value={a.symlogConstant ?? 1} onChange={(v) => v > 0 && Number.isFinite(v) && set({ symlogConstant: v })} width={64} step={0.1} />
            </Row>
          )}
          {isLog && (
            <Row label="Values ≤ 0" hint="A log axis cannot show zero or negative values">
              <Select
                value={a.logNonPositive ?? "omit"}
                onChange={(v) => set({ logNonPositive: v })}
                options={[
                  { value: "omit", label: "Leave out" },
                  { value: "clip", label: "Draw at the axis bottom" },
                ]}
                width={150}
              />
            </Row>
          )}
          <Toggle label="Automatically determine range" checked={a.auto} onChange={(v) => set({ auto: v })} />
          {!a.auto && (
            <div className="flex gap-2">
              <Row label="Min">
                <NumberInput value={a.min} onChange={(v) => set({ min: v })} width={64} step={0.1} />
              </Row>
              <Row label="Max">
                <NumberInput value={a.max} onChange={(v) => set({ max: v })} width={64} step={0.1} />
              </Row>
            </div>
          )}
          <Toggle label="Reverse direction" checked={a.reverse} onChange={(v) => set({ reverse: v })} />
        </Sec>
      )}

      <Sec title="Axis line & ticks">
        <Toggle label="Show this axis" checked={a.show} onChange={(v) => set({ show: v })} />
        <Row label="Color">
          <ColorButton value={a.color} onChange={(c) => set({ color: c })} />
        </Row>
        <Row label="Thickness (pt)">
          <NumberInput value={a.thickness ?? graph.format.axisThickness} onChange={(v) => set({ thickness: Math.max(0.1, Math.min(8, v)) })} width={60} step={0.25} />
        </Row>
        <Row label="Tick direction">
          <Select
            value={a.tickDir}
            onChange={(v) => set({ tickDir: v })}
            options={[
              { value: "out", label: "Outward" },
              { value: "in", label: "Inward" },
              { value: "cross", label: "Crossing" },
              { value: "none", label: "No ticks" },
            ]}
            width={110}
          />
        </Row>
        <Row label="Major tick length">
          <NumberInput value={a.tickLength} onChange={(v) => set({ tickLength: Math.max(0, Math.min(30, v)) })} width={60} step={0.5} />
        </Row>
        {!isCategory && (
          <>
            {a.scale !== "symlog" && (
            <Row label={a.scale === "linear" ? (a.numberFormat === "date" ? "Major tick interval (days)" : "Major tick interval") : "Decades per major tick"}>
              <input type="checkbox" checked={a.major !== null} onChange={(e) => set({ major: e.target.checked ? (a.scale === "linear" ? 10 : 1) : null })} title="Set a fixed interval" />
              {a.major !== null ? <NumberInput value={a.major} onChange={(v) => v > 0 && set({ major: v })} width={64} step={0.5} /> : <span className="w-16 text-[11px] text-[#8a97a6]">automatic</span>}
            </Row>
            )}
            <Row label="Minor ticks">
              <Select
                value={a.minorCount}
                onChange={(v) => set({ minorCount: v })}
                options={[0, 1, 2, 3, 4, 9].map((n) => ({ value: n, label: n === 0 ? "None" : a.scale === "log10" ? "Log (2–9)" : `${n} per interval` }))}
                width={110}
              />
            </Row>
            <Row label="Minor tick length">
              <NumberInput value={a.minorTickLength} onChange={(v) => set({ minorTickLength: Math.max(0, Math.min(30, v)) })} width={60} step={0.5} />
            </Row>
          </>
        )}
      </Sec>

      <Sec title={isCategory ? "Group labels" : "Numbering / labels"}>
        <Toggle label="Show labels" checked={a.showLabels} onChange={(v) => set({ showLabels: v })} />
        {!isCategory && (
          <>
            <Row label="Format">
              <Select<NumberFormat>
                value={a.numberFormat}
                onChange={(v) => set({ numberFormat: v })}
                options={[
                  ...NUMBER_FORMATS,
                  ...(which === "x" ? [{ value: "date" as NumberFormat, label: "Date / time" }] : []),
                ]}
                width={150}
              />
            </Row>
            {a.numberFormat === "date" && (
              <>
                <Row label="Date style">
                  <Select value={a.dateFormat ?? "auto"} onChange={(v) => set({ dateFormat: v })} options={DATE_FORMATS} width={150} />
                </Row>
                <Row label="Numbers are" hint="How dates are stored as numbers in the data table">
                  <Select
                    value={a.dateBase ?? "spreadsheet"}
                    onChange={(v) => set({ dateBase: v })}
                    options={[
                      { value: "spreadsheet", label: "Spreadsheet day numbers" },
                      { value: "unix", label: "Seconds since 1970" },
                    ]}
                    width={150}
                  />
                </Row>
              </>
            )}
            {a.numberFormat !== "auto" && a.numberFormat !== "date" && (
              <Row label="Decimal places">
                <input type="checkbox" checked={a.decimals !== null} onChange={(e) => set({ decimals: e.target.checked ? 1 : null })} />
                {a.decimals !== null ? <NumberInput value={a.decimals} onChange={(v) => set({ decimals: Math.max(0, Math.min(10, Math.round(v))) })} width={50} /> : <span className="text-[11px] text-[#8a97a6]">auto</span>}
              </Row>
            )}
            <Toggle label="Thousands separator (1,000)" checked={a.thousands} onChange={(v) => set({ thousands: v })} />
            <Row label="Prefix / suffix">
              <TextInput value={a.prefix} onChange={(v) => set({ prefix: v })} width={50} placeholder="$" />
              <TextInput value={a.suffix} onChange={(v) => set({ suffix: v })} width={50} placeholder="%" />
            </Row>
          </>
        )}
        <Row label="Font size (pt)">
          <NumberInput value={a.labelFontSize ?? fs} onChange={(v) => set({ labelFontSize: Math.max(4, Math.min(72, v)) })} width={56} step={0.5} />
        </Row>
        <Row label="Style">
          <Toggle label="Bold" checked={a.labelBold} onChange={(v) => set({ labelBold: v })} />
          <ColorButton value={a.labelColor} onChange={(c) => set({ labelColor: c })} />
        </Row>
        {which === "x" && (
          <Row label="Angle">
            <Select
              value={[-90, -60, -45, -30, 0, 30, 45, 60, 90].includes(a.labelAngle) ? a.labelAngle : 999}
              onChange={(v) => v !== 999 && set({ labelAngle: v })}
              options={[
                { value: 0, label: "Level" },
                ...[30, 45, 60].map((v) => ({ value: v, label: `${v}° up` })),
                { value: 90, label: "Vertical (up)" },
                ...[-30, -45, -60].map((v) => ({ value: v, label: `${-v}° down` })),
                { value: -90, label: "Vertical (down)" },
                ...(![-90, -60, -45, -30, 0, 30, 45, 60, 90].includes(a.labelAngle) ? [{ value: 999, label: `${a.labelAngle}°` }] : []),
              ]}
              width={110}
            />
            <NumberInput value={a.labelAngle} onChange={(v) => set({ labelAngle: Math.max(-90, Math.min(90, Math.round(v))) })} width={52} step={5} />
          </Row>
        )}
        <Row label="Distance from axis (pt)">
          <NumberInput value={a.labelGap ?? 0} onChange={(v) => set({ labelGap: Math.max(-20, Math.min(200, v)) })} width={56} step={1} />
        </Row>
        <Row label="Space before axis title (pt)">
          <NumberInput value={a.titleGap ?? 0} onChange={(v) => set({ titleGap: Math.max(-20, Math.min(200, v)) })} width={56} step={1} />
        </Row>
      </Sec>

      {!isCategory && (
        <Sec title="Gridlines" defaultOpen={a.grid || a.minorGrid}>
          <Toggle label="Major gridlines" checked={a.grid} onChange={(v) => set({ grid: v })} />
          <Toggle label="Minor gridlines" checked={a.minorGrid} onChange={(v) => set({ minorGrid: v })} />
          <Row label="Color">
            <ColorButton value={a.gridColor} onChange={(c) => set({ gridColor: c })} />
          </Row>
          <Row label="Thickness (pt)">
            <NumberInput value={a.gridWidth} onChange={(v) => set({ gridWidth: Math.max(0.1, Math.min(5, v)) })} width={60} step={0.1} />
          </Row>
          <Row label="Style">
            <DashSelect value={a.gridDash} onChange={(v) => set({ gridDash: v })} />
          </Row>
        </Sec>
      )}

      {!isCategory && (
        <Sec title="Reference lines (additional lines)" defaultOpen={a.refLines.length > 0}>
          {a.refLines.map((r, i) => {
            const upd = (p: Partial<typeof r>) => set({ refLines: a.refLines.map((x, j) => (j === i ? { ...x, ...p } : x)) });
            return (
              <div key={r.id} className="mb-1.5 rounded border border-[#dde4ec] p-1.5">
                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-[#3b4a5c]">At {which.toUpperCase()} =</span>
                  <NumberInput value={r.value} onChange={(v) => upd({ value: v })} width={60} step={0.1} />
                  <ColorButton value={r.color} onChange={(c) => upd({ color: c })} />
                  <NumberInput value={r.width} onChange={(v) => upd({ width: Math.max(0.1, v) })} width={44} step={0.25} />
                  <button className="ml-auto rounded p-0.5 text-[#8a97a6] hover:text-red-600" title="Delete this line" aria-label="Delete this line" onClick={() => set({ refLines: a.refLines.filter((_, j) => j !== i) })}>
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="mt-1 flex items-center gap-1">
                  <DashSelect value={r.dash} onChange={(v) => upd({ dash: v })} />
                  <TextInput value={r.label} onChange={(v) => upd({ label: v })} width={70} placeholder="Label" />
                </div>
              </div>
            );
          })}
          <button
            className="btn flex w-full items-center justify-center gap-1"
            onClick={() => set({ refLines: [...a.refLines, { id: uid("rl"), value: a.scale === "linear" ? 0 : 1, color: "#666666", width: 1, dash: "dash", label: "" }] })}
          >
            <Plus size={12} /> Add reference line
          </button>
        </Sec>
      )}

      {!isCategory && a.scale === "linear" && (
        <Sec title="Discontinuous axis (break)" defaultOpen={a.breakEnabled}>
          <Toggle label="Break this axis into two segments" checked={a.breakEnabled} onChange={(v) => set({ breakEnabled: v })} />
          {a.breakEnabled && (
            <>
              <Row label="Gap from">
                <NumberInput value={a.breakFrom} onChange={(v) => set({ breakFrom: v })} width={64} step={0.5} />
                <span>to</span>
                <NumberInput value={a.breakTo} onChange={(v) => set({ breakTo: v })} width={64} step={0.5} />
              </Row>
              <Row label="Lower segment length">
                <input type="range" min={0.15} max={0.85} step={0.05} value={a.breakPosition} onChange={(e) => set({ breakPosition: Number(e.target.value) })} className="w-[90px]" />
                <span className="w-8 text-right tabular-nums">{Math.round(a.breakPosition * 100)}%</span>
              </Row>
              <div className="text-[10px] text-[#8a97a6]">Values between the two limits are hidden; the gap is marked with // on the axis.</div>
            </>
          )}
        </Sec>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ frame / graph panel

export function FramePanel({ graph }: { graph: GraphSpec }) {
  const ed = useGraphEdit(graph.id);
  const f = graph.format;
  return (
    <div>
      <Sec title="Size (72 pt = 1 inch)">
        <div className="flex gap-2">
          <Row label="Width">
            <NumberInput value={f.width} onChange={(v) => ed.setF({ width: Math.max(60, v) })} width={58} step={10} />
          </Row>
          <Row label="Height">
            <NumberInput value={f.height} onChange={(v) => ed.setF({ height: Math.max(50, v) })} width={58} step={10} />
          </Row>
        </div>
        <div className="text-[10px] text-[#8a97a6]">Or click an axis, then drag the blue handles that appear at its ends.</div>
      </Sec>
      <Sec title="Frame & origin">
        <Row label="Frame style">
          <Select
            value={f.frame}
            onChange={(v) => ed.setF({ frame: v })}
            options={[
              { value: "axes", label: "Plain axes" },
              { value: "offset", label: "Offset axes" },
              { value: "box", label: "Full frame (box)" },
              { value: "none", label: "No axis lines" },
            ]}
            width={130}
          />
        </Row>
        {f.frame === "offset" && (
          <Row label="Offset (pt)">
            <NumberInput value={f.axisOffset} onChange={(v) => ed.setF({ axisOffset: Math.max(0, Math.min(40, v)) })} width={56} />
          </Row>
        )}
        <Row label="X axis crosses Y at">
          <Select
            value={f.xAxisAt}
            onChange={(v) => ed.setF({ xAxisAt: v })}
            options={[
              { value: "bottom", label: "Bottom" },
              { value: "zero", label: "Y = 0" },
            ]}
            width={100}
          />
        </Row>
        <Row label="Default axis thickness">
          <NumberInput value={f.axisThickness} onChange={(v) => ed.setF({ axisThickness: Math.max(0.1, Math.min(8, v)) })} width={56} step={0.25} />
        </Row>
        <Row label="Plot area color">
          <ColorButton value={f.plotBackground} onChange={(c) => ed.setF({ plotBackground: c })} allowNone />
        </Row>
        <Row label="Page background">
          <ColorButton value={f.pageBackground} onChange={(c) => ed.setF({ pageBackground: c })} />
        </Row>
      </Sec>
      <Sec title="Text">
        <Row label="Font">
          <Select value={f.fontFamily} onChange={(v) => ed.setF({ fontFamily: v })} options={FONTS.map((x) => ({ value: x, label: x }))} width={130} />
        </Row>
        <Row label="Base font size (pt)">
          <NumberInput value={f.fontSize} onChange={(v) => ed.setF({ fontSize: Math.max(4, Math.min(48, v)) })} width={56} step={0.5} />
        </Row>
      </Sec>
      <Sec title="Color scheme">
        <Select label="Color scheme" value={f.palette} onChange={(v) => ed.setF({ palette: v })} options={Object.entries(PALETTES).map(([id, p]) => ({ value: id as GraphFormat["palette"], label: p.name }))} width="100%" />
        <div className="mt-1 flex gap-0.5">
          {PALETTES[f.palette].colors.map((c) => (
            <div key={c} className="h-3 flex-1 rounded-sm" style={{ background: c }} />
          ))}
        </div>
        <div className="mt-1 text-[10px] text-[#8a97a6]">Click any bar, point or line on the graph to give it a custom color.</div>
      </Sec>
    </div>
  );
}

export function TitlePanel({ graph, autoFocus }: { graph: GraphSpec; autoFocus?: boolean }) {
  const ed = useGraphEdit(graph.id);
  const f = graph.format;
  const ref = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    if (autoFocus && ref.current) {
      ref.current.focus();
      ref.current.select();
    }
  }, [autoFocus]);
  return (
    <div className="px-3 py-2">
      <Row label="Graph title">
        <input ref={ref} className="insp-input w-[160px]" title={RICH_TEXT_HELP} value={f.title} onFocus={(e) => e.target.select()} onChange={(e) => ed.setF({ title: e.target.value })} placeholder="(none)" />
      </Row>
      <Row label="Font size (pt)">
        <NumberInput value={f.titleFontSize ?? autoGraphTitleSize(f.fontSize)} onChange={(v) => ed.setF({ titleFontSize: Math.max(4, Math.min(72, v)) })} width={56} step={0.5} />
      </Row>
      <Toggle label="Bold" checked={f.titleBold} onChange={(v) => ed.setF({ titleBold: v })} />
    </div>
  );
}

export function LegendPanel({ graph }: { graph: GraphSpec }) {
  const ed = useGraphEdit(graph.id);
  const f = graph.format;
  return (
    <div className="px-3 py-2">
      <Toggle label="Show legend" checked={f.showLegend} onChange={(v) => ed.setF({ showLegend: v })} />
      <Row label="Position">
        <Select<LegendPosition>
          value={f.legendPosition}
          onChange={(v) => ed.setF({ legendPosition: v, legendDx: 0, legendDy: 0 })}
          options={[
            { value: "right", label: "Right of graph" },
            { value: "top", label: "Above graph" },
            { value: "bottom", label: "Below graph" },
            { value: "insideTopRight", label: "Inside, top right" },
            { value: "insideTopLeft", label: "Inside, top left" },
            { value: "insideBottomRight", label: "Inside, bottom right" },
            { value: "insideBottomLeft", label: "Inside, bottom left" },
          ]}
          width={140}
        />
      </Row>
      <Row label="Font size (pt)">
        <NumberInput value={f.legendFontSize ?? f.fontSize} onChange={(v) => ed.setF({ legendFontSize: Math.max(4, Math.min(48, v)) })} width={56} step={0.5} />
      </Row>
      <Toggle label="Frame around legend" checked={f.legendFrame} onChange={(v) => ed.setF({ legendFrame: v })} />
      {(f.legendDx !== 0 || f.legendDy !== 0) && (
        <button className="btn mt-1 w-full" onClick={() => ed.setF({ legendDx: 0, legendDy: 0 })}>
          Reset dragged position
        </button>
      )}
      <div className="mt-1 text-[10px] text-[#8a97a6]">Drag the legend on the graph to move it. Click a legend entry to format that data set.</div>
    </div>
  );
}

/** Small two-or-more-way toggle (like a segmented control). */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string; title?: string }>; onChange: (v: T) => void }) {
  return (
    <div className="flex overflow-hidden rounded border border-sp-border text-[11px]">
      {options.map((o) => (
        <button key={o.value} title={o.title} className={`px-2 py-0.5 ${value === o.value ? "bg-[#2f6fbd] text-white" : "bg-white hover:bg-[#e3eaf3]"}`} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** End-tick length: a "None" choice (straight line) next to a custom length. */
export function TickLength({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const last = React.useRef(value > 0 ? value : 5);
  if (value > 0) last.current = value;
  return (
    <span className="flex items-center gap-1">
      <button className={`btn h-[22px] px-1.5 text-[11px] ${value === 0 ? "!border-[#2f6fbd] !bg-[#e3eefb]" : ""}`} onClick={() => onChange(value === 0 ? last.current : 0)} title="No end ticks: a straight line">
        None
      </button>
      <span className={value === 0 ? "opacity-50" : ""}>
        <NumberInput value={value} onChange={(v) => onChange(Math.max(0, Math.min(30, v)))} width={56} step={0.5} />
      </span>
    </span>
  );
}

export function BracketStylePanel({ graph, bracketId }: { graph: GraphSpec; bracketId?: string }) {
  const ed = useGraphEdit(graph.id);
  const b = bracketId ? graph.brackets.find((x) => x.id === bracketId) : undefined;
  const [onlyThis, setOnlyThis] = React.useState(false);
  const base = { ...DEFAULT_BRACKET_STYLE, ...graph.format.bracketStyle };
  const s: BracketStyle = { ...base, ...(b?.style ?? {}) };
  const set = (p: Partial<BracketStyle>) => (b && onlyThis ? ed.setBracket(b.id, { style: p }) : (ed.setBracketStyle(p), b?.style && ed.setBracket(b.id, { style: undefined })));
  const pVal = b ? bracketP(graph.id, b.keyA, b.keyB, b.sourceId) : undefined;
  const project = useStore((st) => st.project);
  return (
    <div className="px-3 py-2">
      {b && (
        <>
          <Row label="Show P values as">
            <Segmented
              value={graph.format.pLabelStyle}
              options={[
                { value: "stars", label: "* asterisks", title: "Applies to all brackets on this graph" },
                { value: "exact", label: "P = 0.89", title: "P value rounded to 2 significant digits (0.8896 → 0.89, 0.0032 → 0.0032); applies to all brackets on this graph" },
                { value: "exact4", label: "P = 0.8896", title: "P value to 4 decimal places; applies to all brackets on this graph" },
              ]}
              onChange={(v) => {
                ed.setF({ pLabelStyle: v });
                setTimeout(() => relabelBrackets(graph.id), 0);
              }}
            />
          </Row>
          <Row label="This bracket's label">
            <TextInput value={shownBracketLabel(project, graph, b)} onChange={(v) => ed.setBracket(b.id, { label: v })} width={110} />
          </Row>
          {b.custom && b.sourceId && (
            <button className="btn mb-1 w-full" onClick={() => ed.setBracket(b.id, { custom: false })} title="Show the P value from the results again; it updates when the data change">
              Use the P value from the results
            </button>
          )}
          <div className="mb-1 flex flex-wrap gap-1">
            {["ns", "*", "**", "***", "****", ...(pVal !== undefined ? [bracketLabel(pVal, "exact")] : [])].map((l) => (
              <button key={l} className={`btn h-5 px-1.5 text-[10.5px] ${b.label === l ? "!border-[#2f6fbd] !bg-[#e3eefb]" : ""}`} onClick={() => ed.setBracket(b.id, { label: l })}>
                {l}
              </button>
            ))}
          </div>
          {pVal === undefined && <div className="mb-1 text-[10.5px] text-[#7a8796]">This bracket was added by hand, so it has no P value from the results.</div>}
          <Toggle label="Style changes apply to this bracket only" checked={onlyThis} onChange={setOnlyThis} />
        </>
      )}
      <Row label="Line color">
        <ColorButton value={s.color} onChange={(c) => set({ color: c })} />
      </Row>
      <Row label="Line thickness (pt)">
        <NumberInput value={s.lineWidth} onChange={(v) => set({ lineWidth: Math.max(0.1, Math.min(8, v)) })} width={56} step={0.25} />
      </Row>
      <Row label="Line style">
        <DashSelect value={s.dash} onChange={(v) => set({ dash: v })} />
      </Row>
      <Row label="Shape">
        <Segmented
          value={s.tipLength > 0 ? "bracket" : "line"}
          options={[
            { value: "bracket", label: "⊓ Bracket" },
            { value: "line", label: "— Line" },
          ]}
          onChange={(v) => set({ tipLength: v === "line" ? 0 : 5 })}
        />
      </Row>
      <Row label="End tick length (pt)">
        <TickLength value={s.tipLength} onChange={(v) => set({ tipLength: v })} />
      </Row>
      <Row label="Label size (pt)">
        <input type="checkbox" checked={s.fontSize !== null} onChange={(e) => set({ fontSize: e.target.checked ? graph.format.fontSize : null })} title="Set a fixed size" />
        {s.fontSize !== null ? <NumberInput value={s.fontSize} onChange={(v) => set({ fontSize: Math.max(4, Math.min(48, v)) })} width={56} step={0.5} /> : <span className="text-[11px] text-[#8a97a6]">auto</span>}
      </Row>
      <Row label="Label">
        <Toggle label="Bold" checked={s.bold} onChange={(v) => set({ bold: v })} />
        <ColorButton value={s.labelColor} onChange={(c) => set({ labelColor: c })} />
      </Row>
      {!(b && onlyThis) && (
        <>
          <Row label="Gap above data (pt)">
            <NumberInput value={s.gap} onChange={(v) => set({ gap: Math.max(0, Math.min(60, v)) })} width={56} />
          </Row>
          <Row label="Spacing between (pt)">
            <NumberInput value={s.spacing} onChange={(v) => set({ spacing: Math.max(4, Math.min(80, v)) })} width={56} />
          </Row>
        </>
      )}
      {b && (
        <div className="mt-2 flex gap-1">
          <button className="btn flex-1" onClick={() => ed.setBracket(b.id, { dy: 0 })}>
            Reset position
          </button>
          <button className="btn flex-1 text-red-700" onClick={() => ed.removeBracket(b.id)}>
            Delete bracket
          </button>
        </div>
      )}
      {b && (
        <div className="mt-1.5 flex gap-1">
          <button className="btn flex-1" onClick={() => addPValueBrackets(graph.id)} title="Replace the brackets with every comparison from the linked results">
            Re-add all from results
          </button>
          <button className="btn flex-1" onClick={() => addPValueBrackets(graph.id, true)} title="Replace the brackets with only the comparisons where P < 0.05">
            Significant only
          </button>
        </div>
      )}
    </div>
  );
}

export function AnnotationPanel({ graph, id, autoFocus }: { graph: GraphSpec; id: string; autoFocus?: boolean }) {
  const ed = useGraphEdit(graph.id);
  const a = graph.annotations?.find((x) => x.id === id);
  const ref = React.useRef<HTMLTextAreaElement | null>(null);
  React.useEffect(() => {
    if (autoFocus && ref.current) {
      ref.current.focus();
      ref.current.select();
    }
  }, [autoFocus, id]);
  if (!a) return <div className="p-3 text-[11.5px] text-[#7a8796]">This text was deleted.</div>;
  const set = (p: Partial<Annotation>) => ed.setAnnotation(id, p);
  return (
    <div className="px-3 py-2">
      <textarea ref={ref} className="insp-input h-14 w-full resize-none py-1" value={a.text} onFocus={(e) => e.target.select()} onChange={(e) => set({ text: e.target.value })} />
      <div className="mb-1 text-[10px] text-[#8a97a6]">^{"{"}…{"}"} superscript · _{"{"}…{"}"} subscript</div>
      <Row label="Font">
        <Select value={a.fontFamily ?? ""} onChange={(v) => set({ fontFamily: v || null })} options={[{ value: "", label: "Graph font" }, ...FONTS.map((x) => ({ value: x, label: x }))]} width={130} />
      </Row>
      <Row label="Size (pt)">
        <NumberInput value={a.fontSize} onChange={(v) => set({ fontSize: Math.max(4, Math.min(96, v)) })} width={56} step={0.5} />
      </Row>
      <Row label="Style">
        <Toggle label="Bold" checked={a.bold} onChange={(v) => set({ bold: v })} />
        <Toggle label="Italic" checked={a.italic} onChange={(v) => set({ italic: v })} />
        <Toggle label="Underline" checked={!!a.underline} onChange={(v) => set({ underline: v })} />
        <ColorButton value={a.color} onChange={(c) => set({ color: c })} />
      </Row>
      <Row label="Alignment">
        <Select
          value={a.anchor}
          onChange={(v) => set({ anchor: v })}
          options={[
            { value: "start", label: "Left" },
            { value: "middle", label: "Center" },
            { value: "end", label: "Right" },
          ]}
          width={90}
        />
      </Row>
      <Row label="Rotation">
        <Select value={a.rotate} onChange={(v) => set({ rotate: v })} options={[0, -90, 90, -45, 45].map((v) => ({ value: v, label: `${v}°` }))} width={70} />
      </Row>
      <Toggle label="Draw a box around the text" checked={a.box} onChange={(v) => set({ box: v })} />
      <button className="btn mt-2 w-full text-red-700" onClick={() => ed.removeAnnotation(id)}>
        Delete text
      </button>
    </div>
  );
}

export function SurvivalPanel({ graph }: { graph: GraphSpec }) {
  const ed = useGraphEdit(graph.id);
  const f = graph.format;
  return (
    <div className="px-3 py-2">
      <Toggle label="Y axis as percent (0–100)" checked={f.kmPercent} onChange={(v) => setKmPercent(graph.id, v)} />
      <Toggle label="Tick marks for censored subjects" checked={f.showCensorTicks} onChange={(v) => ed.setF({ showCensorTicks: v })} />
      {f.showCensorTicks && (
        <Row label="Censored marks">
          <Select
            value={f.kmCensorStyle ?? "auto"}
            onChange={(v) => ed.setF({ kmCensorStyle: v })}
            options={[
              { value: "auto", label: "Automatic (from the symbol)" },
              { value: "tick", label: "Vertical ticks" },
              { value: "symbol", label: "Data set symbols" },
            ]}
            width={150}
          />
        </Row>
      )}
      <Toggle label="Shade 95% confidence bands" checked={f.kmShowBand} onChange={(v) => ed.setF({ kmShowBand: v })} />
      <Toggle label="Number-at-risk table below graph" checked={f.kmAtRisk} onChange={(v) => ed.setF({ kmAtRisk: v })} />
    </div>
  );
}

const SHAPE_NAMES: Record<ShapeKind, string> = { line: "Line", arrow: "Arrow", doubleArrow: "Double arrow", rect: "Rectangle", ellipse: "Ellipse" };

export function ShapePanel({ graph, id }: { graph: GraphSpec; id: string }) {
  const ed = useGraphEdit(graph.id);
  const sh = graph.shapes?.find((x) => x.id === id);
  if (!sh) return <div className="p-3 text-[11.5px] text-[#7a8796]">This object was deleted.</div>;
  const set = (p: Partial<GraphShape>) => ed.setShape(id, p);
  const closed = sh.kind === "rect" || sh.kind === "ellipse";
  return (
    <div className="px-3 py-2">
      <Row label="Object">
        <Select
          value={sh.kind}
          onChange={(v) => set({ kind: v })}
          options={(Object.keys(SHAPE_NAMES) as ShapeKind[]).filter((k) => (k === "rect" || k === "ellipse") === closed).map((k) => ({ value: k, label: SHAPE_NAMES[k] }))}
          width={130}
        />
      </Row>
      <Row label={closed ? "Border color" : "Color"}>
        <ColorButton value={sh.color} onChange={(c) => set({ color: c })} />
      </Row>
      <Row label="Thickness (pt)">
        <NumberInput value={sh.width} onChange={(v) => set({ width: Math.max(0.1, Math.min(20, v)) })} width={56} step={0.25} />
      </Row>
      <Row label="Style">
        <DashSelect value={sh.dash} onChange={(v) => set({ dash: v })} />
      </Row>
      {closed && (
        <Row label="Fill">
          <ColorButton value={sh.fill} onChange={(c) => set({ fill: c })} allowNone />
        </Row>
      )}
      <div className="mt-1 text-[10px] text-[#8a97a6]">Drag the object to move it; drag the small squares to reshape it. Hold ⇧ while drawing a line for horizontal/vertical.</div>
      <div className="mt-2 flex gap-1">
        <button className="btn flex-1" onClick={() => ed.addShape(sh.kind, sh.x1 + 12, sh.y1 + 12, sh.x2 + 12, sh.y2 + 12, { color: sh.color, width: sh.width, dash: sh.dash, fill: sh.fill })}>
          Duplicate
        </button>
        <button className="btn flex-1 text-red-700" onClick={() => ed.removeShape(id)}>
          Delete
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ graph parts

/** Settings for one graph part (non-significant points, reference line, labels, outlines…). */
export function PartPanel({ graph, id, compact = false }: { graph: GraphSpec; id: GraphPartId; compact?: boolean }) {
  const ed = useGraphEdit(graph.id);
  const info = PART_INFO[id];
  const p = partStyle(graph.format, id);
  const set = (patch: Partial<PartStyle>) => ed.setPart(id, patch);
  const has = (k: keyof PartStyle) => info.fields.includes(k);
  const isText = has("fontSize") && !has("width");
  return (
    <div className={compact ? "" : "px-3 py-2"}>
      {has("show") && <Toggle label="Show" checked={p.show} onChange={(v) => set({ show: v })} />}
      {has("fill") && (
        <Row label={id === "heatCells" ? "Empty cells" : "Fill"}>
          <ColorButton value={p.fill ?? "#cccccc"} onChange={(c) => set({ fill: c })} />
        </Row>
      )}
      {has("color") && (
        <Row label={has("fill") && id !== "heatCells" ? "Border" : isText ? "Text color" : "Color"}>
          <ColorButton value={p.color ?? "#000000"} onChange={(c) => set({ color: c })} />
        </Row>
      )}
      {has("size") && (
        <Row label="Size (pt)">
          <NumberInput value={p.size ?? 0} onChange={(v) => set({ size: Math.max(0.5, Math.min(40, v)) })} step={0.5} width={60} />
        </Row>
      )}
      {has("width") && (
        <Row label="Thickness (pt)">
          <NumberInput value={p.width ?? 0} onChange={(v) => set({ width: Math.max(0, Math.min(10, v)) })} step={0.25} width={60} />
        </Row>
      )}
      {has("dash") && (
        <Row label="Style">
          <DashSelect value={p.dash ?? "solid"} onChange={(v) => set({ dash: v })} />
        </Row>
      )}
      {has("fontSize") && (
        <Row label="Font size (pt)">
          <NumberInput value={p.fontSize ?? 0} onChange={(v) => set({ fontSize: Math.max(4, Math.min(48, v)) })} step={0.5} width={60} />
        </Row>
      )}
      {has("count") && (
        <Row label="How many">
          <NumberInput value={p.count ?? 15} onChange={(v) => set({ count: Math.max(0, Math.min(500, Math.round(v))) })} step={1} width={60} />
        </Row>
      )}
      {info.hint && <div className="mt-1 text-[10px] text-[#8a97a6]">{info.hint}</div>}
      {graph.format.parts?.[id] && (
        <button className="btn mt-2 w-full" onClick={() => ed.setPart(id, null)}>
          Reset to default
        </button>
      )}
    </div>
  );
}

/** Every styleable part of this graph, for the "Format graph" dialog. */
export function PartsSection({ graph }: { graph: GraphSpec }) {
  const ids = partsFor(graph.kind, { atRisk: !!graph.format.kmAtRisk });
  if (!ids.length) return null;
  return (
    <>
      {ids.map((id) => (
        <Sec key={id} title={partLabel(id, graph.kind)} defaultOpen={false}>
          <PartPanel graph={graph} id={id} compact />
        </Sec>
      ))}
    </>
  );
}
