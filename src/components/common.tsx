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

export function Modal({ title, onClose, children, width = 720, footer }: { title: string; onClose: () => void; children: React.ReactNode; width?: number; footer?: React.ReactNode }) {
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex max-h-[90vh] flex-col overflow-hidden rounded-lg bg-white shadow-2xl" style={{ width }}>
        <div className="flex items-center justify-between border-b border-sp-border bg-gradient-to-b from-[#f7f9fc] to-[#e8eef6] px-4 py-2">
          <div className="font-semibold text-[#1d3557]">{title}</div>
          <button onClick={onClose} className="rounded p-1 hover:bg-black/5" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-auto">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-sp-border bg-[#f6f8fb] px-4 py-2">{footer}</div>}
      </div>
    </div>
  );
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

export function TextInput({ value, onChange, placeholder, className = "", width }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; width?: number | string }) {
  return <input className={`insp-input ${className}`} style={{ width }} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

export function Select<T extends string | number>({ value, onChange, options, width, className = "" }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: string }>; width?: number | string; className?: string }) {
  return (
    <select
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
