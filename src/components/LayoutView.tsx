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
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Diamond,
  FileMinus2,
  FilePlus2,
  Hexagon,
  Minus,
  MousePointer2,
  MoveHorizontal,
  MoveUpRight,
  SendToBack,
  Shapes,
  Square,
  Squircle,
  Star,
  Triangle,
  Type,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { uid } from "../lib/ids";
import { useStore } from "../store/project";
import type { LayoutPanel, LayoutShapeKind, LayoutSpec } from "../types";
import { LayoutPage, pageCount, pageSize, setShownLayoutPage } from "./LayoutPage";
import { LayoutContentSvg } from "./LayoutContent";
import { addLayoutContent, addLayoutPage, arrangeLayoutPages, newContent, removeLayoutPage, updatePanelContent } from "../lib/dataActions";
import { openExportDialog } from "./DataIoHost";
import { confirmAsk } from "../lib/actions";
import { HANDLES, LINEAR_SHAPES, SHAPE_LABEL, boundsOf, isLinear, lineEnds, lineFromEnds, minSize, panelAt, panelsInBox, rectFrom, resizeBox, snapAngle, type Handle, type Pt, type Rect } from "../lib/layoutGeometry";

const SNAP = 6; // points

interface Guide {
  axis: "x" | "y";
  pos: number;
}

/** Lines that items snap to: page edges, margins and centre, and the edges and centres of the other items. */
function snapLines(others: LayoutPanel[], page: { w: number; h: number }) {
  const margin = 36;
  const xs = [0, margin, page.w / 2, page.w - margin, page.w];
  const ys = [0, margin, page.h / 2, page.h - margin, page.h];
  for (const o of others) {
    xs.push(o.x, o.x + o.w, o.x + o.w / 2);
    ys.push(o.y, o.y + o.h, o.y + o.h / 2);
  }
  return { xs, ys };
}

/** Closest candidate line within `tol` of any of `vals`: the shift that lands on it. */
function nearest(vals: number[], cands: number[], tol = SNAP): { delta: number; line: number } | null {
  let bd = tol + 1e-9;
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
}

/** Snap a moved box (its edges or centre) to the snap lines. */
function snapMove(rect: Rect, lines: { xs: number[]; ys: number[] }) {
  const guides: Guide[] = [];
  let { x, y } = rect;
  const bx = nearest([x, x + rect.w / 2, x + rect.w], lines.xs);
  if (bx) {
    x += bx.delta;
    guides.push({ axis: "x", pos: bx.line });
  }
  const by = nearest([y, y + rect.h / 2, y + rect.h], lines.ys);
  if (by) {
    y += by.delta;
    guides.push({ axis: "y", pos: by.line });
  }
  return { x, y, guides };
}

/** Snap a single point (a line's end, a corner being drawn). */
function snapPoint(p: Pt, lines: { xs: number[]; ys: number[] }) {
  const guides: Guide[] = [];
  const bx = nearest([p.x], lines.xs);
  const by = nearest([p.y], lines.ys);
  if (bx) guides.push({ axis: "x", pos: bx.line });
  if (by) guides.push({ axis: "y", pos: by.line });
  return { p: { x: p.x + (bx?.delta ?? 0), y: p.y + (by?.delta ?? 0) }, guides };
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

/**
 * Align / distribute / reorder panels. With one panel, alignment is relative to the page margins.
 * "duplicate" gives the copies the ids in `newIds` (one per selected panel, in page order) when given.
 */
export function arrange(l: LayoutSpec, ids: string[], cmd: ArrangeCmd, page: { w: number; h: number }, newIds?: string[]) {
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
      sel.forEach((p, i) => l.panels.push({ ...structuredClone(p), id: newIds?.[i] ?? uid("pn"), x: p.x + 18, y: p.y + 18 }));
      break;
  }
}

/** What the pointer does on the page: select and move, or draw a new item. */
export type LayoutTool = "select" | "text" | LayoutShapeKind;

const TOOL_KEYS: Record<string, LayoutTool> = { v: "select", t: "text", l: "line", a: "arrow", r: "rect", e: "ellipse" };

const SHAPE_ICON: Record<LayoutShapeKind, React.ComponentType<{ size?: number | string }>> = {
  line: Minus,
  arrow: MoveUpRight,
  doubleArrow: MoveHorizontal,
  rect: Square,
  roundRect: Squircle,
  ellipse: Circle,
  triangle: Triangle,
  diamond: Diamond,
  star: Star,
  hexagon: Hexagon,
  bracket: BracketIcon,
  brace: BraceIcon,
};

function BracketIcon({ size = 15 }: { size?: number | string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 18V8h16v10" />
    </svg>
  );
}
function BraceIcon({ size = 15 }: { size?: number | string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 17q0-4 3-4h4q2 0 2-4q0 4 2 4h4q3 0 3 4" />
    </svg>
  );
}

/** Shapes in the "More shapes" menu (the common ones have their own buttons). */
const MORE_SHAPES: LayoutShapeKind[] = ["doubleArrow", "roundRect", "triangle", "diamond", "star", "hexagon", "bracket", "brace"];

const HANDLE_CURSOR: Record<Handle, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };

function handlePos(r: Rect, h: Handle): Pt {
  return { x: h.includes("w") ? r.x : h.includes("e") ? r.x + r.w : r.x + r.w / 2, y: h.includes("n") ? r.y : h.includes("s") ? r.y + r.h : r.y + r.h / 2 };
}

function ToolButton({ active, title, onClick, children, disabled }: { active?: boolean; title: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      className={`flex h-[26px] min-w-[26px] shrink-0 items-center justify-center rounded px-1 disabled:opacity-30 ${active ? "bg-[#2f6fbd] text-white" : "text-[#26384d] hover:bg-[#dbe6f3]"}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Drop-down list of the less common shapes; drawn with `position: fixed` so the toolbar never clips or moves it. */
function MoreShapes({ tool, setTool }: { tool: LayoutTool; setTool: (t: LayoutTool) => void }) {
  const [open, setOpen] = React.useState(false);
  const btn = React.useRef<HTMLButtonElement>(null);
  const menu = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  const current = MORE_SHAPES.includes(tool as LayoutShapeKind) ? (tool as LayoutShapeKind) : null;
  const Icon = current ? SHAPE_ICON[current] : Shapes;
  const r = btn.current?.getBoundingClientRect();
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`flex h-[26px] shrink-0 items-center gap-0.5 rounded px-1 ${current ? "bg-[#2f6fbd] text-white" : "text-[#26384d] hover:bg-[#dbe6f3]"}`}
        title={current ? `${SHAPE_LABEL[current]} (more shapes)` : "More shapes"}
        aria-label="More shapes"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon size={15} />
        <ChevronDown size={11} />
      </button>
      {open && r && (
        <div ref={menu} className="fixed z-50 min-w-[170px] rounded border border-sp-border bg-white py-1 text-[12px] shadow-lg" style={{ left: r.left, top: r.bottom + 3 }}>
          {MORE_SHAPES.map((k) => {
            const I = SHAPE_ICON[k];
            return (
              <button
                key={k}
                type="button"
                className={`flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-[#e8f0fa] ${tool === k ? "font-semibold text-[#2f6fbd]" : ""}`}
                onClick={() => {
                  setTool(k);
                  setOpen(false);
                }}
              >
                <I size={14} />
                {SHAPE_LABEL[k]}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

export function LayoutView({ layout, selected, onSelect }: { layout: LayoutSpec; selected: string[]; onSelect: (ids: string[]) => void }) {
  const project = useStore((s) => s.project);
  const apply = useStore((s) => s.apply);
  const page = pageSize(layout);
  const [zoom, setZoom] = React.useState(1);
  const [guides, setGuides] = React.useState<Guide[]>([]);
  const [tool, setToolState] = React.useState<LayoutTool>("select");
  const [marquee, setMarquee] = React.useState<Rect | null>(null);
  /** A shape being drawn: its two corners (or a line's two ends). */
  const [draft, setDraft] = React.useState<{ a: Pt; b: Pt } | null>(null);
  const [hover, setHover] = React.useState<string | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const pageRef = React.useRef<HTMLDivElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  // pinch on a trackpad (or ⌘/Ctrl + scroll wheel) zooms the page
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.max(0.25, Math.min(4, Math.round(z * Math.exp(-e.deltaY * 0.01) * 100) / 100)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const nPages = pageCount(layout);
  const [pageState, setPage] = React.useState(0);
  const page0 = Math.min(pageState, nPages - 1);
  React.useEffect(() => setShownLayoutPage(layout.id, page0), [layout.id, page0]);
  const onPage = layout.panels.filter((p) => (p.page ?? 0) === page0);
  const [editingText, setEditingText] = React.useState<string | null>(null);
  const selectedIds = selected.filter((id) => onPage.some((p) => p.id === id));
  const selPanels = onPage.filter((p) => selectedIds.includes(p.id));
  const tables = project.tables;
  const analyses = project.analyses;
  const setTool = (t: LayoutTool) => {
    setToolState(t);
    setEditingText(null);
  };

  const runArrange = (cmd: ArrangeCmd) => {
    if (cmd === "duplicate") {
      const ids = selPanels.map(() => uid("pn"));
      apply((d) => arrange(d.layouts.find((l) => l.id === layout.id)!, selectedIds, cmd, page, ids));
      onSelect(ids);
    } else apply((d) => arrange(d.layouts.find((l) => l.id === layout.id)!, selectedIds, cmd, page));
  };

  /** Pointer position in page points. */
  const toPage = (e: { clientX: number; clientY: number }): Pt => {
    const r = pageRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };
  const editPanels = (f: (panels: LayoutPanel[]) => void, key?: string) => apply((d) => f(d.layouts.find((l) => l.id === layout.id)!.panels), key);

  React.useEffect(() => {
    const h = (e: Event) => {
      const c = (e as CustomEvent<string>).detail;
      if (c === "zoomIn") setZoom((z) => Math.min(4, z + 0.1));
      else if (c === "zoomOut") setZoom((z) => Math.max(0.25, z - 0.1));
      else if (c === "zoomActual") setZoom(1);
      else if (c === "select_all_panels") onSelect(onPage.map((p) => p.id));
      else if (c === "auto_arrange") arrangeLayoutPages(layout.id);
      else if (c.startsWith("align_") || c.startsWith("distribute_") || ["same_size", "center_page", "bring_front", "send_back", "duplicate"].includes(c)) {
        if (!selectedIds.length) return window.dispatchEvent(new CustomEvent("op-toast", { detail: "Select one or more items on the layout first (⇧-click or drag a box to select several)." }));
        runArrange(c as ArrangeCmd);
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // typing in a field, or any open dialog, must never move or delete panels
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement) || document.querySelector('[aria-modal="true"]')) return;
      if (e.key === "Escape") {
        if (tool !== "select") setTool("select");
        else onSelect([]);
        return;
      }
      const t = !e.shiftKey && TOOL_KEYS[e.key.toLowerCase()];
      if (t) {
        e.preventDefault();
        setTool(t);
        return;
      }
      if (!selectedIds.length) return;
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) {
        e.preventDefault();
        editPanels((ps) => ps.forEach((p) => selectedIds.includes(p.id) && ((p.x += d[0]), (p.y += d[1]))), `nudge-${layout.id}`);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        apply((dr) => {
          const l = dr.layouts.find((x) => x.id === layout.id)!;
          l.panels = l.panels.filter((p) => !selectedIds.includes(p.id));
        });
        onSelect([]);
      } else if (e.key === "Enter" && selPanels.length === 1 && selPanels[0].content?.kind === "text") {
        e.preventDefault();
        setEditingText(selPanels[0].id);
      }
    };
    window.addEventListener("sp-command", h);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("sp-command", h);
      window.removeEventListener("keydown", key);
    };
  });

  /** Follow the pointer until it is released; `move` gets the pointer event, `done` whether it moved at all. */
  const track = (e: React.PointerEvent, move: (ev: PointerEvent) => void, done?: (moved: boolean, ev: PointerEvent) => void) => {
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    setDragging(true);
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      moved = true;
      move(ev);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      setGuides([]);
      setDragging(false);
      done?.(moved, ev);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };

  /** Drag the selection (or the item under the pointer) to a new place. */
  const startMove = (e: React.PointerEvent, pn: LayoutPanel) => {
    if (e.shiftKey || e.metaKey) {
      onSelect(selectedIds.includes(pn.id) ? selectedIds.filter((id) => id !== pn.id) : [...selectedIds, pn.id]);
      return;
    }
    const wasSelected = selectedIds.includes(pn.id);
    const group = wasSelected ? selectedIds : [pn.id];
    if (!wasSelected) onSelect([pn.id]);
    const starts = new Map(onPage.filter((p) => group.includes(p.id)).map((p) => [p.id, { x: p.x, y: p.y }]));
    const box = boundsOf(onPage.filter((p) => group.includes(p.id)))!;
    const lines = snapLines(
      onPage.filter((p) => !group.includes(p.id)),
      page,
    );
    const p0 = toPage(e);
    const key = `gesture:layout-move-${pn.id}-${Date.now()}`;
    track(
      e,
      (ev) => {
        const p = toPage(ev);
        const raw = { ...box, x: box.x + p.x - p0.x, y: box.y + p.y - p0.y };
        const r = ev.altKey ? { x: raw.x, y: raw.y, guides: [] } : snapMove(raw, lines);
        setGuides(r.guides);
        const dx = r.x - box.x;
        const dy = r.y - box.y;
        editPanels((ps) =>
          ps.forEach((q) => {
            const s0 = starts.get(q.id);
            if (s0) Object.assign(q, { x: Math.round((s0.x + dx) * 10) / 10, y: Math.round((s0.y + dy) * 10) / 10 });
          }),
          key,
        );
      },
      // a click (no drag) on one item of a multi-selection selects just that item
      (moved) => !moved && wasSelected && group.length > 1 && onSelect([pn.id]),
    );
  };

  /** Resize one item by one of its eight handles. */
  const startResize = (e: React.PointerEvent, pn: LayoutPanel, h: Handle) => {
    e.stopPropagation();
    e.preventDefault();
    const start = { x: pn.x, y: pn.y, w: pn.w, h: pn.h };
    const lines = snapLines(
      onPage.filter((p) => p.id !== pn.id),
      page,
    );
    const p0 = toPage(e);
    const min = minSize(pn.content);
    const key = `gesture:layout-resize-${pn.id}-${Date.now()}`;
    track(e, (ev) => {
      const p = toPage(ev);
      let r = resizeBox(start, h, p.x - p0.x, p.y - p0.y, min, ev.shiftKey);
      const g: Guide[] = [];
      if (!ev.altKey && !ev.shiftKey) {
        // snap the edges being dragged
        const edgeX = h.includes("w") ? r.x : h.includes("e") ? r.x + r.w : null;
        const edgeY = h.includes("n") ? r.y : h.includes("s") ? r.y + r.h : null;
        const sx = edgeX === null ? null : nearest([edgeX], lines.xs);
        const sy = edgeY === null ? null : nearest([edgeY], lines.ys);
        if (sx) {
          r = resizeBox(start, h, p.x - p0.x + sx.delta, 0, min);
          g.push({ axis: "x", pos: sx.line });
        }
        const rx = r;
        if (sy) {
          const ry = resizeBox(start, h, 0, p.y - p0.y + sy.delta, min);
          r = { x: rx.x, w: rx.w, y: ry.y, h: ry.h };
          g.push({ axis: "y", pos: sy.line });
        } else if (sx) {
          const ry = resizeBox(start, h, 0, p.y - p0.y, min);
          r = { x: rx.x, w: rx.w, y: ry.y, h: ry.h };
        }
      }
      setGuides(g);
      const round = (v: number) => Math.round(v * 10) / 10;
      editPanels((ps) => {
        const q = ps.find((x) => x.id === pn.id);
        if (q) Object.assign(q, { x: round(r.x), y: round(r.y), w: Math.max(0.01, round(r.w)), h: Math.max(0.01, round(r.h)) });
      }, key);
    });
  };

  /** Drag one end of a line or arrow. */
  const startEnd = (e: React.PointerEvent, pn: LayoutPanel, which: 0 | 1) => {
    e.stopPropagation();
    e.preventDefault();
    if (!isLinear(pn.content)) return;
    const ends = lineEnds(pn, pn.content);
    const fixed = ends[1 - which];
    const lines = snapLines(
      onPage.filter((p) => p.id !== pn.id),
      page,
    );
    const p0 = toPage(e);
    const key = `gesture:layout-end-${pn.id}-${Date.now()}`;
    track(e, (ev) => {
      const p = toPage(ev);
      let moving = { x: ends[which].x + p.x - p0.x, y: ends[which].y + p.y - p0.y };
      if (ev.shiftKey) {
        moving = snapAngle(fixed, moving);
        setGuides([]);
      } else if (!ev.altKey) {
        const s = snapPoint(moving, lines);
        moving = s.p;
        setGuides(s.guides);
      } else setGuides([]);
      const geo = which === 0 ? lineFromEnds(moving, fixed) : lineFromEnds(fixed, moving);
      editPanels((ps) => {
        const q = ps.find((x) => x.id === pn.id);
        if (q?.content?.kind !== "shape") return;
        Object.assign(q, { x: geo.x, y: geo.y, w: geo.w, h: geo.h });
        q.content = { ...q.content, flip: geo.flip, reverse: geo.reverse };
      }, key);
    });
  };

  /** Drag out a new shape or text box with the current tool (a plain click places one of the default size). */
  const startDraw = (e: React.PointerEvent) => {
    const t = tool;
    if (t === "select") return;
    const lines = snapLines(onPage, page);
    const first = e.altKey ? toPage(e) : snapPoint(toPage(e), lines).p;
    const linear = t !== "text" && LINEAR_SHAPES.includes(t);
    const shape = (ev: { shiftKey: boolean; altKey: boolean; clientX: number; clientY: number }): Pt => {
      let b = toPage(ev);
      if (ev.shiftKey) {
        if (linear) b = snapAngle(first, b);
        else {
          const s = Math.max(Math.abs(b.x - first.x), Math.abs(b.y - first.y));
          b = { x: first.x + Math.sign(b.x - first.x || 1) * s, y: first.y + Math.sign(b.y - first.y || 1) * s };
        }
        setGuides([]);
      } else if (!ev.altKey) {
        const s = snapPoint(b, lines);
        b = s.p;
        setGuides(s.guides);
      }
      return b;
    };
    setDraft({ a: first, b: first });
    track(
      e,
      (ev) => setDraft({ a: first, b: shape(ev) }),
      (moved, ev) => {
        setDraft(null);
        const content = t === "text" ? newContent("text") : newContent(t);
        let id: string;
        if (!moved) {
          // a click: an item of the default size, its top-left corner (or a line's start) at the pointer
          if (linear) id = addLayoutContent(layout.id, page0, content, { x: first.x, y: first.y, w: 100, h: 0.01 });
          else {
            const size = t === "text" ? { w: 180, h: 40 } : t === "bracket" || t === "brace" ? { w: 120, h: 14 } : t === "rect" || t === "roundRect" ? { w: 120, h: 80 } : { w: 80, h: 80 };
            id = addLayoutContent(layout.id, page0, content, { x: first.x, y: first.y, ...size });
          }
        } else {
          const b = shape(ev);
          if (linear) id = addLayoutContent(layout.id, page0, content, lineFromEnds(first, b));
          else {
            const r = rectFrom(first, b);
            const m = minSize(content);
            id = addLayoutContent(layout.id, page0, content, { ...r, w: Math.max(m.w, r.w), h: Math.max(m.h, r.h) });
          }
        }
        setToolState("select");
        onSelect([id]);
        if (t === "text") setEditingText(id);
      },
    );
  };

  /** Drag a selection box from an empty spot; everything it touches is selected (⇧ adds to the selection). */
  const startMarquee = (e: React.PointerEvent) => {
    const additive = e.shiftKey || e.metaKey;
    const base = additive ? selectedIds : [];
    const p0 = toPage(e);
    track(
      e,
      (ev) => {
        const box = rectFrom(p0, toPage(ev));
        setMarquee(box);
        const hit = panelsInBox(onPage, box);
        onSelect([...base, ...hit.filter((id) => !base.includes(id))]);
      },
      (moved) => {
        setMarquee(null);
        if (!moved && !additive) onSelect([]);
      },
    );
  };

  const onCanvasDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // finish typing in the inspector (a number being typed is committed on blur)
    const active = document.activeElement as HTMLElement | null;
    if (active && isTypingTarget(active)) active.blur();
    setEditingText(null);
    if (tool !== "select") return startDraw(e);
    const hit = panelAt(onPage, toPage(e), 4 / zoom);
    if (hit) startMove(e, hit);
    else startMarquee(e);
  };

  const onCanvasHover = (e: React.PointerEvent) => {
    if (dragging || tool !== "select" || !pageRef.current) return;
    setHover(panelAt(onPage, toPage(e), 4 / zoom)?.id ?? null);
  };

  const onCanvasDouble = (e: React.MouseEvent) => {
    if (tool !== "select") return;
    const hit = panelAt(onPage, toPage(e), 4 / zoom);
    if (hit?.content?.kind === "text") {
      onSelect([hit.id]);
      setEditingText(hit.id);
    }
  };

  const one = selPanels.length === 1 ? selPanels[0] : null;
  const group = selPanels.length > 1 ? boundsOf(selPanels) : null;
  const cursor = tool !== "select" ? "crosshair" : hover ? "move" : "default";
  const hoverPanel = hover && !selectedIds.includes(hover) ? onPage.find((p) => p.id === hover) : undefined;
  const outline = (pn: LayoutPanel, color: string, width: number, dash?: string) =>
    isLinear(pn.content) ? (
      (() => {
        const [a, b] = lineEnds(pn, pn.content);
        return <line key={pn.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={width} strokeDasharray={dash} vectorEffect="non-scaling-stroke" />;
      })()
    ) : (
      <rect key={pn.id} x={pn.x} y={pn.y} width={pn.w} height={pn.h} fill="none" stroke={color} strokeWidth={width} strokeDasharray={dash} vectorEffect="non-scaling-stroke" />
    );
  const draftPanel: LayoutPanel | null =
    draft && tool !== "select"
      ? (() => {
          const c = tool === "text" ? null : newContent(tool);
          if (c && LINEAR_SHAPES.includes(tool as LayoutShapeKind)) {
            const g = lineFromEnds(draft.a, draft.b);
            return { id: "draft", graphId: "", x: g.x, y: g.y, w: g.w, h: g.h, content: c.kind === "shape" ? { ...c, flip: g.flip, reverse: g.reverse } : c };
          }
          const r = rectFrom(draft.a, draft.b);
          return { id: "draft", graphId: "", ...r, content: c ?? undefined };
        })()
      : null;

  const aligns = [
    ["align_left", AlignStartVertical, "Align left edges"],
    ["align_hcenter", AlignCenterVertical, "Align horizontal centers"],
    ["align_right", AlignEndVertical, "Align right edges"],
    ["align_top", AlignStartHorizontal, "Align top edges"],
    ["align_vcenter", AlignCenterHorizontal, "Align vertical centers"],
    ["align_bottom", AlignEndHorizontal, "Align bottom edges"],
  ] as const;

  return (
    <div className="flex h-full flex-col">
      {/* Tools: the same buttons are always shown, so selecting something never moves the page */}
      <div className="flex h-[36px] shrink-0 items-center gap-0.5 overflow-hidden whitespace-nowrap border-b border-sp-border bg-[#f5f8fb] px-2 text-[12px]">
        <ToolButton active={tool === "select"} title="Select and move (V)" onClick={() => setTool("select")}>
          <MousePointer2 size={15} />
        </ToolButton>
        <div className="mx-1 h-4 w-px shrink-0 bg-[#c9d3df]" />
        <ToolButton active={tool === "text"} title="Text box (T): click or drag on the page" onClick={() => setTool("text")}>
          <Type size={15} />
        </ToolButton>
        <ToolButton active={tool === "line"} title="Line (L): drag on the page; ⇧ for 45° steps" onClick={() => setTool("line")}>
          <Minus size={15} className="-rotate-45" />
        </ToolButton>
        <ToolButton active={tool === "arrow"} title="Arrow (A): drag from the tail to the tip; ⇧ for 45° steps" onClick={() => setTool("arrow")}>
          <MoveUpRight size={15} />
        </ToolButton>
        <ToolButton active={tool === "rect"} title="Rectangle (R): drag on the page; ⇧ for a square" onClick={() => setTool("rect")}>
          <Square size={15} />
        </ToolButton>
        <ToolButton active={tool === "ellipse"} title="Ellipse (E): drag on the page; ⇧ for a circle" onClick={() => setTool("ellipse")}>
          <Circle size={15} />
        </ToolButton>
        <MoreShapes tool={tool} setTool={setTool} />
        <div className="mx-1.5 h-4 w-px shrink-0 bg-[#c9d3df]" />
        <button className="btn h-[24px] shrink-0 !px-2" onClick={() => useStore.getState().setDialog({ kind: "layoutGraphs", layoutId: layout.id, preselect: [] })}>
          Add graphs…
        </button>
        <select
          className="insp-input ml-1 h-[24px] w-[110px] min-w-[64px] !shrink"
          value=""
          aria-label="Add a data table or results"
          onChange={(e) => {
            const [k, id] = e.target.value.split(":");
            if (k === "t" || k === "a") {
              const pid = addLayoutContent(layout.id, page0, newContent(k === "t" ? "table" : "results", id));
              setTool("select");
              onSelect([pid]);
            }
          }}
        >
          <option value="">Add table…</option>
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
        <div className="min-w-2 flex-1" />
        <button className="btn h-[24px] shrink-0 !px-2.5" onClick={() => openExportDialog({ kind: "layout", layoutId: layout.id })} title="TIFF, PNG, PDF (all pages), SVG, PowerPoint or Word">
          Export…
        </button>
      </div>
      {/* Pages, arrangement and zoom */}
      <div className="flex h-[30px] shrink-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden whitespace-nowrap [scrollbar-width:none] border-b border-sp-border bg-[#f8fafc] px-2 text-[11.5px]">
        <ToolButton title="Previous page" disabled={page0 === 0} onClick={() => setPage(page0 - 1)}>
          <ChevronLeft size={15} />
        </ToolButton>
        <span className="w-[58px] shrink-0 text-center tabular-nums" title={`Page ${page0 + 1} of ${nPages}`}>
          {page0 + 1} / {nPages}
        </span>
        <ToolButton title="Next page" disabled={page0 >= nPages - 1} onClick={() => setPage(page0 + 1)}>
          <ChevronRight size={15} />
        </ToolButton>
        <ToolButton title="Add a page at the end" onClick={() => setPage(addLayoutPage(layout.id))}>
          <FilePlus2 size={15} />
        </ToolButton>
        <ToolButton
          title="Remove this page"
          disabled={nPages <= 1}
          onClick={() => confirmAsk(`Remove page ${page0 + 1}${onPage.length ? ` and the ${onPage.length} item${onPage.length === 1 ? "" : "s"} on it` : ""}?`).then((ok) => ok && (removeLayoutPage(layout.id, page0), setPage(Math.max(0, page0 - 1))))}
        >
          <FileMinus2 size={15} />
        </ToolButton>
        <div className="min-w-2 flex-1" />
        {aligns.map(([cmd, Icon, title]) => (
          <ToolButton key={cmd} disabled={!selectedIds.length} title={`${title}${selectedIds.length === 1 ? " (to the page margin)" : ""}`} onClick={() => runArrange(cmd)}>
            <Icon size={15} />
          </ToolButton>
        ))}
        <ToolButton disabled={selectedIds.length < 3} title="Distribute horizontally (3 or more items)" onClick={() => runArrange("distribute_h")}>
          <AlignHorizontalDistributeCenter size={15} />
        </ToolButton>
        <ToolButton disabled={selectedIds.length < 3} title="Distribute vertically (3 or more items)" onClick={() => runArrange("distribute_v")}>
          <AlignVerticalDistributeCenter size={15} />
        </ToolButton>
        <div className="mx-1 h-4 w-px shrink-0 bg-[#c9d3df]" />
        <ToolButton disabled={!selectedIds.length} title="Bring to front" onClick={() => runArrange("bring_front")}>
          <BringToFront size={15} />
        </ToolButton>
        <ToolButton disabled={!selectedIds.length} title="Send to back" onClick={() => runArrange("send_back")}>
          <SendToBack size={15} />
        </ToolButton>
        <ToolButton disabled={!selectedIds.length} title="Duplicate" onClick={() => runArrange("duplicate")}>
          <Copy size={15} />
        </ToolButton>
        <div className="mx-1 h-4 w-px shrink-0 bg-[#c9d3df]" />
        <ToolButton title="Zoom out" onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 10) / 10))}>
          <ZoomOut size={15} />
        </ToolButton>
        <button className="w-10 shrink-0 rounded text-center tabular-nums hover:bg-[#dbe6f3]" title="Actual size" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <ToolButton title="Zoom in" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.1) * 10) / 10))}>
          <ZoomIn size={15} />
        </ToolButton>
      </div>
      <div ref={scrollRef} className="flex-1 select-none overflow-auto bg-[#cfd6df] p-8" style={{ cursor }} onPointerDown={onCanvasDown} onPointerMove={onCanvasHover} onPointerLeave={() => setHover(null)} onDoubleClick={onCanvasDouble}>
        <div ref={pageRef} className="keep-light relative mx-auto bg-white shadow-[0_3px_16px_rgba(0,0,0,0.25)]" style={{ width: page.w * zoom, height: page.h * zoom }}>
          <LayoutPage layout={layout} project={project} pageIndex={page0} />
          {/* selection, hover, guides and the shape being drawn */}
          <svg className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%" viewBox={`0 0 ${page.w} ${page.h}`}>
            {hoverPanel && outline(hoverPanel, "#8fb0d8", 1, "4 3")}
            {selPanels.map((pn) => outline(pn, "#2f6fbd", 1.5))}
            {group && <rect x={group.x} y={group.y} width={group.w} height={group.h} fill="none" stroke="#2f6fbd" strokeWidth={1} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />}
            {draftPanel &&
              (draftPanel.content ? (
                <g opacity={0.75}>
                  <LayoutContentSvg pn={draftPanel} project={project} />
                </g>
              ) : (
                <rect x={draftPanel.x} y={draftPanel.y} width={draftPanel.w} height={draftPanel.h} fill="none" stroke="#2f6fbd" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
              ))}
            {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="rgba(47,111,189,0.08)" stroke="#2f6fbd" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
            {guides.map((g, i) =>
              g.axis === "x" ? (
                <line key={i} x1={g.pos} x2={g.pos} y1={0} y2={page.h} stroke="#e5398c" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ) : (
                <line key={i} y1={g.pos} y2={g.pos} x1={0} x2={page.w} stroke="#e5398c" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ),
            )}
          </svg>
          {/* handles of a single selected item: the two ends of a line, or eight around a box */}
          {one &&
            tool === "select" &&
            editingText !== one.id &&
            (isLinear(one.content)
              ? lineEnds(one, one.content).map((p, i) => (
                  <div
                    key={i}
                    className="absolute h-[11px] w-[11px] rounded-full border-2 border-[#2f6fbd] bg-white"
                    style={{ left: p.x * zoom - 5.5, top: p.y * zoom - 5.5, cursor: "crosshair" }}
                    title={i === 0 ? "Drag to move the start (⇧ for 45° steps)" : "Drag to move the end (⇧ for 45° steps)"}
                    onPointerDown={(e) => startEnd(e, one, i as 0 | 1)}
                  />
                ))
              : HANDLES.map((h) => {
                  const p = handlePos(one, h);
                  return (
                    <div
                      key={h}
                      className="absolute h-[9px] w-[9px] border border-[#2f6fbd] bg-white"
                      style={{ left: p.x * zoom - 4.5, top: p.y * zoom - 4.5, cursor: HANDLE_CURSOR[h] }}
                      onPointerDown={(e) => startResize(e, one, h)}
                    />
                  );
                }))}
          {onPage.map(
            (pn) =>
              editingText === pn.id &&
              pn.content?.kind === "text" && (
                <textarea
                  key={pn.id}
                  autoFocus
                  className="absolute resize-none border border-[#2f6fbd] bg-white/95 p-1 text-[12px] outline-none"
                  style={{ left: pn.x * zoom, top: pn.y * zoom, width: Math.max(60, pn.w * zoom), height: Math.max(24, pn.h * zoom) }}
                  defaultValue={pn.content.text}
                  aria-label="Text"
                  onFocus={(e) => e.currentTarget.select()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) e.currentTarget.blur();
                  }}
                  onBlur={(e) => {
                    updatePanelContent(layout.id, pn.id, { text: e.target.value });
                    setEditingText(null);
                  }}
                />
              ),
          )}
          {onPage.length === 0 && !draft && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-10 text-center text-[13px] text-[#8a97a6]">
              {nPages > 1 ? "This page is empty: add graphs, text or shapes, or move items here." : "Use “Add graphs…” to place graphs on this page, or pick a tool above and drag on the page to draw."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
