/**
 * Settings ▸ Graph preferences: defaults for everything that can be formatted on a graph.
 * Only options the user changes are stored; the rest keep Finch's automatic choices.
 */
import React from "react";
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { useStore } from "../store/project";
import { NumberInput, Select } from "./common";
import { ColorButton } from "./ColorPicker";
import { DashSelect, NUMBER_FORMATS, TickLength } from "./FormatPanels";
import { PROFILE_NAME_MAX, deleteGraphProfile, getSettings, loadGraphProfile, profileChanged, renameGraphProfile, resetGraphPrefs, saveGraphProfile, setGraphPref, setSettings, type GraphPrefSection, type Settings } from "../lib/settings";
import { axisDefaults, DEFAULT_BRACKET_STYLE } from "../lib/styles";
import { applyGraphPrefsToProject, confirmAsk, graphPrefsFromGraph } from "../lib/actions";
import { PALETTES } from "../lib/palettes";
import type { GraphKind, GraphSpec, LineDash, PaletteId } from "../types";
import { buildSample, type SampleId } from "../lib/samples";
import { defaultFormat } from "../lib/factory";
import { bracketLabel, runAnalysis, type ResultSheet } from "../lib/analyses";
import { GraphView } from "../graph/GraphView";

type Opt = { value: string; label: string };
type Field = {
  sec: GraphPrefSection;
  key: string;
  label: string;
  type: "num" | "bool" | "sel" | "color" | "dash" | "tick";
  /** Built-in default shown when the preference is not set. */
  def: unknown;
  /** The built-in default depends on the graph type (shown as "Automatic"). */
  auto?: boolean;
  opts?: Opt[];
  step?: number;
  min?: number;
  max?: number;
};

const AX = axisDefaults("");
const BR = DEFAULT_BRACKET_STYLE;
const o = (pairs: Array<[string, string]>): Opt[] => pairs.map(([value, label]) => ({ value, label }));

const SECTIONS: Array<{ title: string; hint?: string; fields: Field[] }> = [
  {
    title: "Size & titles",
    fields: [
      { sec: "format", key: "width", label: "Graph width (pt)", type: "num", def: 260, auto: true, step: 10, min: 60, max: 1200 },
      { sec: "format", key: "height", label: "Graph height (pt)", type: "num", def: 220, auto: true, step: 10, min: 60, max: 1200 },
      { sec: "format", key: "titleFontSize", label: "Title size (pt)", type: "num", def: 15, auto: true, step: 0.5, min: 4, max: 72 },
      { sec: "format", key: "titleBold", label: "Bold title", type: "bool", def: false },
      { sec: "axis", key: "titleBold", label: "Bold axis titles", type: "bool", def: AX.titleBold },
      { sec: "axis", key: "titleItalic", label: "Italic axis titles", type: "bool", def: AX.titleItalic },
      { sec: "axis", key: "labelBold", label: "Bold axis numbers / labels", type: "bool", def: AX.labelBold },
    ],
  },
  {
    title: "Data points, bars & lines",
    fields: [
      { sec: "format", key: "showPoints", label: "Show individual points", type: "bool", def: true },
      { sec: "format", key: "pointSize", label: "Point size", type: "num", def: 5, step: 0.5, min: 0.5, max: 30 },
      { sec: "format", key: "pointLayout", label: "Point arrangement", type: "sel", def: "aligned", opts: o([["aligned", "Aligned (swarm)"], ["jitter", "Scattered (jitter)"], ["center", "Single column"]]) },
      { sec: "dataset", key: "symbolHollow", label: "Hollow symbols", type: "bool", def: false },
      { sec: "dataset", key: "symbolBorderWidth", label: "Symbol border thickness (pt)", type: "num", def: 0.6, auto: true, step: 0.1, min: 0, max: 5 },
      { sec: "format", key: "barFill", label: "Bar fill", type: "sel", def: "light", auto: true, opts: o([["light", "Light tint"], ["solid", "Solid"], ["hollow", "Hollow (outline)"]]) },
      { sec: "format", key: "barWidth", label: "Bar / box width (0–1)", type: "num", def: 0.7, step: 0.05, min: 0.1, max: 1 },
      { sec: "dataset", key: "barBorderWidth", label: "Bar border thickness (pt)", type: "num", def: 1, auto: true, step: 0.25, min: 0, max: 8 },
      { sec: "format", key: "centerLine", label: "Center line on dot plots", type: "sel", def: "mean", auto: true, opts: o([["mean", "Mean"], ["median", "Median"]]) },
      { sec: "dataset", key: "centerWidth", label: "Center line thickness (pt)", type: "num", def: 1.4, auto: true, step: 0.25, min: 0.25, max: 8 },
      { sec: "format", key: "boxWhiskers", label: "Box plot whiskers", type: "sel", def: "tukey", opts: o([["tukey", "Tukey (1.5 × IQR)"], ["minmax", "Min to max"], ["p10p90", "10th–90th percentile"], ["p5p95", "5th–95th percentile"]]) },
      { sec: "format", key: "connectLine", label: "Connect points with a line (XY)", type: "bool", def: false },
      { sec: "dataset", key: "lineWidth", label: "Connecting / survival line thickness (pt)", type: "num", def: 1.2, auto: true, step: 0.25, min: 0.25, max: 8 },
    ],
  },
  {
    title: "Error bars",
    fields: [
      { sec: "dataset", key: "errorWidth", label: "Error bar thickness (pt)", type: "num", def: 1, auto: true, step: 0.25, min: 0.25, max: 8 },
      { sec: "dataset", key: "errorCapWidth", label: "Error bar cap width (pt)", type: "num", def: 8, auto: true, step: 1, min: 0, max: 40 },
      { sec: "dataset", key: "errorDirection", label: "Error bar direction", type: "sel", def: "both", opts: o([["both", "Above and below"], ["above", "Above only"], ["below", "Below only"]]) },
    ],
  },
  {
    title: "Curve fits",
    fields: [
      { sec: "format", key: "showFit", label: "Show fitted curve", type: "bool", def: true },
      { sec: "dataset", key: "fitWidth", label: "Fitted curve thickness (pt)", type: "num", def: 1.5, auto: true, step: 0.25, min: 0.25, max: 8 },
      { sec: "format", key: "showBand", label: "Show confidence band", type: "bool", def: true },
      { sec: "dataset", key: "bandOpacity", label: "Confidence band opacity", type: "num", def: 0.15, auto: true, step: 0.05, min: 0, max: 1 },
    ],
  },
  {
    title: "Axes & frame",
    fields: [
      { sec: "format", key: "axisThickness", label: "Axis thickness (pt)", type: "num", def: 1, step: 0.25, min: 0.25, max: 8 },
      { sec: "format", key: "frame", label: "Frame style", type: "sel", def: "axes", opts: o([["axes", "Plain axes"], ["offset", "Offset axes"], ["box", "Full box"], ["none", "No axes"]]) },
      { sec: "format", key: "axisOffset", label: "Axis offset (pt, offset style)", type: "num", def: 6, step: 1, min: 0, max: 40 },
      { sec: "format", key: "xAxisAt", label: "X axis crosses Y at", type: "sel", def: "bottom", opts: o([["bottom", "Bottom"], ["zero", "Y = 0"]]) },
      { sec: "axis", key: "tickDir", label: "Tick direction", type: "sel", def: AX.tickDir, opts: o([["out", "Out"], ["in", "In"], ["cross", "Crossing"], ["none", "None"]]) },
      { sec: "axis", key: "tickLength", label: "Major tick length (pt)", type: "num", def: AX.tickLength, step: 0.5, min: 0, max: 30 },
      { sec: "axis", key: "minorTickLength", label: "Minor tick length (pt)", type: "num", def: AX.minorTickLength, step: 0.5, min: 0, max: 30 },
      { sec: "axis", key: "numberFormat", label: "Number format", type: "sel", def: AX.numberFormat, opts: NUMBER_FORMATS },
      { sec: "axis", key: "thousands", label: "Thousands separator (1,000)", type: "bool", def: AX.thousands },
      { sec: "axis", key: "grid", label: "Gridlines", type: "bool", def: AX.grid },
      { sec: "axis", key: "gridColor", label: "Gridline color", type: "color", def: AX.gridColor },
      { sec: "axis", key: "gridWidth", label: "Gridline thickness (pt)", type: "num", def: AX.gridWidth, step: 0.25, min: 0.25, max: 5 },
      { sec: "axis", key: "gridDash", label: "Gridline style", type: "dash", def: AX.gridDash },
    ],
  },
  {
    title: "Legend & background",
    fields: [
      { sec: "format", key: "showLegend", label: "Show legend", type: "bool", def: true, auto: true },
      { sec: "format", key: "legendPosition", label: "Legend position", type: "sel", def: "right", opts: o([["right", "Right of graph"], ["top", "Above graph"], ["bottom", "Below graph"], ["insideTopRight", "Inside, top right"], ["insideTopLeft", "Inside, top left"], ["insideBottomRight", "Inside, bottom right"], ["insideBottomLeft", "Inside, bottom left"]]) },
      { sec: "format", key: "legendFontSize", label: "Legend text size (pt)", type: "num", def: 12, auto: true, step: 0.5, min: 4, max: 48 },
      { sec: "format", key: "legendFrame", label: "Box around legend", type: "bool", def: false },
      { sec: "format", key: "plotBackground", label: "Plot area color", type: "color", def: "#ffffff" },
      { sec: "format", key: "pageBackground", label: "Page background", type: "color", def: "#ffffff" },
    ],
  },
  {
    title: "Significance brackets",
    fields: [
      { sec: "bracket", key: "tipLength", label: "End ticks (None = straight line)", type: "tick", def: BR.tipLength },
      { sec: "bracket", key: "lineWidth", label: "Line thickness (pt)", type: "num", def: BR.lineWidth, step: 0.25, min: 0.1, max: 8 },
      { sec: "bracket", key: "dash", label: "Line style", type: "dash", def: BR.dash },
      { sec: "bracket", key: "color", label: "Line color", type: "color", def: BR.color },
      { sec: "bracket", key: "fontSize", label: "Label size (pt)", type: "num", def: 12, auto: true, step: 0.5, min: 4, max: 48 },
      { sec: "bracket", key: "bold", label: "Bold labels", type: "bool", def: BR.bold },
      { sec: "bracket", key: "labelColor", label: "Label color", type: "color", def: BR.labelColor },
      { sec: "bracket", key: "gap", label: "Gap above data (pt)", type: "num", def: BR.gap, step: 1, min: 0, max: 60 },
      { sec: "bracket", key: "spacing", label: "Spacing between brackets (pt)", type: "num", def: BR.spacing, step: 1, min: 4, max: 80 },
    ],
  },
  {
    title: "Survival curves",
    fields: [
      { sec: "format", key: "kmPercent", label: "Show survival as percent", type: "bool", def: true },
      { sec: "format", key: "showCensorTicks", label: "Show censored ticks", type: "bool", def: true },
      { sec: "format", key: "kmShowBand", label: "Show 95% confidence band", type: "bool", def: false },
      { sec: "format", key: "kmAtRisk", label: "Number-at-risk table", type: "bool", def: false },
    ],
  },
];

function useSettings(): Settings {
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    window.addEventListener("sp-settings", force);
    return () => window.removeEventListener("sp-settings", force);
  }, []);
  return getSettings();
}

function PrefRow({ label, changed, onReset, children }: { label: string; changed: boolean; onReset?: () => void; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[30px] items-center justify-between gap-4 py-0.5">
      <div className={`text-[12px] ${changed ? "font-medium text-[#0b3d75]" : "text-[#22303f]"}`}>{label}</div>
      <div className="flex shrink-0 items-center gap-1.5">
        {children}
        <button className={`rounded p-0.5 text-[#8a97a6] hover:bg-[#e3eaf3] hover:text-[#22303f] ${changed && onReset ? "" : "invisible"}`} onClick={onReset} title="Back to Finch's default">
          <RotateCcw size={12} />
        </button>
      </div>
    </div>
  );
}

function FieldControl({ f, s }: { f: Field; s: Settings }) {
  const store = s.graph[f.sec] as Record<string, unknown>;
  const set = store[f.key] !== undefined;
  const v = set ? store[f.key] : f.def;
  const put = (x: unknown) => setGraphPref(f.sec, f.key, x);
  let control: React.ReactNode;
  if (f.auto && !set && f.type !== "bool" && f.type !== "sel") {
    control = (
      <button className="btn h-[22px] px-2 text-[11px]" onClick={() => put(f.def)} title="Set a fixed value instead of Finch's automatic choice">
        Automatic
      </button>
    );
  } else if (f.type === "num") {
    control = <NumberInput value={Number(v)} onChange={(x) => put(Math.max(f.min ?? -Infinity, Math.min(f.max ?? Infinity, x)))} step={f.step} width={70} />;
  } else if (f.type === "bool") {
    control = f.auto ? (
      <Select value={set ? String(v) : "auto"} onChange={(x) => put(x === "auto" ? undefined : x === "true")} options={o([["auto", "Automatic"], ["true", "Yes"], ["false", "No"]])} width={110} />
    ) : (
      <input type="checkbox" checked={!!v} onChange={(e) => put(e.target.checked)} />
    );
  } else if (f.type === "sel") {
    const opts = f.auto ? [{ value: "auto", label: "Automatic" }, ...f.opts!] : f.opts!;
    control = <Select value={set ? String(v) : f.auto ? "auto" : String(v)} onChange={(x) => put(x === "auto" ? undefined : x)} options={opts} width={170} />;
  } else if (f.type === "color") {
    control = <ColorButton value={String(v)} onChange={put} />;
  } else if (f.type === "dash") {
    control = <DashSelect value={v as LineDash} onChange={put} />;
  } else {
    control = <TickLength value={Number(v)} onChange={put} />;
  }
  return (
    <PrefRow label={f.label} changed={set} onReset={() => put(undefined)}>
      {control}
    </PrefRow>
  );
}

function Section({ title, children, count }: { title: string; children: React.ReactNode; count: number }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="border-b border-[#e6ebf1]">
      <button className="flex w-full items-center gap-1 py-2 text-left text-[12.5px] font-semibold text-[#23405f]" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {title}
        {count > 0 && <span className="ml-1 rounded-full bg-[#e3eefb] px-1.5 text-[10.5px] font-medium text-[#1f5fa8]">{count} changed</span>}
      </button>
      {open && <div className="pb-2 pl-5">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- live preview

const PREVIEWS: Array<{ id: string; label: string; sample: SampleId; kind: GraphKind; brackets?: number }> = [
  { id: "grouped", label: "Grouped bars + brackets (Drug × Genotype)", sample: "twoWay", kind: "bar", brackets: 3 },
  { id: "dots", label: "Dot plot + brackets (three groups)", sample: "groups", kind: "scatter", brackets: 2 },
  { id: "violin", label: "Violin plot (Drug × Genotype)", sample: "twoWay", kind: "violin" },
  { id: "curve", label: "Dose-response curve (XY fit)", sample: "doseResponse", kind: "xy" },
  { id: "survival", label: "Survival curves", sample: "survival", kind: "km" },
  { id: "paired", label: "Before-after (paired)", sample: "paired", kind: "beforeAfter" },
];

/** A tutorial graph re-created with the current preferences, as a new graph would look. */
function GraphPrefsPreview(_props: { s: Settings }) {
  const [which, setWhich] = React.useState(PREVIEWS[0].id);
  const pv = PREVIEWS.find((x) => x.id === which) ?? PREVIEWS[0];
  // the sample data and its analyses only change with the chosen preview
  const base = React.useMemo(() => {
    const p = buildSample(pv.sample);
    const t = p.tables[0];
    const results: ResultSheet[] = p.analyses.filter((a) => a.tableId === t.id).map((a) => runAnalysis(a, t));
    const model = p.graphs.find((g) => g.tableId === t.id);
    const sources = results.flatMap((r) => r.brackets).filter((b) => Number.isFinite(b.p));
    const brackets = [...sources].sort((a, b) => a.p - b.p).slice(0, pv.brackets ?? 0);
    return { t, results, model, brackets };
  }, [pv]);
  // rebuilt on every render so each preference change shows at once
  const format = defaultFormat(base.t, pv.kind);
  if (base.model) {
    format.xAxis.title = base.model.format.xAxis.title;
    format.yAxis.title = base.model.format.yAxis.title;
    format.width = base.model.format.width;
    format.height = base.model.format.height;
  }
  const graph: GraphSpec = {
    id: "prefs-preview",
    name: "Preview",
    tableId: base.t.id,
    kind: pv.kind,
    format,
    brackets: base.brackets.map((b, i) => ({ id: `pb${i}`, keyA: b.keyA, keyB: b.keyB, label: bracketLabel(b.p, format.pLabelStyle), dy: 0 })),
    datasetStyles: {},
    annotations: [],
  };
  return (
    <div className="w-[400px] rounded-md border border-sp-border bg-[#f3f6fa] p-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#607d8b]">Live preview</span>
        <Select value={which} onChange={(v) => setWhich(v)} options={PREVIEWS.map((x) => ({ value: x.id, label: x.label }))} width={210} />
      </div>
      <div className="rounded bg-white">
        {/* the graph scales to the column width, keeping its proportions */}
        <div className="p-1 [&>svg]:h-auto [&>svg]:max-h-[400px] [&>svg]:w-full">
          <GraphView graph={graph} table={base.t} results={base.results} idSuffix="-prefs-preview" />
        </div>
      </div>
      <div className="pt-1.5 text-[10.5px] leading-snug text-[#7a8796]">A new graph of tutorial data, drawn with your preferences. It updates as you change them.</div>
    </div>
  );
}

/** Named style profiles: save the current preferences under a name and switch between them. */
function ProfileBar({ s }: { s: Settings }) {
  const [naming, setNaming] = React.useState<null | { mode: "new" | "rename"; text: string }>(null);
  const active = s.graphProfiles.find((p) => p.name === s.activeProfile);
  const dirty = profileChanged(s);
  const finish = () => {
    if (!naming) return;
    const n = naming.text.trim();
    if (n) {
      if (naming.mode === "new") saveGraphProfile(n);
      else if (active) renameGraphProfile(active.name, n);
    }
    setNaming(null);
  };
  return (
    <div className="mb-3 rounded-md border border-[#d5dee8] bg-[#f6f9fc] p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[12px] font-semibold text-[#23405f]">Style profile</span>
        {naming ? (
          <>
            <input
              autoFocus
              className="insp-input w-[180px]"
              aria-label="Profile name"
              maxLength={PROFILE_NAME_MAX}
              placeholder="Name, e.g. Lab posters"
              value={naming.text}
              onChange={(e) => setNaming({ ...naming, text: e.target.value })}
              onKeyDown={(e) => (e.key === "Enter" ? finish() : e.key === "Escape" ? setNaming(null) : undefined)}
            />
            <button className="btn btn-primary" onClick={finish} disabled={!naming.text.trim()}>
              {naming.mode === "new" ? "Save" : "Rename"}
            </button>
            <button className="btn" onClick={() => setNaming(null)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <Select
              label="Style profile"
              value={active ? active.name : ""}
              onChange={(v) => v && loadGraphProfile(v)}
              options={[{ value: "", label: s.graphProfiles.length ? "(not saved as a profile)" : "(no profiles yet)" }, ...s.graphProfiles.map((p) => ({ value: p.name, label: p.name }))]}
              width={190}
            />
            {active && dirty && (
              <button className="btn" onClick={() => saveGraphProfile(active.name)} title={`Store the current preferences in “${active.name}”`}>
                Save changes
              </button>
            )}
            <button className="btn" onClick={() => setNaming({ mode: "new", text: "" })} title="Save the current preferences as a new profile">
              Save as new profile…
            </button>
            {active && (
              <>
                <button className="btn" onClick={() => setNaming({ mode: "rename", text: active.name })}>
                  Rename…
                </button>
                <button className="btn" onClick={() => confirmAsk(`Delete the style profile “${active.name}”? Your current preferences stay as they are.`).then((ok) => ok && deleteGraphProfile(active.name))}>
                  Delete
                </button>
              </>
            )}
          </>
        )}
      </div>
      <div className="pt-1 text-[10.5px] leading-snug text-[#7a8796]">
        {active ? (dirty ? `Changed since “${active.name}” was saved. Save the changes, or pick the profile again to go back.` : `New graphs use “${active.name}”.`) : "Save these preferences under a name (for example “Posters” or “Journal figures”) to switch between styles. Profiles are kept on this Mac."}
      </div>
    </div>
  );
}

export function GraphPrefsPanel() {
  const s = useSettings();
  const selection = useStore((st) => st.selection);
  const nGraphs = useStore((st) => st.project.graphs.length);
  const graphId = selection?.type === "graph" ? selection.id : undefined;
  const changedIn = (fields: Field[]) => fields.filter((f) => (s.graph[f.sec] as Record<string, unknown>)[f.key] !== undefined).length;
  const basicsChanged = [!s.graphTitleFromTable, s.graphFont !== "Arial", s.graphFontSize !== 12, s.palette !== "classic", s.errorBar !== "auto", s.pLabelStyle !== "stars"].filter(Boolean).length;
  return (
    <div className="flex items-start gap-4">
    <div className="min-w-0 flex-1 py-2">
      <div className="pb-2 text-[11.5px] leading-snug text-[#607d8b]">
        Defaults for every new graph. Options you leave alone keep Finch's automatic choice for each graph type. Changed options are shown in blue; click <RotateCcw size={10} className="inline" /> to undo one.
      </div>
      <ProfileBar s={s} />
      <div className="mb-2 flex flex-wrap gap-1.5">
        <button className="btn" disabled={!graphId} onClick={() => graphId && graphPrefsFromGraph(graphId)} title={graphId ? "Use the formatting of the selected graph as the default" : "Select a graph in the navigator first"}>
          Copy from current graph
        </button>
        <button
          className="btn"
          disabled={!nGraphs}
          onClick={() => confirmAsk(`Restyle all ${nGraphs} graph${nGraphs === 1 ? "" : "s"} in this project with these preferences? Titles, axis ranges, sizes and brackets are kept. You can undo this with ⌘Z.`).then((ok) => ok && applyGraphPrefsToProject())}
        >
          Apply to all graphs in this project
        </button>
        <button className="btn ml-auto" onClick={() => resetGraphPrefs()}>
          Reset graph preferences
        </button>
      </div>

      <Section title="Text, colors & statistics" count={basicsChanged}>
        <PrefRow label="Graph title: name of the data table" changed={!s.graphTitleFromTable} onReset={() => setSettings({ graphTitleFromTable: true })}>
          <input type="checkbox" aria-label="Graph title: name of the data table" checked={s.graphTitleFromTable} onChange={(e) => setSettings({ graphTitleFromTable: e.target.checked })} />
        </PrefRow>
        <PrefRow label="Font" changed={s.graphFont !== "Arial"} onReset={() => setSettings({ graphFont: "Arial" })}>
          <Select value={s.graphFont} onChange={(v) => setSettings({ graphFont: v })} options={["Arial", "Helvetica", "Times New Roman", "Calibri", "Verdana", "Georgia"].map((x) => ({ value: x, label: x }))} width={170} />
        </PrefRow>
        <PrefRow label="Base font size (pt)" changed={s.graphFontSize !== 12} onReset={() => setSettings({ graphFontSize: 12 })}>
          <NumberInput value={s.graphFontSize} onChange={(v) => setSettings({ graphFontSize: Math.max(6, Math.min(36, v)) })} step={0.5} width={70} />
        </PrefRow>
        <PrefRow label="Color scheme" changed={s.palette !== "classic"} onReset={() => setSettings({ palette: "classic" })}>
          <span className="flex gap-0.5">
            {PALETTES[s.palette].colors.slice(0, 6).map((c) => (
              <span key={c} className="h-3 w-3 rounded-sm" style={{ background: c }} />
            ))}
          </span>
          <Select value={s.palette} onChange={(v) => setSettings({ palette: v as PaletteId })} options={(Object.keys(PALETTES) as PaletteId[]).map((k) => ({ value: k, label: PALETTES[k].name }))} width={170} />
        </PrefRow>
        <PrefRow label="Error bars" changed={s.errorBar !== "auto"} onReset={() => setSettings({ errorBar: "auto" })}>
          <Select
            value={s.errorBar}
            onChange={(v) => setSettings({ errorBar: v as Settings["errorBar"] })}
            options={o([["auto", "Automatic (SD; SEM on dot plots)"], ["sd", "Mean ± SD"], ["sem", "Mean ± SEM"], ["ci", "Mean with 95% CI"]])}
            width={220}
          />
        </PrefRow>
        <PrefRow label="P values on brackets" changed={s.pLabelStyle !== "stars"} onReset={() => setSettings({ pLabelStyle: "stars" })}>
          <Select value={s.pLabelStyle} onChange={(v) => setSettings({ pLabelStyle: v as Settings["pLabelStyle"] })} options={o([["stars", "Asterisks (*, **, ns)"], ["exact", "Exact (P = 0.0032)"], ["exact4", "Exact, 4 decimals (P = 0.8896)"]])} width={170} />
        </PrefRow>
      </Section>
      {SECTIONS.map((sec) => (
        <Section key={sec.title} title={sec.title} count={changedIn(sec.fields)}>
          {sec.fields.map((f) => (
            <FieldControl key={`${f.sec}.${f.key}`} f={f} s={s} />
          ))}
        </Section>
      ))}
      <div className="pt-2 text-[11px] text-[#7a8796]">Individual graphs can still be changed freely; preferences only set where each new graph starts.</div>
    </div>
    <div className="sticky top-2 shrink-0 self-start py-2">
      <GraphPrefsPreview s={s} />
    </div>
    </div>
  );
}
