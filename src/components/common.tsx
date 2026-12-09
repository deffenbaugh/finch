import React from "react";
import { X } from "lucide-react";
import type { TableKind } from "../types";

/** Small sheet icons for each table type. */
export function TableIcon({ kind, size = 14 }: { kind: TableKind; size?: number }) {
  const s = size;
  const c = { xy: "#2e7d32", column: "#1565c0", grouped: "#6a1b9a", contingency: "#c62828", survival: "#ef6c00", nested: "#00838f", multivar: "#5d4037" }[kind];
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" style={{ flexShrink: 0 }}>
      <rect x="1" y="1.5" width="14" height="13" rx="1.5" fill="white" stroke={c} strokeWidth="1.2" />
      {kind === "xy" && (
        <>
          <rect x="1.6" y="2.1" width="3.6" height="11.8" fill={c} opacity="0.25" />
          <line x1="5.2" y1="2" x2="5.2" y2="14" stroke={c} />
          <line x1="10" y1="2" x2="10" y2="14" stroke={c} strokeWidth="0.6" />
        </>
      )}
      {kind === "column" && [5, 8, 11].map((x) => <line key={x} x1={x} y1="2" x2={x} y2="14" stroke={c} strokeWidth="0.8" />)}
      {kind === "grouped" && (
        <>
          <rect x="1.6" y="2.1" width="3.4" height="11.8" fill={c} opacity="0.2" />
          {[5, 9.5].map((x) => <line key={x} x1={x} y1="2" x2={x} y2="14" stroke={c} strokeWidth="0.9" />)}
          {[6, 10].map((y) => <line key={y} x1="1" y1={y} x2="15" y2={y} stroke={c} strokeWidth="0.6" />)}
        </>
      )}
      {kind === "contingency" && (
        <>
          <line x1="8" y1="2" x2="8" y2="14" stroke={c} />
          <line x1="1" y1="8" x2="15" y2="8" stroke={c} />
        </>
      )}
      {kind === "nested" && (
        <>
          {[6, 10].map((x) => <line key={x} x1={x} y1="2" x2={x} y2="14" stroke={c} strokeWidth="1" />)}
          {[4, 8, 12].map((x) => <line key={x} x1={x} y1="5" x2={x} y2="14" stroke={c} strokeWidth="0.5" />)}
          <line x1="1" y1="5" x2="15" y2="5" stroke={c} strokeWidth="0.6" />
        </>
      )}
      {kind === "multivar" && (
        <>
          {[4.5, 8, 11.5].map((x) => <line key={x} x1={x} y1="2" x2={x} y2="14" stroke={c} strokeWidth="0.8" />)}
          {[5, 8, 11].map((y) => <line key={y} x1="1" y1={y} x2="15" y2={y} stroke={c} strokeWidth="0.5" />)}
        </>
      )}
      {kind === "survival" && <path d="M2.5 4H6V7H9V10H12.5V12.5" fill="none" stroke={c} strokeWidth="1.3" />}
    </svg>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0);
}

/** True while a modal dialog is open (page-level key handlers then stay out of the way). */
export function isModalOpen(): boolean {
  return typeof document !== "undefined" && !!document.querySelector('[aria-modal="true"]');
}

/** True when keys typed into `target` belong to a text field (not the grid's hidden clipboard field). */
export function isTextTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (el.dataset?.gridClipboard) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || !!el.isContentEditable;
}

/** Page-level shortcut handlers (grid, graph editor) ignore keys while a dialog is open or a text field has focus. */
export function shouldIgnorePageKey(e: { target: EventTarget | null }): boolean {
  return isModalOpen() || isTextTarget(e.target) || (typeof document !== "undefined" && isTextTarget(document.activeElement));
}

/** Enter / Tab pressed while an input method (Japanese, Chinese…) is still composing text. */
export function isComposingKey(e: React.KeyboardEvent | KeyboardEvent): boolean {
  const ne = ("nativeEvent" in e ? e.nativeEvent : e) as KeyboardEvent;
  return !!ne.isComposing || ne.keyCode === 229;
}

export function Modal({ title, onClose, children, width = 720, footer }: { title: string; onClose: () => void; children: React.ReactNode; width?: number; footer?: React.ReactNode }) {
  const boxRef = React.useRef<HTMLDivElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = React.useId();

  // Move focus into the dialog on open; give it back to where it was on close.
  React.useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const box = boxRef.current;
    if (box && !box.contains(document.activeElement)) {
      const first = (bodyRef.current && focusables(bodyRef.current)[0]) ?? focusables(box)[0] ?? box;
      first.focus({ preventScroll: true });
    }
    return () => {
      const now = document.activeElement;
      if (prev && prev !== document.body && prev.isConnected && (!now || now === document.body)) prev.focus({ preventScroll: true });
    };
  }, []);

  // Escape when nothing in particular has focus (e.g. after clicking the dialog background).
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as Node | null;
      if (t && t !== document.body && t !== document.documentElement) return;
      const all = document.querySelectorAll('[aria-modal="true"]');
      if (all[all.length - 1] !== boxRef.current) return; // only the topmost dialog closes
      e.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const box = boxRef.current;
    // keys from popups portalled elsewhere (color picker…) are theirs to handle
    if (!box || !box.contains(e.target as Node)) return;
    e.stopPropagation(); // never reaches the grid or graph editor behind
    if (e.key === "Escape" && !isComposingKey(e)) {
      e.preventDefault();
      onCloseRef.current();
    } else if (e.key === "Tab") {
      const list = focusables(box);
      if (!list.length) return e.preventDefault();
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        list[list.length - 1].focus();
      } else if (!e.shiftKey && (i === -1 || i === list.length - 1)) {
        e.preventDefault();
        list[0].focus();
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={boxRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown} className="flex max-h-[90vh] flex-col overflow-hidden rounded-lg bg-white shadow-2xl outline-none" style={{ width }}>
        <div className="flex items-center justify-between border-b border-sp-border bg-gradient-to-b from-[#f7f9fc] to-[#e8eef6] px-4 py-2">
          <div id={titleId} className="font-semibold text-[#1d3557]">
            {title}
          </div>
          <button onClick={onClose} className="rounded p-1 hover:bg-black/5" aria-label="Close" title="Close (Esc)">
            <X size={16} />
          </button>
        </div>
        <div ref={bodyRef} className="flex-1 overflow-auto">
          {children}
        </div>
        {footer && <div className="flex justify-end gap-2 border-t border-sp-border bg-[#f6f8fb] px-4 py-2">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * A row's visible name for the controls in it (for screen readers): every input, select or
 * textarea inside `ref` that has no name of its own is labelled by the element with `labelId`.
 * (A wrapping <label> would also forward clicks on the name to the first control, such as a ▲ button.)
 */
export function useRowLabel(): { ref: React.RefObject<HTMLDivElement>; labelId: string } {
  const ref = React.useRef<HTMLDivElement>(null);
  const labelId = React.useId();
  React.useLayoutEffect(() => {
    ref.current?.querySelectorAll("input, select, textarea").forEach((el) => {
      if (!el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby") && !el.id) el.setAttribute("aria-labelledby", labelId);
    });
  });
  return { ref, labelId };
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="my-1.5 flex items-center justify-between gap-3 text-[12px]">
      <span className="text-[#3b4a5c]">{label}</span>
      {children}
    </label>
  );
}

/**
 * Numeric field with its own ▲▼ buttons. (The native WebKit number spinner
 * auto-repeats and can get "stuck" when the panel re-renders mid-click, making
 * the value run away as the mouse moves — so it is not used.)
 */
export function NumberInput({ value, onChange, step = 1, min, max, className = "", width = 70 }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; className?: string; width?: number }) {
  const [text, setText] = React.useState(String(value));
  const [focused, setFocused] = React.useState(false);
  React.useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  const clamp = (v: number) => {
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    return v;
  };
  const decimals = Math.max(0, (String(step).split(".")[1] ?? "").length);
  const commit = (s: string) => {
    const v = Number(s);
    if (s.trim() !== "" && Number.isFinite(v)) {
      const c = clamp(v);
      onChange(c);
      setText(String(c));
    } else setText(String(value));
  };
  const bump = (dir: number, mult = 1) => {
    const base = Number.isFinite(Number(text)) && text.trim() !== "" ? Number(text) : value;
    const v = clamp(Number((base + dir * step * mult).toFixed(decimals + 2)));
    const r = Number(v.toFixed(Math.max(decimals, (String(base).split(".")[1] ?? "").length)));
    setText(String(r));
    onChange(r);
  };
  return (
    <span className={`relative inline-flex items-stretch ${className}`} style={{ width }}>
      <input
        className="insp-input w-full pr-[15px]"
        inputMode="decimal"
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max)) onChange(v);
        }}
        onBlur={(e) => {
          setFocused(false);
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            bump(e.key === "ArrowUp" ? 1 : -1, e.shiftKey ? 10 : 1);
          }
        }}
      />
      <span className="absolute bottom-[1px] right-[1px] top-[1px] flex w-[13px] flex-col overflow-hidden rounded-r-[3px] border-l border-sp-border bg-[#f4f6f9]">
        {[1, -1].map((d) => (
          <button
            key={d}
            type="button"
            tabIndex={-1}
            aria-label={d > 0 ? "Increase" : "Decrease"}
            className="flex flex-1 items-center justify-center text-[#5b6b7d] hover:bg-[#dde6f0] active:bg-[#c9d6e6]"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => bump(d, e.shiftKey ? 10 : 1)}
          >
            <svg width="7" height="4" viewBox="0 0 7 4">
              <path d={d > 0 ? "M0 4 L3.5 0 L7 4Z" : "M0 0 L3.5 4 L7 0Z"} fill="currentColor" />
            </svg>
          </button>
        ))}
      </span>
    </span>
  );
}

export function TextInput({ value, onChange, placeholder, className = "", width, label }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; width?: number | string; /** Name for screen readers when no visible label is tied to it. */ label?: string }) {
  return <input className={`insp-input ${className}`} style={{ width }} value={value} placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)} />;
}

export function Select<T extends string | number>({ value, onChange, options, width, className = "", label }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: string }>; width?: number | string; className?: string; /** Name for screen readers when no visible label is tied to it. */ label?: string }) {
  return (
    <select
      aria-label={label}
      className={`insp-input ${className}`}
      style={{ width }}
      value={String(value)}
      onChange={(e) => {
        const o = options.find((x) => String(x.value) === e.target.value);
        if (o) onChange(o.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="my-1 flex cursor-default items-center gap-2 text-[12px]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
