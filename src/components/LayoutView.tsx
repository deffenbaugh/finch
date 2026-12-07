import React from "react";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  BringToFront,
  Copy,
  SendToBack,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { uid } from "../lib/ids";
import { autoArrangeLayout } from "../lib/actions";
import { useStore } from "../store/project";
import type { LayoutPanel, LayoutSpec } from "../types";
import { LayoutPage, pageSize } from "./LayoutPage";
import { letter } from "../lib/factory";

const SNAP = 6; // points

interface Guide {
  axis: "x" | "y";
  pos: number;
}

/** Snap a rectangle's edges/centre to candidate lines; returns the adjusted position and active guides. */
function snap(rect: { x: number; y: number; w: number; h: number }, others: LayoutPanel[], page: { w: number; h: number }, mode: "move" | "resize") {
  const margin = 36;
  const xs = [margin, page.w / 2, page.w - margin];
  const ys = [margin, page.h / 2, page.h - margin];
  for (const o of others) {
    xs.push(o.x, o.x + o.w, o.x + o.w / 2);
    ys.push(o.y, o.y + o.h, o.y + o.h / 2);
  }
  const guides: Guide[] = [];
  let { x, y, w, h } = rect;
  const best = (vals: number[], cands: number[]) => {
    let bd = SNAP + 1;
    let res: { delta: number; line: number } | null = null;
    for (const v of vals)
      for (const c of cands) {
        const d = Math.abs(v - c);
        if (d < bd) {
          bd = d;
          res = { delta: c - v, line: c };
        }
      }
    return res;
  };
  if (mode === "move") {
    const bx = best([x, x + w / 2, x + w], xs);
    if (bx) {
      x += bx.delta;
      guides.push({ axis: "x", pos: bx.line });
    }
    const by = best([y, y + h / 2, y + h], ys);
    if (by) {
      y += by.delta;
      guides.push({ axis: "y", pos: by.line });
    }
  } else {
    const bx = best([x + w], xs);
    if (bx) {
      w += bx.delta;
      guides.push({ axis: "x", pos: bx.line });
    }
    const by = best([y + h], ys);
    if (by) {
      h += by.delta;
      guides.push({ axis: "y", pos: by.line });
    }
  }
  return { x, y, w: Math.max(40, w), h: Math.max(30, h), guides };
}

export type ArrangeCmd =
  | "align_left"
  | "align_hcenter"
  | "align_right"
  | "align_top"
  | "align_vcenter"
  | "align_bottom"
  | "distribute_h"
  | "distribute_v"
  | "same_size"
  | "center_page"
  | "bring_front"
  | "send_back"
  | "duplicate";

/** Align / distribute / reorder panels. With one panel, alignment is relative to the page margins. */
function arrange(l: LayoutSpec, ids: string[], cmd: ArrangeCmd, page: { w: number; h: number }) {
  const sel = l.panels.filter((p) => ids.includes(p.id));
  if (!sel.length) return;
  const m = 36;
  const single = sel.length === 1;
  const left = single ? m : Math.min(...sel.map((p) => p.x));
  const right = single ? page.w - m : Math.max(...sel.map((p) => p.x + p.w));
  const top = single ? m : Math.min(...sel.map((p) => p.y));
  const bottom = single ? page.h - m : Math.max(...sel.map((p) => p.y + p.h));
  const r = (v: number) => Math.round(v * 10) / 10;
  switch (cmd) {
    case "align_left":
      sel.forEach((p) => (p.x = r(left)));
      break;
    case "align_right":
      sel.forEach((p) => (p.x = r(right - p.w)));
      break;
    case "align_hcenter":
      sel.forEach((p) => (p.x = r((left + right) / 2 - p.w / 2)));
      break;
    case "align_top":
      sel.forEach((p) => (p.y = r(top)));
      break;
    case "align_bottom":
      sel.forEach((p) => (p.y = r(bottom - p.h)));
      break;
    case "align_vcenter":
      sel.forEach((p) => (p.y = r((top + bottom) / 2 - p.h / 2)));
      break;
    case "center_page": {
      const gx = Math.min(...sel.map((p) => p.x));
      const gy = Math.min(...sel.map((p) => p.y));
      const gw = Math.max(...sel.map((p) => p.x + p.w)) - gx;
      const gh = Math.max(...sel.map((p) => p.y + p.h)) - gy;
      const dx = (page.w - gw) / 2 - gx;
      const dy = (page.h - gh) / 2 - gy;
      sel.forEach((p) => ((p.x = r(p.x + dx)), (p.y = r(p.y + dy))));
      break;
    }
    case "distribute_h":
    case "distribute_v": {
      if (sel.length < 3) break;
      const h = cmd === "distribute_h";
      const sorted = [...sel].sort((a, b) => (h ? a.x - b.x : a.y - b.y));
      const start = h ? sorted[0].x : sorted[0].y;
      const last = sorted[sorted.length - 1];
      const end = h ? last.x + last.w : last.y + last.h;
      const total = sorted.reduce((s, p) => s + (h ? p.w : p.h), 0);
      const gap = (end - start - total) / (sorted.length - 1);
      let pos = start;
      sorted.forEach((p) => {
        if (h) p.x = r(pos);
        else p.y = r(pos);
        pos += (h ? p.w : p.h) + gap;
      });
      break;
    }
    case "same_size": {
      const ref = sel[0];
      sel.forEach((p) => ((p.w = ref.w), (p.h = ref.h)));
      break;
    }
    case "bring_front":
      l.panels = [...l.panels.filter((p) => !ids.includes(p.id)), ...sel];
      break;
    case "send_back":
      l.panels = [...sel, ...l.panels.filter((p) => !ids.includes(p.id))];
      break;
    case "duplicate":
      sel.forEach((p) => l.panels.push({ ...p, id: uid("pn"), x: p.x + 18, y: p.y + 18 }));
      break;
  }
}

export function LayoutView({ layout, selectedPanel, onSelectPanel }: { layout: LayoutSpec; selectedPanel: string | null; onSelectPanel: (id: string | null) => void }) {
  const project = useStore((s) => s.project);
  const apply = useStore((s) => s.apply);
  const page = pageSize(layout);
  const [zoom, setZoom] = React.useState(1);
  const [guides, setGuides] = React.useState<Guide[]>([]);
  /** Additional selected panels (shift/⌘-click), besides the primary selectedPanel. */
  const [extra, setExtra] = React.useState<string[]>([]);
  const selectedIds = [...(selectedPanel ? [selectedPanel] : []), ...extra.filter((id) => id !== selectedPanel && layout.panels.some((p) => p.id === id))];

  const runArrange = (cmd: ArrangeCmd) => apply((d) => arrange(d.layouts.find((l) => l.id === layout.id)!, selectedIds, cmd, page));

  React.useEffect(() => {
    const h = (e: Event) => {
      const c = (e as CustomEvent<string>).detail;
      if (c === "zoomIn") setZoom((z) => Math.min(2.5, z + 0.1));
      else if (c === "zoomOut") setZoom((z) => Math.max(0.4, z - 0.1));
      else if (c === "zoomActual") setZoom(1);
      else if (c === "select_all_panels") {
        onSelectPanel(layout.panels[0]?.id ?? null);
        setExtra(layout.panels.slice(1).map((p) => p.id));
      } else if (c === "auto_arrange") autoArrangeLayout(layout.id);
      else if (c.startsWith("align_") || c.startsWith("distribute_") || ["same_size", "center_page", "bring_front", "send_back", "duplicate"].includes(c)) {
        if (!selectedIds.length) return window.dispatchEvent(new CustomEvent("op-toast", { detail: "Select one or more graphs on the layout first (⇧-click to select several)." }));
        runArrange(c as ArrangeCmd);
      }
    };
    const key = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      if (!selectedIds.length) return;
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) {
        e.preventDefault();
        apply((dr) => dr.layouts.find((l) => l.id === layout.id)!.panels.forEach((p) => selectedIds.includes(p.id) && ((p.x += d[0]), (p.y += d[1]))), `nudge-${layout.id}`);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        apply((dr) => {
          const l = dr.layouts.find((x) => x.id === layout.id)!;
          l.panels = l.panels.filter((p) => !selectedIds.includes(p.id));
        });
        onSelectPanel(null);
        setExtra([]);
      }
    };
    window.addEventListener("sp-command", h);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("sp-command", h);
      window.removeEventListener("keydown", key);
    };
  });

  const startDrag = (e: React.PointerEvent, pn: LayoutPanel, mode: "move" | "resize") => {
    e.preventDefault();
    e.stopPropagation();
    if (mode === "move" && (e.shiftKey || e.metaKey)) {
      // toggle membership of the multi-selection
      if (selectedIds.includes(pn.id)) {
        const rest = selectedIds.filter((id) => id !== pn.id);
        onSelectPanel(rest[0] ?? null);
        setExtra(rest.slice(1));
      } else {
        if (!selectedPanel) onSelectPanel(pn.id);
        else setExtra([...extra, pn.id]);
      }
      return;
    }
    const group = mode === "move" && selectedIds.includes(pn.id) ? selectedIds : [pn.id];
    if (!selectedIds.includes(pn.id)) {
      onSelectPanel(pn.id);
      setExtra([]);
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const start = { ...pn };
    const starts = new Map(layout.panels.filter((p) => group.includes(p.id)).map((p) => [p.id, { x: p.x, y: p.y }]));
    const others = layout.panels.filter((p) => !group.includes(p.id));
    const key = `layout-drag-${pn.id}-${Date.now()}`;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / zoom;
      const dy = (ev.clientY - sy) / zoom;
      const raw = mode === "move" ? { x: start.x + dx, y: start.y + dy, w: start.w, h: start.h } : { x: start.x, y: start.y, w: start.w + dx, h: start.h + dy };
      const r = ev.altKey ? { ...raw, guides: [] } : snap(raw, others, page, mode);
      setGuides(r.guides);
      apply((d) => {
        const panels = d.layouts.find((l) => l.id === layout.id)!.panels;
        if (mode === "move") {
          const ddx = r.x - start.x;
          const ddy = r.y - start.y;
          panels.forEach((q) => {
            const s0 = starts.get(q.id);
            if (s0) Object.assign(q, { x: Math.round((s0.x + ddx) * 10) / 10, y: Math.round((s0.y + ddy) * 10) / 10 });
          });
        } else {
          const p = panels.find((q) => q.id === pn.id)!;
          Object.assign(p, { w: Math.round(r.w * 10) / 10, h: Math.round(r.h * 10) / 10 });
        }
      }, key);
    };
    const up = () => {
      setGuides([]);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-sp-border bg-[#f5f8fb] px-3 py-1.5 text-[12px]">
        <span className="font-semibold text-[#1d3557]">{layout.name}</span>
        <span className="text-[#7a8796]">
          · {layout.page === "letter" ? "US Letter" : "A4"} {layout.orientation} · {layout.panels.length} panel{layout.panels.length === 1 ? "" : "s"} · ⇧-click to select several · hold ⌥ to disable snapping
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          {(
            [
              ["align_left", AlignStartVertical, "Align left edges"],
              ["align_hcenter", AlignCenterVertical, "Align horizontal centers"],
              ["align_right", AlignEndVertical, "Align right edges"],
              ["align_top", AlignStartHorizontal, "Align top edges"],
              ["align_vcenter", AlignCenterHorizontal, "Align vertical centers"],
              ["align_bottom", AlignEndHorizontal, "Align bottom edges"],
              ["distribute_h", AlignHorizontalDistributeCenter, "Distribute horizontally (3+ graphs)"],
              ["distribute_v", AlignVerticalDistributeCenter, "Distribute vertically (3+ graphs)"],
              ["bring_front", BringToFront, "Bring to front"],
              ["send_back", SendToBack, "Send to back"],
              ["duplicate", Copy, "Duplicate selected graphs"],
            ] as const
          ).map(([cmd, Icon, title]) => (
            <button key={cmd} className="rounded p-1 hover:bg-[#dbe6f3] disabled:opacity-30" disabled={!selectedIds.length} title={`${title}${selectedIds.length === 1 && cmd.startsWith("align") ? " (to page margin)" : ""}`} onClick={() => runArrange(cmd)}>
              <Icon size={15} />
            </button>
          ))}
          <div className="mx-1 h-4 w-px bg-[#c9d3df]" />
          <button className="rounded p-1 hover:bg-[#dbe6f3]" onClick={() => setZoom((z) => Math.max(0.4, z - 0.1))}>
            <ZoomOut size={15} />
          </button>
          <span className="w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <button className="rounded p-1 hover:bg-[#dbe6f3]" onClick={() => setZoom((z) => Math.min(2.5, z + 0.1))}>
            <ZoomIn size={15} />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-auto bg-[#cfd6df] p-8" onPointerDown={() => (onSelectPanel(null), setExtra([]))}>
        <div className="keep-light relative mx-auto bg-white shadow-[0_3px_16px_rgba(0,0,0,0.25)]" style={{ width: page.w * zoom, height: page.h * zoom }}>
          <LayoutPage layout={layout} project={project} />
          {layout.panels.map((pn, i) => {
            const sel = selectedIds.includes(pn.id);
            return (
              <div
                key={pn.id}
                className={`absolute ${sel ? "outline outline-2 outline-[#2f6fbd]" : "outline-dashed outline-1 outline-transparent hover:outline-[#8fb0d8]"}`}
                style={{ left: pn.x * zoom, top: pn.y * zoom, width: pn.w * zoom, height: pn.h * zoom, cursor: "move" }}
                onPointerDown={(e) => startDrag(e, pn, "move")}
                title={`${letter(i)}: ${project.graphs.find((g) => g.id === pn.graphId)?.name ?? ""}`}
              >
                {pn.id === selectedPanel && (
                  <div
                    className="absolute -bottom-1.5 -right-1.5 h-3 w-3 rounded-sm border border-white bg-[#2f6fbd]"
                    style={{ cursor: "nwse-resize" }}
                    onPointerDown={(e) => startDrag(e, pn, "resize")}
                  />
                )}
              </div>
            );
          })}
          {guides.map((g, i) =>
            g.axis === "x" ? (
              <div key={i} className="pointer-events-none absolute top-0 h-full w-px bg-[#e5398c]" style={{ left: g.pos * zoom }} />
            ) : (
              <div key={i} className="pointer-events-none absolute left-0 h-px w-full bg-[#e5398c]" style={{ top: g.pos * zoom }} />
            ),
          )}
          {layout.panels.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-[#8a97a6]">Use “Add a graph” in the inspector to place graphs on this page.</div>
          )}
        </div>
      </div>
    </div>
  );
}
