import React from "react";
import { useStore } from "../store/project";
import type { GraphSpec } from "../types";
import { GraphView } from "../graph/GraphView";
import { Modal, Select } from "./common";
import { addGraphFor, addPValueBrackets, bracketSources, createLayoutWith, makeUniform, resultsForTable, UNIFORM_PARTS, type UniformPart } from "../lib/actions";
import { analysisInfo } from "../lib/analyses";
import { allowedGraphKinds, defaultGraphKind, formatCompatible, newGraph, TABLE_KIND_LABEL } from "../lib/factory";
import type { GraphKind } from "../types";

function GraphTile({ graph, checked, onToggle, badge, note }: { graph: GraphSpec; checked: boolean; onToggle: () => void; badge?: string; note?: string }) {
  const project = useStore((s) => s.project);
  const t = project.tables.find((x) => x.id === graph.tableId);
  const results = React.useMemo(() => (t ? resultsForTable(project, t.id) : []), [project, t]);
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`relative flex flex-col items-center rounded-md border-2 p-1.5 text-[11px] ${checked ? "border-[#1a73e8] bg-[#eef5ff]" : "border-transparent bg-[#f5f7fa] hover:border-[#c5d3e3]"}`}
    >
      <input type="checkbox" readOnly checked={checked} className="pointer-events-none absolute left-1.5 top-1.5" />
      {badge && <span className="absolute right-1.5 top-1.5 rounded bg-[#1a73e8] px-1 text-[9.5px] font-semibold text-white">{badge}</span>}
      <svg width={128} height={96} className="keep-light rounded-sm bg-white shadow-[0_0_0_1px_#dde3ea]">
        {t && <GraphView graph={graph} table={t} results={results} nested={{ x: 3, y: 3, width: 122, height: 90 }} idSuffix="-pick" />}
      </svg>
      <span className="mt-1 w-[128px] truncate text-center text-[#37474f]" title={graph.name}>
        {graph.name}
      </span>
      {note && <span className="w-[128px] truncate text-center text-[10px] text-[#a0662b]">{note}</span>}
    </button>
  );
}

/** Choose which graphs go on a new (or existing) layout. */
export function LayoutGraphsDialog({ layoutId, preselect }: { layoutId?: string; preselect: string[] }) {
  const project = useStore((s) => s.project);
  const close = () => useStore.getState().setDialog(null);
  const [picked, setPicked] = React.useState<string[]>(preselect);
  const [target, setTarget] = React.useState<string>(layoutId ?? "__new");
  const [arrange, setArrange] = React.useState(true);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const onLayout = project.layouts.find((l) => l.id === target);
  return (
    <Modal
      title={target === "__new" ? "New layout — choose graphs" : `Add graphs to “${onLayout?.name}”`}
      onClose={close}
      width={720}
      footer={
        <>
          <span className="mr-auto self-center text-[11.5px] text-[#607d8b]">{picked.length ? `${picked.length} graph${picked.length > 1 ? "s" : ""} selected (placed in the order you clicked)` : "No graphs selected — an empty page will be created"}</span>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={target !== "__new" && !picked.length}
            onClick={() => {
              close();
              createLayoutWith(picked, target === "__new" ? undefined : target, arrange);
            }}
          >
            {target === "__new" ? "Create layout" : "Add to layout"}
          </button>
        </>
      }
    >
      <div className="p-4 text-[12px]">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className="text-[#3b4a5c]">Put graphs on</span>
          <Select value={target} onChange={setTarget} options={[{ value: "__new", label: "A new layout page" }, ...project.layouts.map((l) => ({ value: l.id, label: l.name }))]} width={200} />
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={arrange} onChange={(e) => setArrange(e.target.checked)} /> Arrange all panels in a grid
          </label>
          <span className="ml-auto flex gap-2">
            <button className="text-[11.5px] text-[#1a73e8] hover:underline" onClick={() => setPicked(project.graphs.map((g) => g.id))}>
              Select all
            </button>
            <button className="text-[11.5px] text-[#1a73e8] hover:underline" onClick={() => setPicked([])}>
              None
            </button>
          </span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {project.graphs.map((g) => (
            <GraphTile key={g.id} graph={g} checked={picked.includes(g.id)} onToggle={() => toggle(g.id)} badge={picked.includes(g.id) ? String(picked.indexOf(g.id) + 1) : undefined} />
          ))}
        </div>
      </div>
    </Modal>
  );
}

/** Copy formatting from one graph to several others. */
export function UniformDialog({ graphIds, sourceId }: { graphIds: string[]; sourceId: string }) {
  const project = useStore((s) => s.project);
  const close = () => useStore.getState().setDialog(null);
  const [src, setSrc] = React.useState(sourceId);
  const [targets, setTargets] = React.useState<string[]>(graphIds.filter((x) => x !== sourceId));
  const [parts, setParts] = React.useState<UniformPart[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem("finch.uniformParts") ?? "null");
      if (Array.isArray(v)) return v;
    } catch {
      /* ignore */
    }
    return UNIFORM_PARTS.filter((p) => p.def).map((p) => p.id);
  });
  const others = project.graphs.filter((g) => g.id !== src);
  const srcKind = project.graphs.find((g) => g.id === src)?.kind;
  const compatible = (g: GraphSpec) => !!srcKind && formatCompatible(srcKind, g.kind);
  const toggleT = (id: string) => setTargets((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const setAll = (v: boolean) => setParts(v ? UNIFORM_PARTS.map((p) => p.id) : []);
  return (
    <Modal
      title="Make graphs uniform"
      onClose={close}
      width={760}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!targets.length || !parts.length}
            onClick={() => {
              localStorage.setItem("finch.uniformParts", JSON.stringify(parts));
              close();
              makeUniform(src, targets, parts);
            }}
          >
            Apply to {targets.length} graph{targets.length === 1 ? "" : "s"}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-[250px_1fr] gap-4 p-4 text-[12px]">
        <div>
          <div className="mb-1 font-semibold text-[#22385a]">Copy formatting from</div>
          <Select
            value={src}
            onChange={(v) => {
              setSrc(v);
              setTargets((t) => t.filter((x) => x !== v));
            }}
            options={project.graphs.map((g) => ({ value: g.id, label: g.name }))}
            width="100%"
          />
          <div className="mb-1 mt-3 flex items-center font-semibold text-[#22385a]">
            What to make the same
            <button className="ml-auto text-[11px] font-normal text-[#1a73e8] hover:underline" onClick={() => setAll(parts.length < UNIFORM_PARTS.length)}>
              {parts.length < UNIFORM_PARTS.length ? "All" : "None"}
            </button>
          </div>
          {UNIFORM_PARTS.map((p) => (
            <label key={p.id} className="my-1 flex items-start gap-2" title={p.hint}>
              <input type="checkbox" className="mt-[2px]" checked={parts.includes(p.id)} onChange={(e) => setParts((x) => (e.target.checked ? [...x, p.id] : x.filter((y) => y !== p.id)))} />
              <span>
                {p.label}
                <span className="block text-[10.5px] leading-tight text-[#8a97a6]">{p.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <div>
          <div className="mb-1 flex items-center font-semibold text-[#22385a]">
            Apply to
            <span className="ml-auto flex gap-2 font-normal">
              <button className="text-[11px] text-[#1a73e8] hover:underline" onClick={() => setTargets(others.filter(compatible).map((g) => g.id))} title="Graphs of a similar type (e.g. all graphs with groups on the X axis)">
                Similar graphs
              </button>
              <button className="text-[11px] text-[#1a73e8] hover:underline" onClick={() => setTargets(others.map((g) => g.id))}>
                All graphs
              </button>
              <button className="text-[11px] text-[#1a73e8] hover:underline" onClick={() => setTargets([])}>
                None
              </button>
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {others.map((g) => (
              <GraphTile key={g.id} graph={g} checked={targets.includes(g.id)} onToggle={() => toggleT(g.id)} note={compatible(g) ? undefined : "Different type: some settings may not fit"} />
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Several analyses of the graph's table compare the same groups (say a t test and a one-way ANOVA):
 * choose which results sheet the significance brackets show, rather than mixing their P values.
 */
export function PSourceDialog({ graphId, onlySignificant }: { graphId: string; onlySignificant: boolean }) {
  const project = useStore((s) => s.project);
  const close = () => useStore.getState().setDialog(null);
  const g = project.graphs.find((x) => x.id === graphId);
  const sources = React.useMemo(() => (g ? bracketSources(project, g.tableId) : []), [project, g]);
  const [pick, setPick] = React.useState(() => sources.find((s) => s.analysis.id === g?.pSourceId)?.analysis.id ?? sources[0]?.analysis.id ?? "");
  if (!g) return null;
  return (
    <Modal
      title="Which results should the brackets show?"
      onClose={close}
      width={520}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!pick}
            onClick={() => {
              close();
              addPValueBrackets(graphId, onlySignificant, pick);
            }}
          >
            Add brackets
          </button>
        </>
      }
    >
      <div className="p-4 text-[12px]">
        <p className="mb-3 text-[#3b4a5c]">
          {sources.length} results sheets compare the groups in this graph, and their P values differ because each test asks a different question. Choose the one the brackets should show. You can change it later under Annotate ▸ Significance brackets.
        </p>
        <div role="radiogroup" aria-label="Results sheet" className="divide-y divide-[#eef1f5] rounded border border-sp-border">
          {sources.map(({ analysis, result }) => {
            const sig = result.brackets.filter((b) => b.p < 0.05).length;
            return (
              <label key={analysis.id} className="flex cursor-default items-start gap-2 px-3 py-2 hover:bg-[#f5f8fb]">
                <input type="radio" name="psource" className="mt-0.5" checked={pick === analysis.id} onChange={() => setPick(analysis.id)} />
                <span>
                  <span className="font-medium text-[#22303f]">{analysis.name}</span>
                  <span className="block text-[11px] text-[#7a8796]">
                    {analysisInfo(analysis.type)?.label ?? analysis.type} · {result.brackets.length} comparison{result.brackets.length === 1 ? "" : "s"}, {sig} with P &lt; 0.05
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

/** New graph: choose the data table (and the type of graph), with a preview. */
export function NewGraphDialog({ tableId }: { tableId?: string }) {
  const project = useStore((s) => s.project);
  const close = () => useStore.getState().setDialog(null);
  const [tid, setTid] = React.useState(() => (project.tables.some((t) => t.id === tableId) ? tableId! : project.tables[0]?.id ?? ""));
  const t = project.tables.find((x) => x.id === tid);
  const kinds = React.useMemo(() => (t ? allowedGraphKinds(t.kind, t.entryMode !== "replicates") : []), [t]);
  const [kind, setKind] = React.useState<GraphKind | "">("");
  const k: GraphKind | undefined = t ? (kinds.some((x) => x.id === kind) ? (kind as GraphKind) : defaultGraphKind(t.kind)) : undefined;
  const preview = React.useMemo(() => (t && k ? newGraph(t, k) : null), [t, k]);
  const results = React.useMemo(() => (t ? resultsForTable(project, t.id) : []), [project, t]);
  const create = () => {
    if (!t) return;
    close();
    addGraphFor(t.id, k);
  };
  return (
    <Modal
      title="New graph"
      onClose={close}
      width={760}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!t} onClick={create}>
            Create graph
          </button>
        </>
      }
    >
      <div className="flex gap-4 p-4 text-[12px]">
        <div className="w-[230px] shrink-0">
          <div className="mb-1 font-semibold text-[#23405f]">Data table</div>
          <div role="radiogroup" aria-label="Data table" className="max-h-[340px] divide-y divide-[#eef1f5] overflow-auto rounded border border-sp-border">
            {project.tables.map((x) => (
              <label key={x.id} className="flex cursor-default items-start gap-2 px-2.5 py-1.5 hover:bg-[#f5f8fb]">
                <input type="radio" name="newgraph-table" className="mt-0.5" checked={tid === x.id} onChange={() => setTid(x.id)} />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-[#22303f]" title={x.name}>
                    {x.name}
                  </span>
                  <span className="text-[10.5px] text-[#7a8796]">
                    {TABLE_KIND_LABEL[x.kind]} · {project.graphs.filter((g) => g.tableId === x.id).length} graph(s)
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div className="w-[220px] shrink-0">
          <div className="mb-1 font-semibold text-[#23405f]">Type of graph</div>
          <div role="radiogroup" aria-label="Type of graph" className="max-h-[340px] divide-y divide-[#eef1f5] overflow-auto rounded border border-sp-border">
            {kinds.map((x) => (
              <label key={x.id} className="flex cursor-default items-start gap-2 px-2.5 py-1.5 hover:bg-[#f5f8fb]">
                <input type="radio" name="newgraph-kind" className="mt-0.5" checked={k === x.id} onChange={() => setKind(x.id)} />
                <span className="text-[#22303f]">{x.label}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 font-semibold text-[#23405f]">Preview</div>
          <div className="keep-light rounded border border-sp-border bg-white p-1 [&>svg]:h-auto [&>svg]:max-h-[320px] [&>svg]:w-full">
            {t && preview && <GraphView graph={preview} table={t} results={results} idSuffix="-newgraph" />}
          </div>
        </div>
      </div>
    </Modal>
  );
}
