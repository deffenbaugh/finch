import React from "react";
import { create } from "zustand";
import { GripHorizontal, X, ZoomIn, ZoomOut } from "lucide-react";
import { useStore, findTable } from "../store/project";
import type { GraphSpec, ShapeKind } from "../types";
import { GraphView, type ElementRef } from "../graph/GraphView";
import { resultsForTable } from "../lib/actions";
import { graphTable } from "../lib/graphVars";
import { VariablesBar } from "./VariablesBar";
import { letter } from "../lib/factory";
import { resolveStyle } from "../lib/styles";
import { colorConflicts, VISION_MODES, type VisionMode } from "../graph/colorVision";
import { isModalOpen, isTextTarget } from "./common";
import { partLabel } from "../graph/parts";
import { AnnotationPanel, AxisPanel, BracketStylePanel, DatasetPanel, FramePanel, LegendPanel, PartPanel, PartsSection, ShapePanel, SurvivalPanel, TitlePanel, useGraphEdit } from "./FormatPanels";

/** Currently selected graph element (shared by the editor, dialog and menus). */
export const useGraphSelection = create<{
  graphId: string | null;
  ref: ElementRef | null;
  focusKey: number;
  /** Active drawing tool (Draw group in the toolbar). */
  drawTool: ShapeKind | null;
  set: (graphId: string | null, ref: ElementRef | null, focus?: boolean) => void;
  setDrawTool: (t: ShapeKind | null) => void;
}>((set) => ({
  graphId: null,
  ref: null,
  focusKey: 0,
  drawTool: null,
  set: (graphId, ref, focus = false) => set((s) => ({ graphId, ref, focusKey: focus ? s.focusKey + 1 : s.focusKey })),
  setDrawTool: (t) => set({ drawTool: t }),
}));

function refTitle(ref: ElementRef, graph: GraphSpec, dsTitle: (i: number) => string): string {
  switch (ref.type) {
    case "dataset": {
      const part = { symbols: "Symbols", bar: graph.kind === "box" ? "Box" : graph.kind === "violin" ? "Violin" : "Bars", error: "Error bars", line: "Line", fit: "Fitted curve", band: "Confidence band", center: "Center line" }[ref.part];
      return `Format ${part} — ${dsTitle(ref.ds)}`;
    }
    case "axis":
      return ref.axis === "y2" ? "Format right Y axis" : `Format ${ref.axis.toUpperCase()} axis`;
    case "axisTitle":
      return ref.axis === "y2" ? "Right Y axis title" : `${ref.axis.toUpperCase()} axis title`;
    case "title":
      return "Graph title";
    case "legend":
      return "Legend";
    case "bracket":
      return "Significance bracket";
    case "annotation":
      return "Text";
    case "shape": {
      const k = graph.shapes?.find((x) => x.id === ref.id)?.kind;
      return k === "rect" ? "Rectangle" : k === "ellipse" ? "Ellipse" : k === "line" ? "Line" : "Arrow";
    }
    case "part":
      return partLabel(ref.part, graph.kind);
    case "plot":
      return "Format graph";
  }
}

/** Floating, non-modal format dialog for the clicked element. Changes apply live. */
function ElementDialog({ graph, sel, focusKey, onClose, dsTitle }: { graph: GraphSpec; sel: ElementRef; focusKey: number; onClose: () => void; dsTitle: (i: number) => string }) {
  const project = useStore((s) => s.project);
  const t = graphTable(graph, findTable(project, graph.tableId)!);
  const setSel = useGraphSelection((s) => s.set);
  const [pos, setPos] = React.useState<{ right: number; top: number }>({ right: 16, top: 12 });
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const p0 = pos;
    const mv = (ev: PointerEvent) => setPos({ right: Math.max(0, p0.right - (ev.clientX - x0)), top: Math.max(0, p0.top + (ev.clientY - y0)) });
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  let body: React.ReactNode = null;
  switch (sel.type) {
    case "dataset":
      body = <DatasetPanel key={`${sel.ds}-${sel.part}`} graph={graph} table={t} ds={sel.ds} part={sel.part} onDsChange={(ds) => setSel(graph.id, { ...sel, ds })} />;
      break;
    case "axis":
      body = <AxisPanel key={sel.axis} graph={graph} which={sel.axis} />;
      break;
    case "axisTitle":
      body = <AxisPanel key={`${sel.axis}-t-${focusKey}`} graph={graph} which={sel.axis} focusTitle />;
      break;
    case "title":
      body = <TitlePanel key={focusKey} graph={graph} autoFocus />;
      break;
    case "legend":
      body = <LegendPanel graph={graph} />;
      break;
    case "bracket":
      body = <BracketStylePanel key={sel.id} graph={graph} bracketId={sel.id} />;
      break;
    case "annotation":
      body = <AnnotationPanel key={`${sel.id}-${focusKey}`} graph={graph} id={sel.id} autoFocus />;
      break;
    case "shape":
      body = <ShapePanel key={sel.id} graph={graph} id={sel.id} />;
      break;
    case "part":
      body = <PartPanel key={sel.part} graph={graph} id={sel.part} />;
      break;
    case "plot":
      body = (
        <>
          <TitlePanel graph={graph} />
          {graph.kind === "km" && <SurvivalPanel graph={graph} />}
          <PartsSection graph={graph} />
          <FramePanel graph={graph} />
        </>
      );
      break;
  }
  return (
    <div
      className="absolute z-30 flex max-h-[calc(100%-24px)] w-[310px] flex-col overflow-hidden rounded-lg border border-[#a9b8c9] bg-white shadow-[0_8px_28px_rgba(0,0,0,0.25)]"
      style={{ right: pos.right, top: pos.top }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex cursor-move items-center gap-1 border-b border-sp-border bg-gradient-to-b from-[#f7f9fc] to-[#e8eef6] px-2 py-1.5" onPointerDown={drag}>
        <GripHorizontal size={13} className="text-[#8a97a6]" />
        <div className="flex-1 truncate text-[12px] font-semibold text-[#1d3557]">{refTitle(sel, graph, dsTitle)}</div>
        <button className="rounded p-0.5 hover:bg-black/5" onPointerDown={(e) => e.stopPropagation()} onClick={onClose} title="Close (Esc)" aria-label="Close">
          <X size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
    </div>
  );
}

export function GraphEditor({ graph }: { graph: GraphSpec }) {
  const project = useStore((s) => s.project);
  const apply = useStore((s) => s.apply);
  const t = findTable(project, graph.tableId);
  const [zoom, setZoom] = React.useState(1.5);
  // pinch on a trackpad (or ⌘/Ctrl + scroll wheel) zooms the graph, as on layouts; plain scrolling pans
  const canvasRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    let factor = 1;
    let frame = 0;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      factor *= Math.exp(-e.deltaY * 0.01);
      // one redraw per frame, however many events a pinch sends
      frame ||= requestAnimationFrame(() => {
        const f = factor;
        factor = 1;
        frame = 0;
        setZoom((z) => Math.max(0.5, Math.min(4, Math.round(z * f * 100) / 100)));
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      cancelAnimationFrame(frame);
    };
  }, [!!t]); // the canvas is missing while the graph's table is
  const [ctx, setCtx] = React.useState<{ cx: number; cy: number; px: number; py: number } | null>(null);
  const results = React.useMemo(() => (t ? resultsForTable(project, t.id) : []), [project, t]);
  const selState = useGraphSelection();
  const sel = selState.graphId === graph.id ? selState.ref : null;
  const setSel = (ref: ElementRef | null, focus = false) => selState.set(graph.id, ref, focus);
  const ed = useGraphEdit(graph.id);
  // colour-vision preview (not saved, not exported) and warnings about colours that are hard to tell apart
  const [vision, setVision] = React.useState<VisionMode | null>(null);
  // what the graph draws: for a graph of chosen variables, one data set per group
  const drawnT = React.useMemo(() => (t ? graphTable(graph, t) : undefined), [graph, t]);
  const conflicts = React.useMemo(() => {
    if (!drawnT) return [];
    const grouped = drawnT.kind === "grouped" || graph.kind === "contingencyBar";
    return colorConflicts(drawnT.datasets.map((_, i) => resolveStyle(graph, i, grouped).color));
  }, [graph, drawnT]);
  const conflictText = conflicts
    .slice(0, 4)
    .map((c) => `${drawnT?.datasets[c.a]?.title || letter(c.a)} and ${drawnT?.datasets[c.b]?.title || letter(c.b)} look alike ${c.mode === "normal" ? "even with normal vision" : `with ${c.mode}`} (ΔE ${c.deltaE.toFixed(1)})`)
    .join("\n");

  // Drop selections that no longer exist
  React.useEffect(() => {
    if (!sel) return;
    if (sel.type === "bracket" && !graph.brackets.some((b) => b.id === sel.id)) setSel(null);
    if (sel.type === "annotation" && !(graph.annotations ?? []).some((a) => a.id === sel.id)) setSel(null);
    if (sel.type === "shape" && !(graph.shapes ?? []).some((a) => a.id === sel.id)) setSel(null);
    if (sel.type === "dataset" && drawnT && sel.ds >= drawnT.datasets.length) setSel(null);
  });

  const addText = React.useCallback(() => {
    const id = ed.addAnnotation({ x: graph.format.width / 2, y: 16 + (graph.annotations?.length ?? 0) * 18 });
    selState.set(graph.id, { type: "annotation", id }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.id, graph.format.width, graph.annotations?.length]);

  // Keyboard: Delete removes the selected bracket / text, Esc closes the dialog
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isModalOpen()) return;
      const el = document.activeElement as HTMLElement | null;
      if (isTextTarget(el) || isTextTarget(e.target)) {
        if (e.key === "Escape" && el && el !== document.body) el.blur();
        return;
      }
      if (e.key === "Escape") (setSel(null), selState.setDrawTool(null));
      if ((e.key === "Delete" || e.key === "Backspace") && sel) {
        if (sel.type === "bracket") (e.preventDefault(), ed.removeBracket(sel.id), setSel(null));
        if (sel.type === "annotation") (e.preventDefault(), ed.removeAnnotation(sel.id), setSel(null));
        if (sel.type === "shape") (e.preventDefault(), ed.removeShape(sel.id), setSel(null));
      }
    };
    const onCmd = (e: Event) => {
      const c = (e as CustomEvent<string>).detail;
      if (c === "insertText") addText();
      if (c === "formatGraph") setSel({ type: "plot" });
      if (c === "formatAxes") setSel({ type: "axis", axis: "y" });
      if (c === "formatXAxis") setSel({ type: "axis", axis: "x" });
      if (c === "formatData") setSel({ type: "dataset", ds: 0, part: ["bar", "box", "violin", "contingencyBar", "stacked", "stacked100", "histogram", "pie", "donut", "heatmap"].includes(graph.kind) ? "bar" : graph.kind === "km" ? "line" : "symbols" });
      if (c === "formatLegend") setSel({ type: "legend" });
      if (c === "zoomIn") setZoom((z) => Math.min(4, z + 0.25));
      if (c === "zoomOut") setZoom((z) => Math.max(0.5, z - 0.25));
      if (c === "zoomActual") setZoom(1);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("sp-command", onCmd);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("sp-command", onCmd);
    };
  });

  if (!t) return <div className="p-6 text-sm text-red-700">The data table for this graph was deleted.</div>;
  const shownT = graphTable(graph, t);
  const dsTitle = (i: number) => graph.datasetStyles?.[i]?.legendLabel ?? (shownT !== t ? shownT.datasets[i]?.title ?? "" : `${letter(i)}: ${t.datasets[i]?.title ?? ""}`);
  const gid = graph.id;
  const findG = (d: { graphs: GraphSpec[] }) => d.graphs.find((g) => g.id === gid)!;

  return (
    <div className="flex h-full flex-col">
      <VariablesBar graph={graph} table={t} />
      <div className="relative min-h-0 flex-1">
        <div ref={canvasRef} className="absolute inset-0 overflow-auto bg-[#d9dfe7] p-10" onPointerDown={() => setSel(null)}>
          <div className="keep-light inline-block bg-white shadow-[0_2px_12px_rgba(0,0,0,0.18)]" onPointerDown={(e) => e.stopPropagation()}>
            <GraphView
              graph={graph}
              table={t}
              results={results}
              interactive
              zoom={zoom}
              selected={sel}
              onSelect={(r) => setSel(r)}
              onEditText={(r) => setSel(r, true)}
              onBracketDrag={(id, dy) => apply((d) => void (findG(d).brackets.find((b) => b.id === id)!.dy = dy), `drag-${id}`)}
              onAnnotationMove={(id, x, y) => apply((d) => void Object.assign(findG(d).annotations!.find((a) => a.id === id)!, { x, y }), `anmove-${id}`)}
              onLegendMove={(dx, dy) => apply((d) => void Object.assign(findG(d).format, { legendDx: dx, legendDy: dy }), `legmove-${gid}`)}
              drawTool={selState.drawTool}
              onDrawShape={(kind, x1, y1, x2, y2) => {
                const id = ed.addShape(kind, x1, y1, x2, y2);
                selState.setDrawTool(null);
                setSel({ type: "shape", id });
              }}
              onShapeChange={(id, patch) => apply((d) => void Object.assign(findG(d).shapes!.find((x) => x.id === id)!, patch), `shapemove-${id}`)}
              onResize={(w, h) => apply((d) => void Object.assign(findG(d).format, { width: w, height: h }), `resize-${gid}`)}
              onContextMenu={(cx, cy, px, py) => setCtx({ cx, cy, px, py })}
              vision={vision}
            />
          </div>
        </div>
        {sel && <ElementDialog graph={graph} sel={sel} focusKey={selState.focusKey} onClose={() => setSel(null)} dsTitle={dsTitle} />}
        {ctx && (
          <ContextMenu
            x={ctx.cx}
            y={ctx.cy}
            onClose={() => setCtx(null)}
            items={[
              {
                label: "Add text here",
                onClick: () => {
                  const id = ed.addAnnotation({ x: ctx.px, y: ctx.py, anchor: "start" });
                  selState.set(graph.id, { type: "annotation", id }, true);
                },
              },
              { label: "Draw arrow", onClick: () => selState.setDrawTool("arrow") },
              { label: "Draw line", onClick: () => selState.setDrawTool("line") },
              { label: "Draw rectangle", onClick: () => selState.setDrawTool("rect") },
              { sep: true },
              { label: "Format graph…", onClick: () => setSel({ type: "plot" }) },
              { label: "Format Y axis…", onClick: () => setSel({ type: "axis", axis: "y" }) },
              { label: "Format X axis…", onClick: () => setSel({ type: "axis", axis: "x" }) },
              { label: "Legend…", onClick: () => setSel({ type: "legend" }) },
            ]}
          />
        )}
      </div>
      {/* Status bar */}
      <div className="flex h-[26px] shrink-0 items-center gap-3 whitespace-nowrap border-t border-sp-border bg-[#f5f8fb] px-3 text-[11px] text-[#4f6479]">
        <button className="hover:text-sp-blue hover:underline" onClick={() => useStore.getState().select({ type: "table", id: t.id })} title="Go to the linked data table">
          Data: {t.name}
        </button>
        <span className="tabular-nums">
          {graph.format.width} × {graph.format.height} pt ({(graph.format.width / 72).toFixed(2)} × {(graph.format.height / 72).toFixed(2)} in)
        </span>
        <span className="min-w-0 truncate text-[#7a8796]">
          {selState.drawTool ? "Drag on the graph to draw · Esc to cancel" : sel ? "Editing in the format dialog · Delete removes text, shapes and brackets" : "Click any part of the graph to format it · right-click for more"}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {conflicts.length > 0 && (
            <span className="cursor-help rounded bg-[#fff3cd] px-1.5 text-[#7a5300]" title={`${conflictText}${conflicts.length > 4 ? `\n…and ${conflicts.length - 4} more` : ""}\nGive one of them another color, or a different symbol or pattern.`}>
              ⚠ {conflicts.length} color pair{conflicts.length > 1 ? "s" : ""} hard to tell apart
            </span>
          )}
          <select
            className="rounded border border-[#c5d0dc] bg-white px-1 py-0 text-[11px]"
            value={vision ?? ""}
            onChange={(e) => setVision((e.target.value || null) as VisionMode | null)}
            title="Preview the graph as seen with color blindness or in grayscale (the graph itself is not changed)"
            aria-label="Color vision preview"
          >
            <option value="">Normal vision</option>
            {VISION_MODES.map((m) => (
              <option key={m.value} value={m.value} title={m.hint}>
                {m.label}
              </option>
            ))}
          </select>
          <button className="rounded p-0.5 hover:bg-[#dbe6f3]" onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 4) / 4))} title="Zoom out (⌘-)" aria-label="Zoom out">
            <ZoomOut size={14} />
          </button>
          <input type="range" min={0.5} max={4} step={0.25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-[90px]" title="Zoom" aria-label="Zoom" />
          <button className="rounded p-0.5 hover:bg-[#dbe6f3]" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.25) * 4) / 4))} title="Zoom in (⌘=)" aria-label="Zoom in">
            <ZoomIn size={14} />
          </button>
          <button className="w-11 rounded text-center tabular-nums hover:bg-[#dbe6f3]" onClick={() => setZoom(1)} title="Actual size (⌘0)">
            {Math.round(zoom * 100)}%
          </button>
        </div>
      </div>
    </div>
  );
}

function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: Array<{ label?: string; onClick?: () => void; sep?: boolean }>; onClose: () => void }) {
  React.useEffect(() => {
    const close = () => onClose();
    setTimeout(() => window.addEventListener("mousedown", close), 0);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [onClose]);
  return (
    <div className="fixed z-[900] min-w-[180px] rounded-md border border-[#b7c3d1] bg-white py-1 text-[12px] shadow-xl" style={{ left: Math.min(x, window.innerWidth - 200), top: Math.min(y, window.innerHeight - 260) }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="my-1 border-t border-[#e1e7ee]" />
        ) : (
          <button key={i} className="block w-full px-3 py-1 text-left hover:bg-[#dbe9fb]" onClick={() => (onClose(), it.onClick?.())}>
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
