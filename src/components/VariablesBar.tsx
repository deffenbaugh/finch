/**
 * Variables bar above a graph of a Multiple-variables table: drag a variable onto "Y" or "Group by" (or click
 * one to graph it) and the graph changes at once, without reshaping the data.
 */
import React from "react";
import { GripVertical, X } from "lucide-react";
import type { DataTable, GraphSpec } from "../types";
import { graphEveryVariable, setGraphVars } from "../lib/actions";
import { groupVarName, VAR_GRAPH_KINDS } from "../lib/graphVars";
import { Select } from "./common";

type Slot = "y" | "group";

export function VariablesBar({ graph, table }: { graph: GraphSpec; table: DataTable }) {
  const [drag, setDrag] = React.useState<{ ds: number; x: number; y: number; over: Slot | null } | null>(null);
  if (table.kind !== "multivar" || !VAR_GRAPH_KINDS.has(graph.kind)) return null;
  const v = graph.vars;
  const hasRowTitles = table.rowTitles.some((r) => r.trim());
  const put = (slot: Slot, ds: number | "rows" | undefined) => {
    if (slot === "y") {
      if (typeof ds !== "number") return;
      setGraphVars(graph.id, { y: ds, ...(v?.group !== undefined && v.group !== ds ? { group: v.group } : {}) });
    } else if (v) setGraphVars(graph.id, { y: v.y, ...(ds !== undefined && ds !== v.y ? { group: ds } : {}) });
    else if (typeof ds === "number") {
      // grouping first: graph the first other variable
      const y = table.datasets.findIndex((_, i) => i !== ds);
      if (y >= 0) setGraphVars(graph.id, { y, group: ds });
    } else if (ds === "rows") setGraphVars(graph.id, { y: 0, group: "rows" });
  };
  const slotAt = (x: number, y: number): Slot | null => {
    const el = document.elementFromPoint(x, y)?.closest("[data-var-slot]") as HTMLElement | null;
    return (el?.dataset.varSlot as Slot | undefined) ?? null;
  };
  const startDrag = (e: React.PointerEvent, ds: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      setDrag({ ds, x: ev.clientX, y: ev.clientY, over: slotAt(ev.clientX, ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      if (!moved) return put("y", ds); // a click graphs that variable
      const slot = slotAt(ev.clientX, ev.clientY);
      if (slot) put(slot, ds);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  const slotCls = (slot: Slot) =>
    `flex min-h-[24px] min-w-[120px] items-center gap-1 rounded border px-1.5 ${drag?.over === slot ? "border-[#1a73e8] bg-[#e3eefb]" : drag ? "border-dashed border-[#7aa7d9] bg-white" : "border-[#c5d3e3] bg-white"}`;
  const groupOpts = [
    { value: "none", label: "(no groups)" },
    ...(hasRowTitles ? [{ value: "rows", label: "Row titles" }] : []),
    ...table.datasets.map((d, i) => ({ value: String(i), label: d.title || `Variable ${i + 1}` })).filter((o) => Number(o.value) !== v?.y),
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-sp-border bg-[#f3f6fa] px-3 py-1.5 text-[11.5px]" role="toolbar" aria-label="Variables to graph">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <span className="mr-1 font-semibold text-[#23405f]">Variables</span>
        {table.datasets.map((d, i) => (
          <button
            key={d.id}
            className={`flex items-center gap-0.5 rounded-full border px-2 py-0.5 ${v?.y === i ? "border-[#1a73e8] bg-[#e3eefb] text-[#0b3d75]" : v?.group === i ? "border-[#9a6bd1] bg-[#f1e9fb] text-[#4b2a78]" : "border-[#c5d3e3] bg-white text-[#22303f] hover:border-[#7aa7d9]"}`}
            style={{ cursor: "grab" }}
            onPointerDown={(e) => startDrag(e, i)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), put("y", i))}
            title={`Click to graph ${d.title}; drag onto “Group by” to split the groups by it`}
          >
            <GripVertical size={10} className="text-[#8a97a6]" />
            {d.title || `Variable ${i + 1}`}
          </button>
        ))}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <span className="text-[#3b4a5c]">Y</span>
        <div data-var-slot="y" className={slotCls("y")}>
          <Select label="Y variable" value={v ? String(v.y) : "all"} onChange={(x) => (x === "all" ? setGraphVars(graph.id, undefined) : put("y", Number(x)))} options={[{ value: "all", label: "(every variable)" }, ...table.datasets.map((d, i) => ({ value: String(i), label: d.title || `Variable ${i + 1}` }))]} width={150} />
        </div>
        <span className="text-[#3b4a5c]">Group by</span>
        <div data-var-slot="group" className={slotCls("group")}>
          <Select
            label="Group by"
            value={v?.group === undefined ? "none" : String(v.group)}
            onChange={(x) => put("group", x === "none" ? undefined : x === "rows" ? "rows" : Number(x))}
            options={groupOpts}
            width={150}
          />
          {v?.group !== undefined && (
            <button className="rounded p-0.5 text-[#8a97a6] hover:text-red-600" onClick={() => put("group", undefined)} title={`Stop grouping by ${groupVarName(table, v.group)}`} aria-label="Stop grouping">
              <X size={12} />
            </button>
          )}
        </div>
        <button className="btn h-[24px] !px-2" disabled={!v} onClick={() => graphEveryVariable(graph.id)} title="Make one graph like this for every other variable, with the same groups and formatting">
          A graph for every variable
        </button>
      </div>
      {drag && (
        <div className="pointer-events-none fixed z-[1000] rounded-full border border-[#1a73e8] bg-white px-2 py-0.5 text-[11.5px] shadow" style={{ left: drag.x + 8, top: drag.y + 8 }}>
          {table.datasets[drag.ds]?.title}
        </div>
      )}
    </div>
  );
}
