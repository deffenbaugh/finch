import React from "react";
import { createPortal } from "react-dom";
import { Pipette } from "lucide-react";
import { PALETTES, SWATCHES, hexToRgb, hsvToRgb, isHexColor, rgbToHex, rgbToHsv } from "../lib/palettes";

const RECENT_KEY = "finch.recentColors";

function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string" && isHexColor(x)).slice(0, 16) : [];
  } catch {
    return [];
  }
}

function pushRecent(c: string) {
  if (!isHexColor(c)) return;
  const list = [c.toLowerCase(), ...loadRecent().filter((x) => x.toLowerCase() !== c.toLowerCase())].slice(0, 16);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

/** Hue/saturation disc with a separate brightness slider. */
function ColorWheel({ hsv, onChange, size = 150 }: { hsv: [number, number, number]; onChange: (hsv: [number, number, number]) => void; size?: number }) {
  const ref = React.useRef<HTMLCanvasElement | null>(null);
  React.useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const n = Math.round(size * dpr);
    cv.width = n;
    cv.height = n;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(n, n);
    const r0 = n / 2;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const dx = x - r0 + 0.5;
        const dy = y - r0 + 0.5;
        const d = Math.hypot(dx, dy);
        const i = (y * n + x) * 4;
        if (d > r0) {
          img.data[i + 3] = 0;
          continue;
        }
        const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
        const [r, g, b] = hsvToRgb(h, Math.min(1, d / r0), hsv[2]);
        img.data[i] = r;
        img.data[i + 1] = g;
        img.data[i + 2] = b;
        img.data[i + 3] = d > r0 - 1 ? Math.round(255 * (r0 - d)) : 255;
      }
    ctx.putImageData(img, 0, 0);
  }, [size, hsv[2]]);

  const pick = (e: React.PointerEvent | PointerEvent) => {
    const cv = ref.current;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    const dx = e.clientX - rect.left - rect.width / 2;
    const dy = e.clientY - rect.top - rect.height / 2;
    const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const s = Math.min(1, Math.hypot(dx, dy) / (rect.width / 2));
    onChange([h, s, hsv[2] || 1]);
  };
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    pick(e);
    const mv = (ev: PointerEvent) => pick(ev);
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  const a = (hsv[0] * Math.PI) / 180;
  const mx = size / 2 + Math.cos(a) * hsv[1] * (size / 2);
  const my = size / 2 + Math.sin(a) * hsv[1] * (size / 2);
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <canvas ref={ref} style={{ width: size, height: size, cursor: "crosshair" }} onPointerDown={down} />
      <div className="pointer-events-none absolute h-3 w-3 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: mx - 6, top: my - 6 }} />
    </div>
  );
}

interface PanelProps {
  value: string;
  onChange: (c: string) => void;
  allowNone?: boolean;
  onClose: () => void;
}

function ColorPanel({ value, onChange, allowNone, onClose }: PanelProps) {
  const valid = isHexColor(value);
  const [hsv, setHsv] = React.useState<[number, number, number]>(() => (valid ? rgbToHsv(...hexToRgb(value)) : [0, 0, 1]));
  const [hex, setHex] = React.useState(valid ? value : "");
  const recent = React.useMemo(loadRecent, []);
  const [tab, setTab] = React.useState<"swatches" | "wheel">("swatches");
  const lastPushed = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (isHexColor(value)) {
      setHex(value);
      const cur = rgbToHex(...hsvToRgb(...hsv));
      if (cur.toLowerCase() !== value.toLowerCase()) setHsv(rgbToHsv(...hexToRgb(value)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const choose = (c: string, close = false) => {
    onChange(c);
    if (c !== "none") lastPushed.current = c;
    if (close) {
      if (c !== "none") pushRecent(c);
      onClose();
    }
  };
  React.useEffect(
    () => () => {
      if (lastPushed.current) pushRecent(lastPushed.current);
    },
    [],
  );
  const setFromHsv = (n: [number, number, number]) => {
    setHsv(n);
    choose(rgbToHex(...hsvToRgb(...n)));
  };
  const rgb = valid ? hexToRgb(value) : [0, 0, 0];
  const eyeDropper = typeof window !== "undefined" && "EyeDropper" in window;

  return (
    <div className="w-[262px] select-none rounded-md border border-[#b7c3d1] bg-white p-2 text-[11px] shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
      <div className="mb-2 flex gap-1">
        {(["swatches", "wheel"] as const).map((k) => (
          <button key={k} className={`flex-1 rounded py-0.5 ${tab === k ? "bg-[#dbe6f3] font-semibold text-sp-navy" : "hover:bg-[#f0f4f9]"}`} onClick={() => setTab(k)}>
            {k === "swatches" ? "Palette" : "Color wheel"}
          </button>
        ))}
      </div>
      {tab === "swatches" ? (
        <>
          <div className="grid grid-cols-12 gap-[2px]">
            {SWATCHES.map((c) => (
              <button
                key={c}
                title={c}
                className={`h-[18px] w-[18px] rounded-[2px] border ${valid && value.toLowerCase() === c.toLowerCase() ? "border-black ring-1 ring-sp-blue" : "border-black/15"}`}
                style={{ background: c }}
                onClick={() => choose(c, true)}
              />
            ))}
          </div>
          <div className="mt-2 mb-0.5 text-[10px] font-semibold text-[#5b6b7d]">Scheme colors</div>
          <div className="max-h-[92px] overflow-y-auto pr-1">
            {Object.values(PALETTES).map((p) => (
              <div key={p.name} className="mb-[2px] flex gap-[2px]" title={p.name}>
                {p.colors.slice(0, 10).map((c, i) => (
                  <button key={i} className="h-3 flex-1 rounded-[2px] border border-black/10" style={{ background: c }} onClick={() => choose(c, true)} />
                ))}
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="flex items-center gap-3">
          <ColorWheel hsv={hsv} onChange={setFromHsv} />
          <div className="flex h-[150px] flex-col items-center">
            <span className="text-[9.5px] text-[#5b6b7d]">Bright</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={hsv[2]}
              onChange={(e) => setFromHsv([hsv[0], hsv[1], Number(e.target.value)])}
              style={{ writingMode: "vertical-lr", direction: "rtl", height: 120, width: 18 } as React.CSSProperties}
            />
          </div>
        </div>
      )}
      {recent.length > 0 && (
        <>
          <div className="mt-2 mb-0.5 text-[10px] font-semibold text-[#5b6b7d]">Recent</div>
          <div className="flex flex-wrap gap-[2px]">
            {recent.map((c) => (
              <button key={c} title={c} className="h-[16px] w-[16px] rounded-[2px] border border-black/15" style={{ background: c }} onClick={() => choose(c, true)} />
            ))}
          </div>
        </>
      )}
      <div className="mt-2 flex items-center gap-1">
        <div className="h-6 w-6 shrink-0 rounded border border-black/20" style={{ background: valid ? value : "repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0/8px 8px" }} />
        <span className="text-[#5b6b7d]">Hex</span>
        <input
          className="insp-input w-[70px] font-mono"
          value={hex}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            let v = e.target.value.trim();
            setHex(v);
            if (!v.startsWith("#")) v = "#" + v;
            if (isHexColor(v)) choose(v.toLowerCase());
          }}
        />
        {(["R", "G", "B"] as const).map((ch, i) => (
          <input
            key={ch}
            className="insp-input w-[34px] px-1 text-center"
            title={ch}
            value={rgb[i]}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              const n = Math.max(0, Math.min(255, Math.round(Number(e.target.value) || 0)));
              const c = [...rgb] as [number, number, number];
              c[i] = n;
              choose(rgbToHex(...c));
            }}
          />
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1">
        <label className="btn flex h-6 cursor-pointer items-center gap-1 px-2 text-[11px]" title="Open the macOS color panel (includes the eyedropper, color wheel, sliders and crayons)">
          <Pipette size={12} /> System picker…
          <input type="color" className="sr-only" value={valid ? value : "#000000"} onChange={(e) => choose(e.target.value)} />
        </label>
        {eyeDropper && (
          <button
            className="btn h-6 px-2 text-[11px]"
            title="Pick a color from the screen"
            onClick={async () => {
              try {
                const r = await new (window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper().open();
                choose(r.sRGBHex, true);
              } catch {
                /* cancelled */
              }
            }}
          >
            Eyedropper
          </button>
        )}
        {allowNone && (
          <button className="btn ml-auto h-6 px-2 text-[11px]" onClick={() => choose("none", true)}>
            None
          </button>
        )}
      </div>
    </div>
  );
}

/** A color swatch button that opens the full color picker in a popover. */
export function ColorButton({ value, onChange, allowNone, title, size = 20 }: { value: string; onChange: (c: string) => void; allowNone?: boolean; title?: string; size?: number }) {
  const [open, setOpen] = React.useState(false);
  const btn = React.useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = React.useState({ left: 0, top: 0 });
  React.useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const w = 266;
    const h = 330;
    let left = r.left;
    let top = r.bottom + 4;
    if (left + w > window.innerWidth - 6) left = window.innerWidth - w - 6;
    if (top + h > window.innerHeight - 6) top = Math.max(6, r.top - h - 4);
    setPos({ left, top });
  }, [open]);
  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  const none = !isHexColor(value);
  return (
    <>
      <button
        ref={btn}
        type="button"
        title={title ?? (none ? "None" : value)}
        className="shrink-0 rounded border border-[#9fb0c3] p-[2px] hover:border-sp-blue"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => setOpen((o) => !o)}
      >
        <div
          className="rounded-[2px]"
          style={{
            width: size,
            height: size - 6,
            background: none ? "linear-gradient(to top right, #fff calc(50% - 1px), #d33 50%, #fff calc(50% + 1px))" : value,
            border: "1px solid rgba(0,0,0,0.15)",
          }}
        />
      </button>
      {open &&
        createPortal(
          <div style={{ position: "fixed", left: pos.left, top: pos.top, zIndex: 1000 }}>
            <ColorPanel value={value} onChange={onChange} allowNone={allowNone} onClose={() => setOpen(false)} />
          </div>,
          document.body,
        )}
    </>
  );
}
