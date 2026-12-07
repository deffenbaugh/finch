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
import { runAnalysis } from "../lib/analyses";
import { useStore } from "../store/project";
import type { LayoutContent, LayoutPanel, LayoutSpec } from "../types";
import { LayoutPage, pageCount, pageSize, panelLetters, setShownLayoutPage } from "./LayoutPage";
import { addLayoutContent, addLayoutPage, arrangeLayoutPages, movePanelsToPage, newContent, removeLayoutPage, updatePanelContent } from "../lib/dataActions";
import { openExportDialog } from "./DataIoHost";
import { confirmAsk } from "../lib/actions";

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

/** True for elements that take text input (inputs, text areas, selects, editable content). */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el !== "object" || !("tagName" in el)) return false;
  const tag = String(el.tagName).toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable || el.getAttribute?.("contenteditable") === "true";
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
  const nPages = pageCount(layout);
  const [pageState, setPage] = React.useState(0);
  const page0 = Math.min(pageState, nPages - 1);
  React.useEffect(() => setShownLayoutPage(layout.id, page0), [layout.id, page0]);
  const onPage = layout.panels.filter((p) => (p.page ?? 0) === page0);
  const letters = panelLetters(layout);
  const [editingText, setEditingText] = React.useState<string | null>(null);
  const selectedIds = [...(selectedPanel ? [selectedPanel] : []), ...extra.filter((id) => id !== selectedPanel && onPage.some((p) => p.id === id))].filter((id) => onPage.some((p) => p.id === id));

  const runArrange = (cmd: ArrangeCmd) => apply((d) => arrange(d.layouts.find((l) => l.id === layout.id)!, selectedIds, cmd, page));
  const selPanel = layout.panels.find((p) => p.id === selectedPanel);
  const selContent = selPanel?.content;
  const setContent = (patch: Partial<LayoutContent>) => selPanel && updatePanelContent(layout.id, selPanel.id, patch);
  const addContent = (c: LayoutContent) => {
    const id = addLayoutContent(layout.id, page0, c);
    onSelectPanel(id);
    setExtra([]);
  };
  const tables = project.tables;
  const analyses = project.analyses;

  React.useEffect(() => {
    const h = (e: Event) => {
      const c = (e as CustomEvent<string>).detail;
      if (c === "zoomIn") setZoom((z) => Math.min(2.5, z + 0.1));
      else if (c === "zoomOut") setZoom((z) => Math.max(0.4, z - 0.1));
      else if (c === "zoomActual") setZoom(1);
      else if (c === "select_all_panels") {
        onSelectPanel(onPage[0]?.id ?? null);
        setExtra(onPage.slice(1).map((p) => p.id));
      } else if (c === "auto_arrange") arrangeLayoutPages(layout.id);
      else if (c.startsWith("align_") || c.startsWith("distribute_") || ["same_size", "center_page", "bring_front", "send_back", "duplicate"].includes(c)) {
        if (!selectedIds.length) return window.dispatchEvent(new CustomEvent("op-toast", { detail: "Select one or more graphs on the layout first (⇧-click to select several)." }));
        runArrange(c as ArrangeCmd);
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // typing in a field, or any open dialog, must never move or delete panels
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement) || document.querySelector('[aria-modal="true"]')) return;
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
    const others = onPage.filter((p) => !group.includes(p.id));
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
          // lines and arrows may be flat (horizontal) or thin (vertical)
          const free = pn.content?.kind === "shape";
          Object.assign(p, { w: Math.round((free ? Math.max(0.01, raw.w) : r.w) * 10) / 10 || 0.01, h: Math.round((free ? Math.max(0.01, raw.h) : r.h) * 10) / 10 || 0.01 });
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

  const sectionTitles = (analysisId: string): string[] | null => {
    const a = project.analyses.find((x) => x.id === analysisId);
    const t = a && project.tables.find((x) => x.id === a.tableId);
    if (!a || !t) return null;
    try {
      return runAnalysis(a, t).sections.map((s) => s.title);
    } catch {
      return null;
    }
  };
  const panelTitle = (pn: LayoutPanel): string => {
    const c = pn.content;
    if (!c) return `${letters.get(pn.id) ?? ""}: ${project.graphs.find((g) => g.id === pn.graphId)?.name ?? ""}`;
    if (c.kind === "text") return "Text box (double-click to edit)";
    if (c.kind === "shape") return c.shape === "rect" ? "Rectangle" : c.shape === "ellipse" ? "Ellipse" : c.shape === "line" ? "Line" : "Arrow";
    if (c.kind === "table") return `Data table: ${project.tables.find((t) => t.id === c.tableId)?.name ?? ""}`;
    return `Results: ${project.analyses.find((a) => a.id === c.analysisId)?.name ?? ""}`;
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-sp-border bg-[#f5f8fb] px-3 py-1.5 text-[12px]">
        <span className="max-w-[240px] shrink-0 truncate whitespace-nowrap font-semibold text-[#1d3557]" title={layout.name}>
          {layout.name}
        </span>
        <span className="min-w-0 flex-1 truncate whitespace-nowrap text-[#7a8796]" title="⇧-click to select several items · hold ⌥ while dragging to turn off snapping">
          · {layout.page === "letter" ? "US Letter" : "A4"} {layout.orientation} · {nPages > 1 ? `${nPages} pages · ` : ""}{onPage.length} item{onPage.length === 1 ? "" : "s"} on this page
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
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
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-sp-border bg-[#f8fafc] px-3 py-1 text-[11.5px]">
        <button className="btn h-[22px] !px-2" disabled={page0 === 0} onClick={() => setPage(page0 - 1)} aria-label="Previous page">
          ‹
        </button>
        <span className="tabular-nums">
          Page {page0 + 1} of {nPages}
        </span>
        <button className="btn h-[22px] !px-2" disabled={page0 >= nPages - 1} onClick={() => setPage(page0 + 1)} aria-label="Next page">
          ›
        </button>
        <button className="btn h-[22px] !px-2" onClick={() => setPage(addLayoutPage(layout.id))}>
          Add page
        </button>
        <button
          className="btn h-[22px] !px-2"
          disabled={nPages <= 1}
          onClick={() => confirmAsk(`Remove page ${page0 + 1}${onPage.length ? ` and the ${onPage.length} item${onPage.length === 1 ? "" : "s"} on it` : ""}?`).then((ok) => ok && (removeLayoutPage(layout.id, page0), setPage(Math.max(0, page0 - 1))))}
        >
          Remove page
        </button>
        <button className="btn h-[22px] !px-2" onClick={() => arrangeLayoutPages(layout.id)} title="Arrange graphs and tables in a grid, page after page">
          Arrange on pages
        </button>
        {selectedIds.length > 0 && (
          <>
            <button className="btn h-[22px] !px-2" disabled={page0 === 0} onClick={() => (movePanelsToPage(layout.id, selectedIds, page0 - 1), setPage(page0 - 1))}>
              To previous page
            </button>
            <button className="btn h-[22px] !px-2" onClick={() => (movePanelsToPage(layout.id, selectedIds, page0 + 1), setPage(page0 + 1))}>
              To next page
            </button>
          </>
        )}
        <div className="mx-1 h-4 w-px bg-[#c9d3df]" />
        <span className="text-[#7a8796]">Add:</span>
        <button className="btn h-[22px] !px-2" onClick={() => addContent(newContent("text"))}>
          Text
        </button>
        <button className="btn h-[22px] !px-2" onClick={() => addContent(newContent("arrow"))}>
          Arrow
        </button>
        <button className="btn h-[22px] !px-2" onClick={() => addContent(newContent("line"))}>
          Line
        </button>
        <button className="btn h-[22px] !px-2" onClick={() => addContent(newContent("rect"))}>
          Box
        </button>
        <select
          className="insp-input h-[22px] max-w-[170px]"
          value=""
          aria-label="Add a table"
          onChange={(e) => {
            const [k, id] = e.target.value.split(":");
            if (k === "t" || k === "a") addContent(newContent(k === "t" ? "table" : "results", id));
          }}
        >
          <option value="">Table…</option>
          {tables.length > 0 && (
            <optgroup label="Data tables">
              {tables.map((t) => (
                <option key={t.id} value={`t:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          )}
          {analyses.length > 0 && (
            <optgroup label="Results">
              {analyses.map((a) => (
                <option key={a.id} value={`a:${a.id}`}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button className="btn ml-auto h-[22px] !px-2" onClick={() => openExportDialog({ kind: "layout", layoutId: layout.id })} title="TIFF, PNG, PDF (all pages), SVG, PowerPoint or Word">
          Export…
        </button>
      </div>
      {selContent && selPanel && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-sp-border bg-[#fffdf5] px-3 py-1 text-[11.5px]">
          {selContent.kind === "shape" ? (
            <>
              <label className="flex items-center gap-1">
                Shape
                <select className="insp-input h-[22px]" value={selContent.shape} onChange={(e) => setContent({ shape: e.target.value as typeof selContent.shape })}>
                  <option value="line">Line</option>
                  <option value="arrow">Arrow</option>
                  <option value="doubleArrow">Double arrow</option>
                  <option value="rect">Rectangle</option>
                  <option value="ellipse">Ellipse</option>
                </select>
              </label>
              <label className="flex items-center gap-1">
                Color <input type="color" value={selContent.color} onChange={(e) => setContent({ color: e.target.value })} />
              </label>
              <label className="flex items-center gap-1">
                Width
                <input className="insp-input h-[22px] w-14" type="number" min={0.25} step={0.25} value={selContent.width} onChange={(e) => setContent({ width: Math.max(0.25, Number(e.target.value) || 1) })} />
              </label>
              <label className="flex items-center gap-1">
                Dashes
                <select className="insp-input h-[22px]" value={selContent.dash} onChange={(e) => setContent({ dash: e.target.value as typeof selContent.dash })}>
                  {["solid", "dash", "longdash", "dot", "dashdot"].map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              {(selContent.shape === "rect" || selContent.shape === "ellipse") && (
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={selContent.fill !== "none"} onChange={(e) => setContent({ fill: e.target.checked ? "#eef2f7" : "none" })} /> Filled
                </label>
              )}
              {selContent.shape !== "rect" && selContent.shape !== "ellipse" && (
                <button className="btn h-[22px] !px-2" onClick={() => setContent({ flip: !selContent.flip })} title="Make the line rise instead of fall (or the other way round)">
                  Flip direction
                </button>
              )}
            </>
          ) : (
            <>
              {selContent.kind === "text" && (
                <button className="btn h-[22px] !px-2" onClick={() => setEditingText(selPanel.id)}>
                  Edit text
                </button>
              )}
              <label className="flex items-center gap-1">
                Size
                <input className="insp-input h-[22px] w-14" type="number" min={4} max={96} value={selContent.fontSize} onChange={(e) => setContent({ fontSize: Math.max(4, Math.min(96, Number(e.target.value) || 10)) })} />
              </label>
              <label className="flex items-center gap-1">
                Font
                <select className="insp-input h-[22px]" value={selContent.fontFamily} onChange={(e) => setContent({ fontFamily: e.target.value })}>
                  {["Arial", "Helvetica", "Times New Roman", "Georgia", "Courier New", "Verdana"].map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={!!selContent.bold} onChange={(e) => setContent({ bold: e.target.checked })} /> Bold
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={!!selContent.italic} onChange={(e) => setContent({ italic: e.target.checked })} /> Italic
              </label>
              <label className="flex items-center gap-1">
                Color <input type="color" value={selContent.color} onChange={(e) => setContent({ color: e.target.value })} />
              </label>
              {selContent.kind === "text" && (
                <>
                  <select className="insp-input h-[22px]" value={selContent.align} onChange={(e) => setContent({ align: e.target.value as "start" | "middle" | "end" })} aria-label="Alignment">
                    <option value="start">Left</option>
                    <option value="middle">Center</option>
                    <option value="end">Right</option>
                  </select>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={selContent.box} onChange={(e) => setContent({ box: e.target.checked })} /> Frame
                  </label>
                </>
              )}
              {selContent.kind === "results" && (
                <select className="insp-input h-[22px] max-w-[200px]" value={selContent.section ?? -1} onChange={(e) => setContent({ section: Number(e.target.value) })} aria-label="Section">
                  <option value={-1}>All sections</option>
                  {(sectionTitles(selContent.analysisId) ?? []).map((t, i) => (
                    <option key={i} value={i}>
                      {t}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
        </div>
      )}
      <div className="flex-1 overflow-auto bg-[#cfd6df] p-8" onPointerDown={() => (onSelectPanel(null), setExtra([]), setEditingText(null))}>
        <div className="keep-light relative mx-auto bg-white shadow-[0_3px_16px_rgba(0,0,0,0.25)]" style={{ width: page.w * zoom, height: page.h * zoom }}>
          <LayoutPage layout={layout} project={project} pageIndex={page0} />
          {onPage.map((pn) => {
            const sel = selectedIds.includes(pn.id);
            return (
              <div
                key={pn.id}
                className={`absolute ${sel ? "outline outline-2 outline-[#2f6fbd]" : "outline-dashed outline-1 outline-transparent hover:outline-[#8fb0d8]"}`}
                style={{ left: pn.x * zoom, top: pn.y * zoom, width: pn.w * zoom, height: Math.max(8, pn.h * zoom), cursor: "move" }}
                onPointerDown={(e) => startDrag(e, pn, "move")}
                onDoubleClick={() => pn.content?.kind === "text" && setEditingText(pn.id)}
                title={panelTitle(pn)}
              >
                {editingText === pn.id && pn.content?.kind === "text" && (
                  <textarea
                    autoFocus
                    className="absolute inset-0 h-full w-full resize-none border border-[#2f6fbd] bg-white/95 p-1 text-[12px] outline-none"
                    defaultValue={pn.content.text}
                    aria-label="Text"
                    onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") setEditingText(null);
                    }}
                    onBlur={(e) => {
                      updatePanelContent(layout.id, pn.id, { text: e.target.value });
                      setEditingText(null);
                    }}
                  />
                )}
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
          {onPage.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-[#8a97a6]">{nPages > 1 ? "This page is empty: add text, a table, or move graphs here." : "Use “Add a graph” in the inspector to place graphs on this page."}</div>
          )}
        </div>
      </div>
    </div>
  );
}
