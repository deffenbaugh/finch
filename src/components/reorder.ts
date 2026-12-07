/**
 * Pointer-based drag-to-reorder with a thin insertion bar.
 *
 * (HTML5 drag-and-drop is not used: inside the Tauri window the native
 * file-drop handler swallows those events.)
 *
 * Items carry data-reorder-group / data-reorder-index attributes; the hook
 * measures them while dragging to find where the item would be inserted.
 */
import React from "react";

const BAR = "#2f6fbd";

export function useReorder(group: string, axis: "x" | "y", onMove: (from: number, to: number) => void) {
  const [drag, setDrag] = React.useState<{ from: number; ins: number } | null>(null);
  const moved = React.useRef(false);
  const onMoveRef = React.useRef(onMove);
  onMoveRef.current = onMove;

  const start = (e: React.PointerEvent, from: number) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    moved.current = false;
    let ins = from;
    const items = () =>
      [...document.querySelectorAll<HTMLElement>(`[data-reorder-group="${group}"]`)]
        .map((el) => ({ i: Number(el.dataset.reorderIndex), r: el.getBoundingClientRect() }))
        .filter((x) => Number.isFinite(x.i))
        .sort((a, b) => a.i - b.i);
    const mv = (ev: PointerEvent) => {
      // the button was released somewhere we did not hear about (outside the window)
      if (ev.buttons === 0) return cancel();
      if (!moved.current) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        moved.current = true;
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      const p = axis === "y" ? ev.clientY : ev.clientX;
      const list = items();
      ins = list.filter((it) => (axis === "y" ? it.r.top + it.r.height / 2 : it.r.left + it.r.width / 2) < p).length;
      setDrag({ from, ins });
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      document.documentElement.removeEventListener("mouseleave", leave);
      window.removeEventListener("keydown", esc);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setDrag(null);
      if (!moved.current) return;
      const to = ins > from ? ins - 1 : ins;
      if (to !== from) onMoveRef.current(from, to);
      // swallow the click that follows the drag
      const kill = (ce: MouseEvent) => {
        ce.stopPropagation();
        ce.preventDefault();
      };
      window.addEventListener("click", kill, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", kill, { capture: true }), 0);
    };
    /** End the drag without moving anything. */
    function cancel() {
      moved.current = false;
      up();
    }
    const esc = (ke: KeyboardEvent) => {
      if (ke.key === "Escape") cancel();
    };
    // the pointer left the window with the button up: no pointerup will ever arrive
    const leave = (me: MouseEvent) => {
      if (me.buttons === 0) cancel();
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    document.documentElement.addEventListener("mouseleave", leave);
    window.addEventListener("keydown", esc);
  };

  /** Style for item i of n: a 2-px bar before/after it where the dragged item would land. */
  const indicator = (i: number, n: number): React.CSSProperties | undefined => {
    if (!drag) return undefined;
    const { from, ins } = drag;
    const style: React.CSSProperties = {};
    if (i === from) style.opacity = 0.45;
    const noop = ins === from || ins === from + 1;
    if (!noop) {
      if (ins === i) style.boxShadow = axis === "y" ? `inset 0 3px 0 0 ${BAR}` : `inset 3px 0 0 0 ${BAR}`;
      else if (ins === n && i === n - 1) style.boxShadow = axis === "y" ? `inset 0 -3px 0 0 ${BAR}` : `inset -3px 0 0 0 ${BAR}`;
    }
    return style;
  };

  const attrs = (i: number) => ({ "data-reorder-group": group, "data-reorder-index": i });

  return { start, indicator, attrs, dragging: drag };
}
