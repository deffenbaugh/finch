import React from "react";
import { Asterisk, GripVertical, Trash2, Type } from "lucide-react";
import { useStore, findTable } from "../store/project";
import type { GraphKind, GraphSpec, LayoutPanel, LayoutSpec, Project } from "../types";
import { SHAPE_LABEL } from "../lib/layoutGeometry";
import { LayoutItemPanel } from "./LayoutItemPanel";
import { panelLetters } from "./LayoutPage";
import { Check, NumberInput, Select, TextInput, useRowLabel } from "./common";
import { AxisPanel, BracketStylePanel, DatasetPanel, FramePanel, LegendPanel, PartsSection, Sec, Segmented, SurvivalPanel, TitlePanel, Toggle, useGraphEdit } from "./FormatPanels";
import { useGraphSelection } from "./GraphEditor";
import { useReorder } from "./reorder";
import { resolveStyle } from "../lib/styles";
import { graphTable } from "../lib/graphVars";
import { allowedGraphKinds, hasCategoryAxis, HORIZONTAL_KINDS, letter } from "../lib/factory";
import { addPValueBrackets, autoArrangeLayout, bracketSources, changeGraphKind, moveDataset, setHorizontal, relabelBrackets, removeAllBrackets, setGraphPSource, shownBracketLabel } from "../lib/actions";
import { uid } from "../lib/ids";
import { graphLinked, groupKey, linkGraph, unlinkGraph, takesPart } from "../lib/groupColors";

const takesPartKind = (g: GraphSpec) => takesPart({ ...g, format: { ...g.format, independentColors: false } });

/** Same color for each group in every graph: link this graph, and edit the project's group colors. */
function GroupColorsPanel({ graph }: { graph: GraphSpec }) {
  const project = useStore((s) => s.project);
  const apply = useStore((s) => s.apply);
  const linked = graphLinked(project, graph);
  const map = project.groupColors ?? {};
  const names = new Map<string, string>();
  for (const t of project.tables) for (const d of t.datasets) if (groupKey(d.title) in map && !names.has(groupKey(d.title))) names.set(groupKey(d.title), d.title.trim());
  const keys = Object.keys(map).filter((k) => names.has(k));
  return (
    <Sec title="Group colors (whole project)" defaultOpen={linked}>
      <Check
        label="Same color for each group in every graph"
        checked={linked}
        onChange={(v) => apply((d) => (v ? linkGraph(d, graph.id) : unlinkGraph(d, graph.id)))}
      />
      <div className="mt-1 text-[11px] leading-snug text-[#607d8b]">
        {linked
          ? "Data sets with the same name share one color in every linked graph. Change a color here or in any linked graph and it changes everywhere."
          : graph.format.independentColors
            ? "This graph keeps its own colors."
            : "Tick to give each group (for example “Vehicle”) one color used by every graph in the project."}
      </div>
      {linked && keys.length > 0 && (
        <div className="mt-1.5 grid grid-cols-[1fr_auto_auto] items-center gap-x-1.5 gap-y-0.5 text-[11.5px]">
          {keys.map((k) => (
            <React.Fragment key={k}>
              <span className="truncate">{names.get(k)}</span>
              <input
                type="color"
                aria-label={`Color of ${names.get(k)}`}
                value={map[k]}
                className="h-[18px] w-[30px] cursor-pointer rounded border border-sp-border p-0"
                onChange={(e) => apply((d) => void ((d.groupColors ??= {})[k] = e.target.value), `groupColor:${k}`)}
              />
              <button
                className="rounded p-0.5 text-[#8a97a6] hover:text-red-600"
                title="Stop sharing this group's color (graphs keep the color they have now)"
                aria-label={`Stop sharing the color of ${names.get(k)}`}
                onClick={() => apply((d) => void delete d.groupColors?.[k])}
              >
                <Trash2 size={11} />
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </Sec>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const { ref, labelId } = useRowLabel();
  return (
    <div className="insp-row" ref={ref}>
      <label id={labelId}>{label}</label>
      {children}
    </div>
  );
}

type Tab = "graph" | "axes" | "data" | "annotate";

/** Graph types that draw error bars (or, for violins, inner summary markings). */
const hasErrorBars = (k: GraphKind) => k === "bar" || k === "scatter" || k === "violin" || k === "xy" || k === "nestedScatter" || k === "superplot";
const NO_ERROR_BARS: Partial<Record<GraphKind, string>> = {
  estimation: "The right-hand axis shows the mean difference (B − A) with its 95% confidence interval.",
  floatingBar: "Each bar spans the range chosen below.",
  box: "Box plots show the median and quartiles; set the whiskers below.",
  beforeAfter: "Before-after graphs show every subject's paired values.",
  contingencyBar: "Bars show counts, so there are no error bars.",
};

export function GraphInspector({ graph }: { graph: GraphSpec }) {
  const apply = useStore((s) => s.apply);
  const project = useStore((s) => s.project);
  const realT = findTable(project, graph.tableId);
  // a graph of chosen variables shows groups, not the table's columns
  const t = React.useMemo(() => (realT ? graphTable(graph, realT) : realT), [realT, graph]);
  const [tab, setTab] = React.useState<Tab>("graph");
  const [axisTab, setAxisTab] = React.useState<"y" | "x" | "y2">("y");
  const [ds, setDs] = React.useState(0);
  const dsDrag = useReorder("inspector-ds", "y", (from, to) => {
    if (graph.vars) return;
    const tb = graph.tableId;
    moveDataset(tb, from, to);
    setDs(to);
  });
  const ed = useGraphEdit(graph.id);
  const selectEl = useGraphSelection((s) => s.set);
  const f = graph.format;
  const setKind = (k: GraphKind) => changeGraphKind(graph.id, k);
  const isCategory = hasCategoryAxis(graph.kind);
  const kinds = t ? allowedGraphKinds(t.kind, t.entryMode !== "replicates") : [];

  // Bracket targets for manual brackets
  const targets: Array<{ value: string; label: string }> = [];
  if (t) {
    if (t.kind === "grouped" || t.kind === "contingency") {
      const nRows = Math.max(1, t.rowTitles.filter((_, i) => i < t.nRows).length);
      for (let r = 0; r < nRows; r++) t.datasets.forEach((d, i) => targets.push({ value: `${r}:${i}`, label: `${t.rowTitles[r] || `Row ${r + 1}`}: ${d.title}` }));
    } else t.datasets.forEach((d, i) => targets.push({ value: String(i), label: `${letter(i)}: ${d.title}` }));
  }
  const [manA, setManA] = React.useState(targets[0]?.value ?? "0");
  const [manB, setManB] = React.useState(targets[1]?.value ?? "1");
  const [manLabel, setManLabel] = React.useState("*");

  const TABS: Array<[Tab, string]> = [
    ["graph", "Graph"],
    ["axes", "Axes"],
    ["data", "Data sets"],
    ["annotate", "Annotate"],
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 border-b border-sp-border bg-[#eef2f7] text-[11.5px]">
        {TABS.map(([k, label]) => (
          <button key={k} className={`flex-1 py-1.5 ${tab === k ? "border-b-2 border-sp-blue bg-white font-semibold text-sp-navy" : "text-[#4f6479] hover:bg-white/60"}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto">
        {tab === "graph" && (
          <>
            <div className="insp-section">
              <div className="insp-title">Graph type</div>
              <Select label="Graph type" value={graph.kind} onChange={setKind} options={kinds.map((k) => ({ value: k.id, label: k.label }))} width="100%" />
              {HORIZONTAL_KINDS.has(graph.kind) && (
                <div className="mt-1.5 flex items-center gap-2 text-[11.5px]">
                  <span className="text-[#3b4a5c]">Direction</span>
                  <Segmented
                    value={graph.format.horizontal ? "h" : "v"}
                    options={[
                      { value: "v", label: "Upright", title: "Groups along the bottom, values going up" },
                      { value: "h", label: "Sideways", title: "Groups down the left side, values going to the right" },
                    ]}
                    onChange={(v) => setHorizontal(graph.id, v === "h")}
                  />
                </div>
              )}
            </div>
            <Sec title="Title">
              <TitlePanel graph={graph} />
            </Sec>
            <KindOptions graph={graph} />
            <PartsSection graph={graph} />
            {!["km", "heatmap", "corrmatrix", "pie", "donut", "volcano", "qq", "histogram", "stacked", "stacked100", "bubble", "forest", "ecdf", "blandAltman"].includes(graph.kind) && (
              <Sec title="Data appearance (all data sets)">
                {hasErrorBars(graph.kind) ? (
                  <Row label={graph.kind === "violin" ? "Inside violins" : "Error bars"}>
                    <Select
                      value={f.errorBar === "quartiles" && graph.kind !== "violin" ? "iqr" : f.errorBar}
                      onChange={(v) => ed.setF({ errorBar: v })}
                      options={[
                        ...(graph.kind === "violin" ? [{ value: "quartiles" as const, label: "Median & quartile lines" }] : []),
                        { value: "sd", label: "Mean ± SD" },
                        { value: "sem", label: "Mean ± SEM" },
                        { value: "ci", label: "Mean ± 95% CI" },
                        { value: "iqr", label: "Median ± IQR" },
                        { value: "range", label: "Range (min–max)" },
                        { value: "none", label: graph.kind === "xy" ? "None (plot each replicate)" : "None" },
                      ]}
                      width={150}
                    />
                  </Row>
                ) : (
                  <div className="py-1 text-[11px] leading-snug text-[#7a8796]">{NO_ERROR_BARS[graph.kind] ?? "This graph type has no error bars."}</div>
                )}
                {graph.kind === "beforeAfter" && <Toggle label="Lines between paired points" checked={f.pairedLines !== false} onChange={(v) => ed.setF({ pairedLines: v })} />}
                {graph.kind !== "xy" && graph.kind !== "contingencyBar" && (
                  <>
                    <Toggle label="Show individual points" checked={f.showPoints} onChange={(v) => ed.setF({ showPoints: v })} />
                    <Row label="Point arrangement">
                      <Select
                        value={f.pointLayout}
                        onChange={(v) => ed.setF({ pointLayout: v })}
                        options={[
                          { value: "aligned", label: "Aligned (swarm)" },
                          { value: "jitter", label: "Jittered" },
                          { value: "center", label: "Centered" },
                        ]}
                        width={130}
                      />
                    </Row>
                  </>
                )}
                <Row label="Symbol size">
                  <NumberInput value={f.pointSize} onChange={(v) => ed.setF({ pointSize: Math.max(1, Math.min(20, v)) })} width={58} step={0.5} />
                </Row>
                {isCategory && (
                  <>
                    <Row label="Fill">
                      <Select
                        value={f.barFill}
                        onChange={(v) => ed.setF({ barFill: v })}
                        options={[
                          { value: "light", label: "Light tint" },
                          { value: "solid", label: "Solid" },
                          { value: "hollow", label: "Hollow" },
                        ]}
                        width={130}
                      />
                    </Row>
                    <Row label="Bar / box width">
                      <input type="range" min={0.2} max={1} step={0.05} value={f.barWidth} onChange={(e) => ed.setF({ barWidth: Number(e.target.value) })} className="w-[130px]" />
                    </Row>
                  </>
                )}
                {graph.kind === "box" && (
                  <Row label="Whiskers">
                    <Select
                      value={f.boxWhiskers}
                      onChange={(v) => ed.setF({ boxWhiskers: v })}
                      options={[
                        { value: "tukey", label: "Tukey (1.5 × IQR)" },
                        { value: "minmax", label: "Min to Max" },
                        { value: "p10p90", label: "10th–90th percentile" },
                        { value: "p5p95", label: "5th–95th percentile" },
                      ]}
                      width={140}
                    />
                  </Row>
                )}
                {graph.kind === "xy" && (
                  <>
                    <Toggle label="Connecting line through means" checked={f.connectLine} onChange={(v) => ed.setF({ connectLine: v })} />
                    <Toggle label="Show fitted curve / regression line" checked={f.showFit} onChange={(v) => ed.setF({ showFit: v })} />
                    <Toggle label="Shade 95% confidence band" checked={f.showBand} onChange={(v) => ed.setF({ showBand: v })} />
                  </>
                )}
              </Sec>
            )}
            {graph.kind === "km" && (
              <Sec title="Survival curves">
                <SurvivalPanel graph={graph} />
              </Sec>
            )}
            <Sec title="Legend" defaultOpen={false}>
              <LegendPanel graph={graph} />
            </Sec>
            <FramePanel graph={graph} />
          </>
        )}
        {tab === "axes" && (
          <>
            <div className="flex gap-1 border-b border-[#dde4ec] px-2 py-1.5">
              {(graph.kind === "xy" ? (["y", "y2", "x"] as const) : (["y", "x"] as const)).map((a) => (
                <button key={a} className={`flex-1 rounded py-0.5 text-[11.5px] ${axisTab === a ? "bg-[#dbe6f3] font-semibold text-sp-navy" : "hover:bg-[#f0f4f9]"}`} onClick={() => setAxisTab(a)}>
                  {a === "y" ? "Y axis (left)" : a === "y2" ? "Y axis (right)" : isCategory ? "X axis (groups)" : "X axis"}
                </button>
              ))}
            </div>
            <AxisPanel key={axisTab} graph={graph} which={axisTab === "y2" && graph.kind !== "xy" ? "y" : axisTab} />
          </>
        )}
        {tab === "data" && t && (
          <>
            <div className="border-b border-[#dde4ec] px-2 py-1.5">
              {t.datasets.map((d, i) => {
                const st = resolveStyle(graph, i, t.kind === "grouped" || graph.kind === "contingencyBar");
                return (
                  <button
                    key={d.id}
                    {...dsDrag.attrs(i)}
                    onPointerDown={(e) => dsDrag.start(e, i)}
                    title="Drag up or down to reorder (changes the order in the data table and on the graph)"
                    className={`group flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left text-[11.5px] ${ds === i ? "bg-[#dbe6f3]" : "hover:bg-[#f0f4f9]"}`}
                    style={dsDrag.indicator(i, t.datasets.length)}
                    onClick={() => setDs(i)}
                  >
                    <GripVertical size={11} className="-mx-1 shrink-0 cursor-grab text-[#a3afbc] opacity-0 group-hover:opacity-100" />
                    <span className="h-3 w-3 shrink-0 rounded-sm border border-black/20" style={{ background: st.color }} />
                    <span className="truncate">
                      {letter(i)}: {graph.datasetStyles?.[i]?.legendLabel ?? d.title}
                    </span>
                  </button>
                );
              })}
            </div>
            {ds < t.datasets.length && <DatasetPanel key={ds} graph={graph} table={t} ds={ds} onDsChange={setDs} />}
            {takesPartKind(graph) && <GroupColorsPanel graph={graph} />}
          </>
        )}
        {tab === "annotate" && (
          <>
            <Sec title="Text on graph">
              {(graph.annotations ?? []).map((a) => (
                <div key={a.id} className="flex items-center gap-1 py-0.5 text-[11.5px]">
                  <button className="flex-1 truncate rounded px-1 text-left hover:bg-[#f0f4f9]" onClick={() => selectEl(graph.id, { type: "annotation", id: a.id }, true)}>
                    “{a.text}”
                  </button>
                  <button className="rounded p-0.5 text-[#8a97a6] hover:text-red-600" title="Delete this text" aria-label="Delete this text" onClick={() => ed.removeAnnotation(a.id)}>
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
              <button
                className="btn mt-1 flex w-full items-center justify-center gap-1"
                onClick={() => {
                  const id = ed.addAnnotation({ y: 16 + (graph.annotations?.length ?? 0) * 18 });
                  selectEl(graph.id, { type: "annotation", id }, true);
                }}
              >
                <Type size={13} /> Add text
              </button>
            </Sec>
            <Sec title="Significance brackets">
              {!isCategory ? (
                <div className="text-[11.5px] text-[#607d8b]">Brackets are available for column, grouped and contingency graphs.</div>
              ) : (
                <>
                  <PSourceRow graph={graph} />
                  <Row label="Label style">
                    <Select
                      value={f.pLabelStyle}
                      onChange={(v) => {
                        ed.setF({ pLabelStyle: v });
                        setTimeout(() => relabelBrackets(graph.id), 0);
                      }}
                      options={[
                        { value: "stars", label: "Asterisks (*, **, ns)" },
                        { value: "exact", label: "P value, 2 significant digits (P = 0.89)" },
                        { value: "exact4", label: "P value, 4 decimals (P = 0.8896)" },
                      ]}
                      width={150}
                    />
                  </Row>
                  <button className="btn btn-primary mt-2 flex w-full items-center justify-center gap-1" onClick={() => addPValueBrackets(graph.id)}>
                    <Asterisk size={13} /> Add P values from results
                  </button>
                  <button className="btn mt-1.5 w-full" onClick={() => addPValueBrackets(graph.id, true)}>
                    Add significant comparisons only
                  </button>
                  {graph.brackets.length > 0 && (
                    <button className="btn mt-1.5 w-full" onClick={() => removeAllBrackets(graph.id)}>
                      Remove all brackets
                    </button>
                  )}
                  <div className="mt-2 text-[10.5px] text-[#7a8796]">Click a bracket on the graph to change its line, label or position. Drag it up or down; press Delete to remove it.</div>
                </>
              )}
            </Sec>
            {isCategory && (
              <Sec title="Bracket line & label style (all brackets)" defaultOpen={graph.brackets.length > 0}>
                <div className="-mx-3">
                  <BracketStylePanel graph={graph} />
                </div>
              </Sec>
            )}
            {isCategory && (
              <Sec title={`Brackets on this graph (${graph.brackets.length})`}>
                {graph.brackets.map((b) => (
                  <div key={b.id} className="flex items-center gap-1 py-0.5 text-[11.5px]">
                    <button className="flex-1 truncate text-left hover:underline" title="Format this bracket" onClick={() => selectEl(graph.id, { type: "bracket", id: b.id })}>
                      {targets.find((x) => x.value === b.keyA)?.label ?? b.keyA} ↔ {targets.find((x) => x.value === b.keyB)?.label ?? b.keyB}
                    </button>
                    <input className="insp-input w-20" aria-label="Bracket label" value={shownBracketLabel(project, graph, b)} onFocus={(e) => e.target.select()} onChange={(e) => ed.setBracket(b.id, { label: e.target.value })} />
                    <button className="rounded p-0.5 text-[#8a97a6] hover:text-red-600" title="Delete this bracket" aria-label="Delete this bracket" onClick={() => ed.removeBracket(b.id)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                {graph.brackets.length > 0 && (
                  <button className="btn mt-1 w-full" onClick={() => apply((d) => void (d.graphs.find((g) => g.id === graph.id)!.brackets = []))}>
                    Remove all
                  </button>
                )}
                <div className="mt-3 text-[11px] font-semibold text-[#23405f]">Add a bracket manually</div>
                <Select value={manA} onChange={setManA} options={targets} width="100%" className="mt-1" />
                <Select value={manB} onChange={setManB} options={targets} width="100%" className="mt-1" />
                <div className="mt-1 flex gap-1">
                  <TextInput value={manLabel} onChange={setManLabel} width={80} />
                  <button
                    className="btn flex-1"
                    onClick={() => manA !== manB && apply((d) => void d.graphs.find((g) => g.id === graph.id)!.brackets.push({ id: uid("br"), keyA: manA, keyB: manB, label: manLabel, dy: 0 }))}
                  >
                    Add bracket
                  </button>
                </div>
              </Sec>
            )}
          </>
        )}
      </div>
    </div>
  );
}


/** Heading of the layout inspector's "selected" box: "Selected graph (B)", "Selected text box"… */
export function panelHeading(layout: LayoutSpec, panel: LayoutPanel): string {
  const c = panel.content;
  if (!c) return `Selected graph (${panelLetters(layout).get(panel.id) ?? "?"})`;
  if (c.kind === "table") return "Selected data table";
  if (c.kind === "results") return "Selected results";
  if (c.kind === "text") return "Selected text box";
  return `Selected ${SHAPE_LABEL[c.shape].toLowerCase()}`;
}

/** One line saying what a layout panel shows (graph name, table name, analysis and section, text…). */
export function panelDescription(project: Project, panel: LayoutPanel): string {
  const c = panel.content;
  if (!c) return project.graphs.find((g) => g.id === panel.graphId)?.name ?? "Graph no longer in the project";
  if (c.kind === "table") {
    const t = project.tables.find((x) => x.id === c.tableId);
    return t ? `Data table: ${t.name}` : "Data table: none chosen";
  }
  if (c.kind === "results") {
    const a = project.analyses.find((x) => x.id === c.analysisId);
    if (!a) return "Results: none chosen";
    return `Results: ${a.name}${c.section !== undefined && c.section >= 0 ? ` (section ${c.section + 1})` : ""}`;
  }
  if (c.kind === "text") {
    const one = c.text.replace(/\s+/g, " ").trim();
    return one ? `Text: “${one.length > 40 ? one.slice(0, 39) + "…" : one}”` : "Text box (empty)";
  }
  return `${SHAPE_LABEL[c.shape]}, ${c.width} pt${c.dash !== "solid" ? `, ${c.dash}` : ""}`;
}

export function LayoutInspector({ layout, selected, onSelect }: { layout: LayoutSpec; selected: string[]; onSelect: (ids: string[]) => void }) {
  const apply = useStore((s) => s.apply);
  const project = useStore((s) => s.project);
  const set = (patch: Partial<LayoutSpec>) => apply((d) => Object.assign(d.layouts.find((l) => l.id === layout.id)!, patch), `lay-${layout.id}-${Object.keys(patch).join()}`);
  const items = selected.map((id) => layout.panels.find((p) => p.id === id)).filter((p): p is LayoutPanel => !!p);
  const heading = items.length === 1 ? panelHeading(layout, items[0]) : `${items.length} items selected`;
  const description =
    items.length === 1
      ? panelDescription(project, items[0])
      : (() => {
          const g = items.filter((p) => !p.content).length;
          const parts = [g && `${g} graph${g === 1 ? "" : "s"}`, items.length - g && `${items.length - g} other item${items.length - g === 1 ? "" : "s"}`].filter(Boolean);
          return parts.join(", ");
        })();
  return (
    <div className="h-full overflow-y-auto">
      {items.length > 0 ? (
        <LayoutItemPanel layout={layout} selected={items.map((p) => p.id)} onSelect={onSelect} heading={heading} description={description} />
      ) : (
        <div className="insp-section text-[11px] leading-snug text-[#7a8796]">
          Nothing selected. Click an item to select it, ⇧-click to add more, or drag across an empty part of the page to select everything the box touches.
        </div>
      )}
      <div className="insp-section">
        <div className="insp-title">Page</div>
        <Row label="Size">
          <Select
            value={layout.page}
            onChange={(v) => set({ page: v })}
            options={[
              { value: "letter", label: "US Letter (8.5 × 11 in)" },
              { value: "a4", label: "A4 (210 × 297 mm)" },
            ]}
            width={160}
          />
        </Row>
        <Row label="Orientation">
          <Select
            value={layout.orientation}
            onChange={(v) => set({ orientation: v })}
            options={[
              { value: "portrait", label: "Portrait" },
              { value: "landscape", label: "Landscape" },
            ]}
            width={160}
          />
        </Row>
      </div>
      <div className="insp-section">
        <div className="insp-title">Panel labels</div>
        <Check label="Show panel labels (A, B, C, D…)" checked={layout.showLabels} onChange={(v) => set({ showLabels: v })} />
        <Row label="Label size (pt)">
          <NumberInput value={layout.labelSize} onChange={(v) => set({ labelSize: Math.max(6, Math.min(48, v)) })} width={58} />
        </Row>
        <Row label="Label font">
          <Select value={layout.labelFont} onChange={(v) => set({ labelFont: v })} options={["Arial", "Helvetica", "Times New Roman"].map((x) => ({ value: x, label: x }))} width={130} />
        </Row>
      </div>
      <div className="insp-section">
        <div className="insp-title">Graphs and tables</div>
        <button className="btn btn-primary w-full" onClick={() => useStore.getState().setDialog({ kind: "layoutGraphs", layoutId: layout.id, preselect: [] })}>
          Add graphs…
        </button>
        <button className="btn mt-1.5 w-full" onClick={() => autoArrangeLayout(layout.id)} title="Arrange graphs, data tables and results in a grid, page after page (text boxes and lines stay put)">
          Auto-arrange in grid
        </button>
      </div>
      <div className="px-3 py-2 text-[10.5px] leading-snug text-[#7a8796]">
        Drag items to move them and drag the handles to resize (⇧ keeps the proportions). Items snap to the page margins, the page centre and other items; hold ⌥ to place freely. Arrow keys nudge the selection (⇧ for bigger steps).
      </div>
    </div>
  );
}


/** Decimal places: automatic, or a fixed number (independent of the axis number format). */
function DecimalsRow({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <Row label={label}>
      <span className="flex items-center gap-1">
        <input type="checkbox" checked={value !== null} onChange={(e) => onChange(e.target.checked ? 1 : null)} title="Set a fixed number of decimal places" />
        {value !== null ? <NumberInput value={value} onChange={(v) => onChange(Math.max(0, Math.min(10, Math.round(v))))} width={50} /> : <span className="text-[11px] text-[#8a97a6]">automatic</span>}
      </span>
    </Row>
  );
}

/** Options specific to the newer graph types. */
function KindOptions({ graph }: { graph: GraphSpec }) {
  const ed = useGraphEdit(graph.id);
  const f = graph.format;
  const project = useStore((st) => st.project);
  const tblReal = findTable(project, graph.tableId);
  const tbl = tblReal ? graphTable(graph, tblReal) : tblReal;
  switch (graph.kind) {
    case "histogram":
      return (
        <Sec title="Histogram">
          <Row label="Bin width">
            <input
              className="w-[90px] rounded border border-sp-border px-1.5 py-0.5 text-[12px]"
              placeholder="Automatic"
              aria-label="Bin width"
              defaultValue={f.binWidth ?? ""}
              // applied while typing, so Save never misses a width that was not confirmed yet
              onChange={(e) => {
                const v = Number(e.target.value);
                if (!e.target.value.trim() || (Number.isFinite(v) && v > 0)) ed.setF({ binWidth: e.target.value.trim() ? v : null });
              }}
              onBlur={(e) => {
                const v = Number(e.target.value);
                ed.setF({ binWidth: e.target.value.trim() && v > 0 ? v : null });
              }}
            />
          </Row>
          <Row label="Y axis shows">
            <Select
              value={f.histRelative ?? "count"}
              onChange={(v) => ed.setF({ histRelative: v })}
              options={[
                { value: "count", label: "Number of values" },
                { value: "percent", label: "Percent" },
                { value: "fraction", label: "Fraction" },
              ]}
              width={140}
            />
          </Row>
          <Toggle label="Cumulative distribution" checked={!!f.histCumulative} onChange={(v) => ed.setF({ histCumulative: v })} />
          <Row label="Bar width">
            <span className="text-[11px] text-[#607d8b]">Bars fill each bin</span>
          </Row>
        </Sec>
      );
    case "heatmap":
    case "corrmatrix":
      return (
        <Sec title="Heat map">
          <Row label="Color scale">
            <Select
              value={f.heatPalette ?? "viridis"}
              onChange={(v) => ed.setF({ heatPalette: v })}
              options={[
                { value: "viridis", label: "Viridis" },
                { value: "magma", label: "Magma" },
                { value: "blueRed", label: "Blue–white–red" },
                { value: "whiteRed", label: "White–red" },
                { value: "grayscale", label: "Grayscale" },
              ]}
              width={140}
            />
          </Row>
          <Toggle label="Show values in cells" checked={!!f.heatShowValues} onChange={(v) => ed.setF({ heatShowValues: v })} />
          <DecimalsRow label="Cell label decimals" value={f.heatDecimals ?? null} onChange={(v) => ed.setF({ heatDecimals: v })} />
        </Sec>
      );
    case "pie":
    case "donut":
      return (
        <Sec title="Slices">
          <Row label="Slice labels">
            <Select
              value={f.pieLabels ?? "percent"}
              onChange={(v) => ed.setF({ pieLabels: v })}
              options={[
                { value: "percent", label: "Percent" },
                { value: "value", label: "Value" },
                { value: "label", label: "Data set name" },
                { value: "none", label: "None" },
              ]}
              width={140}
            />
          </Row>
          {(f.pieLabels ?? "percent") !== "label" && (f.pieLabels ?? "percent") !== "none" && <DecimalsRow label="Label decimals" value={f.pieDecimals ?? null} onChange={(v) => ed.setF({ pieDecimals: v })} />}
          <Row label="Fill">
            <Select
              value={f.barFill}
              onChange={(v) => ed.setF({ barFill: v })}
              options={[
                { value: "solid", label: "Solid" },
                { value: "light", label: "Light tint" },
                { value: "hollow", label: "Hollow" },
              ]}
              width={140}
            />
          </Row>
        </Sec>
      );
    case "xy": {
      const t = tbl;
      return (
        <Sec title="XY options" defaultOpen={f.xErrorDs != null}>
          <Row label="X error bars from">
            <Select
              value={f.xErrorDs ?? -1}
              onChange={(v) => ed.setF({ xErrorDs: v < 0 ? null : v })}
              options={[{ value: -1, label: "None" }, ...(t?.datasets ?? []).map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }))]}
              width={150}
            />
          </Row>
          <div className="text-[10px] leading-snug text-[#8a97a6]">The chosen data set holds the ± X error (e.g. SD of X) of each row; it is not plotted itself. A second Y axis is set per data set (Data sets tab).</div>
        </Sec>
      );
    }
    case "floatingBar":
      return (
        <Sec title="Floating bars">
          <Row label="Each bar spans">
            <Select
              value={f.floatMode ?? "range"}
              onChange={(v) => ed.setF({ floatMode: v })}
              options={[
                { value: "range", label: "Minimum to maximum" },
                { value: "sd", label: "Mean ± SD" },
                { value: "iqr", label: "Quartiles (25th–75th)" },
              ]}
              width={150}
            />
          </Row>
          <div className="text-[10px] text-[#8a97a6]">The line across each bar marks the mean (the median for quartiles).</div>
        </Sec>
      );
    case "estimation":
      return (
        <Sec title="Estimation plot">
          <div className="text-[11px] leading-snug text-[#607d8b]">
            Shows every value of data sets A and B. The floating axis on the right starts at A&apos;s mean: the dot is the difference between means (B − A) and the bar its 95% confidence interval (Welch, unequal variances).
          </div>
        </Sec>
      );
    case "blandAltman":
      return (
        <Sec title="Bland-Altman plot">
          <div className="mb-1 text-[11px] leading-snug text-[#607d8b]">Each row pairs a value of A with a value of B. Points show the difference (B − A) against the mean of the pair; lines mark the bias (mean difference) and the 95% limits of agreement (bias ± 1.96 SD).</div>
          <Row label="Symbol size">
            <NumberInput value={f.pointSize} onChange={(v) => ed.setF({ pointSize: Math.max(1, Math.min(20, v)) })} width={58} step={0.5} />
          </Row>
        </Sec>
      );
    case "ecdf":
      return (
        <Sec title="Cumulative distribution">
          <Row label="Y axis shows">
            <Select
              value={f.ecdfScale ?? "percent"}
              onChange={(v) => {
                ed.setF({ ecdfScale: v });
                if (/^Cumulative (percent|fraction)$/.test(f.yAxis.title)) ed.setAxis("yAxis", { title: v === "fraction" ? "Cumulative fraction" : "Cumulative percent" });
              }}
              options={[
                { value: "percent", label: "Percent (0–100)" },
                { value: "fraction", label: "Fraction (0–1)" },
              ]}
              width={140}
            />
          </Row>
        </Sec>
      );
    case "bubble": {
      const t = tbl;
      const vars = (t?.datasets ?? []).map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }));
      return (
        <Sec title="Bubble plot">
          <Row label="X variable">
            <Select value={f.bubbleX ?? 0} onChange={(v) => ed.setF({ bubbleX: v })} options={vars} width={150} />
          </Row>
          <Row label="Y variable">
            <Select value={f.bubbleY ?? 1} onChange={(v) => ed.setF({ bubbleY: v })} options={vars} width={150} />
          </Row>
          <Row label="Bubble size">
            <Select value={f.bubbleSize ?? 2} onChange={(v) => ed.setF({ bubbleSize: v })} options={vars} width={150} />
          </Row>
          <Row label="Bubble color">
            <Select value={f.bubbleColor ?? -1} onChange={(v) => ed.setF({ bubbleColor: v < 0 ? null : v })} options={[{ value: -1, label: "One color" }, ...vars]} width={150} />
          </Row>
          {f.bubbleColor != null && (
            <Row label="Color scale">
              <Select
                value={f.heatPalette ?? "viridis"}
                onChange={(v) => ed.setF({ heatPalette: v })}
                options={[
                  { value: "viridis", label: "Viridis" },
                  { value: "magma", label: "Magma" },
                  { value: "blueRed", label: "Blue–white–red" },
                  { value: "whiteRed", label: "White–red" },
                  { value: "grayscale", label: "Grayscale" },
                ]}
                width={150}
              />
            </Row>
          )}
          <Row label="Largest bubble (pt)">
            <NumberInput value={f.bubbleMaxSize ?? 24} onChange={(v) => ed.setF({ bubbleMaxSize: Math.max(2, Math.min(120, v)) })} width={58} step={1} />
          </Row>
          <div className="text-[10px] text-[#8a97a6]">Bubble area is proportional to the size value; negative sizes are drawn hollow.</div>
        </Sec>
      );
    }
    case "forest":
      return (
        <Sec title="Forest plot">
          <div className="mb-1 text-[11px] leading-snug text-[#607d8b]">Uses the estimates of an analysis of this table when it provides them; otherwise each data set&apos;s mean with its 95% CI (grouped tables: A = estimate, B = lower limit, C = upper limit, one row per line).</div>
          <Row label="Line of no effect at">
            <input type="checkbox" checked={f.forestNull != null} onChange={(e) => ed.setF({ forestNull: e.target.checked ? 0 : null })} title="Set the value yourself" />
            {f.forestNull != null ? <NumberInput value={f.forestNull} onChange={(v) => ed.setF({ forestNull: v })} width={60} step={0.5} /> : <span className="text-[11px] text-[#8a97a6]">automatic (0, or 1 for ratios)</span>}
          </Row>
          <Toggle label="Show estimate [CI] beside each row" checked={f.forestShowValues !== false} onChange={(v) => ed.setF({ forestShowValues: v })} />
          <Row label="Symbol size">
            <NumberInput value={f.pointSize} onChange={(v) => ed.setF({ pointSize: Math.max(1, Math.min(20, v)) })} width={58} step={0.5} />
          </Row>
        </Sec>
      );
    case "volcano":
      return (
        <Sec title="Volcano plot">
          <div className="mb-1 text-[11px] text-[#607d8b]">Compares data set B with A at every row (unpaired t test). Points above both thresholds are colored like data sets A (up) and B (down).</div>
          <Row label="P value threshold">
            <NumberInput value={f.volcanoP ?? 0.05} onChange={(v) => ed.setF({ volcanoP: Math.max(1e-12, Math.min(1, v)) })} step={0.01} width={70} />
          </Row>
          <Row label="|Difference| threshold">
            <NumberInput value={f.volcanoDiff ?? 0} onChange={(v) => ed.setF({ volcanoDiff: Math.max(0, v) })} step={0.5} width={70} />
          </Row>
          <Row label="Symbol size">
            <NumberInput value={f.pointSize} onChange={(v) => ed.setF({ pointSize: Math.max(1, Math.min(20, v)) })} width={58} step={0.5} />
          </Row>
        </Sec>
      );
    case "qq":
      return (
        <Sec title="QQ plot">
          <div className="mb-1 text-[11px] text-[#607d8b]">Points fall on the dashed line of identity when data are sampled from a Gaussian distribution.</div>
          <Row label="Symbol size">
            <NumberInput value={f.pointSize} onChange={(v) => ed.setF({ pointSize: Math.max(1, Math.min(20, v)) })} width={58} step={0.5} />
          </Row>
        </Sec>
      );
    case "stacked":
    case "stacked100":
      return (
        <Sec title="Stacked bars">
          <Row label="Fill">
            <Select
              value={f.barFill}
              onChange={(v) => ed.setF({ barFill: v })}
              options={[
                { value: "solid", label: "Solid" },
                { value: "light", label: "Light tint" },
                { value: "hollow", label: "Hollow" },
              ]}
              width={130}
            />
          </Row>
          <Row label="Bar width">
            <input type="range" min={0.2} max={1} step={0.05} value={f.barWidth} onChange={(e) => ed.setF({ barWidth: Number(e.target.value) })} className="w-[130px]" />
          </Row>
        </Sec>
      );
    default:
      return null;
  }
}

/** "P values from": shown when more than one analysis of the table compares the groups. */
function PSourceRow({ graph }: { graph: GraphSpec }) {
  const project = useStore((s) => s.project);
  const sources = React.useMemo(() => bracketSources(project, graph.tableId), [project, graph.tableId]);
  if (sources.length < 2) return null;
  const current = sources.find((s) => s.analysis.id === graph.pSourceId)?.analysis.id;
  return (
    <>
      <Row label="P values from">
        <Select
          value={current ?? ""}
          onChange={(v: string) => v && setGraphPSource(graph.id, v)}
          options={[...(current ? [] : [{ value: "", label: "Choose a results sheet…" }]), ...sources.map((s) => ({ value: s.analysis.id, label: s.analysis.name }))]}
          width={150}
        />
      </Row>
      {!current && <div className="mb-1 text-[10.5px] text-[#a15c00]">{sources.length} results sheets compare these groups; choose which one the brackets show.</div>}
    </>
  );
}
