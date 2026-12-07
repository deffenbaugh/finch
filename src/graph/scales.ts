import { scaleLinear, scaleLog } from "d3-scale";
import type { AxisFormat } from "../types";

export interface AxisMap {
  /** Data value → pixel position along the axis. */
  map: (v: number) => number;
  domain: [number, number];
  major: number[];
  minor: number[];
  log: boolean;
  /** Pixel position of the gap centre for a discontinuous axis. */
  breakAt?: number;
  breakGap?: number;
}

interface BuildOpts {
  includeZero?: boolean;
  headroom?: number;
  pad?: number;
  tickCount?: number;
  /** Smallest positive data value (log axes ignore values ≤ 0). */
  minPositive?: number;
}

/** Resolve the axis domain (auto or manual) from the data extent. */
function resolveDomain(fmt: AxisFormat, dataLo: number, dataHi: number, opts: BuildOpts): [number, number] {
  const log = fmt.scale !== "linear";
  const base = fmt.scale === "log2" ? 2 : 10;
  let lo = dataLo;
  let hi = dataHi;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = log ? 1 : 0;
    hi = log ? 100 : 1;
  }
  if (!fmt.auto) {
    lo = Math.min(fmt.min, fmt.max);
    hi = Math.max(fmt.min, fmt.max);
    if (log) {
      if (lo <= 0) lo = 1e-3;
      if (hi <= lo) hi = lo * base;
    } else if (hi === lo) hi = lo + 1;
    return [lo, hi];
  }
  if (log) {
    if (!(lo > 0)) lo = opts.minPositive && Number.isFinite(opts.minPositive) ? opts.minPositive : hi > 0 ? hi / base : 1;
    hi = hi > lo ? hi : lo * base;
    lo = Math.pow(base, Math.floor(Math.log(lo) / Math.log(base) + 1e-9));
    hi = Math.pow(base, Math.ceil(Math.log(hi) / Math.log(base) - 1e-9));
    if (opts.headroom) hi *= Math.pow(base, Math.ceil(opts.headroom * 2));
    if (hi <= lo) hi = lo * base;
    return [lo, hi];
  }
  if (opts.includeZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (hi === lo) {
    hi = lo + 1;
    lo = lo - (opts.includeZero ? 0 : 1);
  }
  if (opts.pad && hi > lo) {
    const span = hi - lo;
    if (!(opts.includeZero && lo === 0)) lo -= span * opts.pad;
    hi += span * opts.pad;
  }
  if (opts.headroom) hi = hi + (hi - lo) * opts.headroom;
  const s = scaleLinear().domain([lo, hi]).nice(opts.tickCount ?? 6);
  return s.domain() as [number, number];
}

function linearTicks(fmt: AxisFormat, lo: number, hi: number, count: number): { major: number[]; minor: number[] } {
  const eps = Math.abs(hi - lo) * 1e-9;
  const major: number[] = [];
  const minor: number[] = [];
  if (fmt.major && fmt.major > 0 && (hi - lo) / fmt.major <= 500) {
    const start = Math.ceil((lo - eps) / fmt.major) * fmt.major;
    for (let v = start; v <= hi + eps; v += fmt.major) major.push(Math.abs(v) < eps ? 0 : Number(v.toPrecision(12)));
  } else major.push(...scaleLinear().domain([lo, hi]).ticks(Math.max(2, count)));
  if (fmt.minorCount > 0 && major.length > 1) {
    const step = major[1] - major[0];
    const sub = step / (fmt.minorCount + 1);
    for (let v = major[0] - step; v <= hi + eps; v += step)
      for (let k = 1; k <= fmt.minorCount; k++) {
        const m = v + k * sub;
        if (m >= lo - eps && m <= hi + eps) minor.push(m);
      }
  }
  return { major, minor };
}

function logTicks(fmt: AxisFormat, lo: number, hi: number): { major: number[]; minor: number[] } {
  const base = fmt.scale === "log2" ? 2 : 10;
  const eps = (hi - lo) * 1e-9;
  const step = fmt.major && fmt.major >= 1 ? Math.round(fmt.major) : 1;
  const e0 = Math.ceil(Math.log(lo) / Math.log(base) - 1e-9);
  const e1 = Math.floor(Math.log(hi) / Math.log(base) + 1e-9);
  const major: number[] = [];
  const minor: number[] = [];
  for (let e = e0; e <= e1; e += step) major.push(Math.pow(base, e));
  if (fmt.minorCount > 0 && base === 10)
    for (let e = e0 - 1; e <= e1; e++)
      for (let k = 2; k <= 9; k++) {
        const v = k * Math.pow(10, e);
        if (v >= lo - eps && v <= hi + eps) minor.push(v);
      }
  if (fmt.minorCount > 0 && base === 2)
    for (let e = e0 - 1; e <= e1; e++)
      for (let k = 1; k <= fmt.minorCount; k++) {
        const v = Math.pow(2, e) * (1 + k / (fmt.minorCount + 1));
        if (v >= lo - eps && v <= hi + eps) minor.push(v);
      }
  return { major, minor };
}

/**
 * Build an axis mapping. `length` is the axis length in points; vertical
 * axes map larger values upward (pixel 0 = top).
 */
export function buildAxis(fmt: AxisFormat, dataLo: number, dataHi: number, length: number, vertical: boolean, opts: BuildOpts = {}): AxisMap {
  const count = opts.tickCount ?? 6;
  const domain = resolveDomain(fmt, dataLo, dataHi, opts);
  const [lo, hi] = domain;
  const log = fmt.scale !== "linear";
  // Pixel range: vertical axes run bottom (length) → top (0)
  let r0 = vertical ? length : 0;
  let r1 = vertical ? 0 : length;
  if (fmt.reverse) [r0, r1] = [r1, r0];

  if (log) {
    const base = fmt.scale === "log2" ? 2 : 10;
    const s = scaleLog().base(base).domain([lo, hi]).range([r0, r1]);
    const t = logTicks(fmt, lo, hi);
    return { map: (v) => (v > 0 ? s(v) : r0), domain, major: t.major, minor: t.minor, log: true };
  }

  const bFrom = Math.min(fmt.breakFrom, fmt.breakTo);
  const bTo = Math.max(fmt.breakFrom, fmt.breakTo);
  if (fmt.breakEnabled && bFrom > lo && bTo < hi && bTo > bFrom) {
    // Discontinuous axis: two linear segments separated by a small gap
    const gap = 8;
    const pos = Math.min(0.85, Math.max(0.15, fmt.breakPosition));
    const split = r0 + (r1 - r0) * pos;
    const dir = Math.sign(r1 - r0) || 1;
    const lower = scaleLinear().domain([lo, bFrom]).range([r0, split - (dir * gap) / 2]);
    const upper = scaleLinear().domain([bTo, hi]).range([split + (dir * gap) / 2, r1]);
    const tl = linearTicks({ ...fmt, major: fmt.major }, lo, bFrom, Math.max(2, Math.round(count * pos)));
    const tu = linearTicks({ ...fmt, major: fmt.major }, bTo, hi, Math.max(2, Math.round(count * (1 - pos))));
    const map = (v: number) => (v <= bFrom ? lower(v) : v >= bTo ? upper(v) : split);
    return {
      map,
      domain,
      major: [...tl.major.filter((v) => v <= bFrom), ...tu.major.filter((v) => v >= bTo)],
      minor: [...tl.minor.filter((v) => v <= bFrom), ...tu.minor.filter((v) => v >= bTo)],
      log: false,
      breakAt: split,
      breakGap: gap,
    };
  }
  const s = scaleLinear().domain([lo, hi]).range([r0, r1]);
  const t = linearTicks(fmt, lo, hi, count);
  return { map: (v) => s(v), domain, major: t.major, minor: t.minor, log: false };
}

function withThousands(s: string): string {
  const [int, frac] = s.split(".");
  const neg = int.startsWith("-");
  const digits = neg ? int.slice(1) : int;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + grouped + (frac !== undefined ? "." + frac : "");
}

/** Decimal places that distinguish the given tick values. */
/** Fewest decimals (0–8) that show every tick exactly (0.25-steps need 2, not 1). */
function autoDecimals(ticks: number[]): number {
  if (!ticks.length) return 0;
  for (let d = 0; d < 8; d++) if (ticks.every((v) => Math.abs(Number(v.toFixed(d)) - v) <= Math.abs(v) * 1e-9 + 1e-12)) return d;
  return 8;
}

const SI = ["p", "n", "µ", "m", "", "k", "M", "G", "T"];
/** 1500 → "1.5k", 0.002 → "2m", using SI prefixes from pico to tera. */
export function siFormat(v: number, decimals: number | null): string {
  if (v === 0) return "0";
  const e3 = Math.max(-4, Math.min(4, Math.floor(Math.log10(Math.abs(v)) / 3 + 1e-12)));
  const m = v / Math.pow(1000, e3);
  const s = decimals !== null ? m.toFixed(decimals) : String(Number(m.toPrecision(3)));
  return s + SI[e3 + 4];
}

/** A data value shown as a label (heat-map cells, pie slices): 3 significant digits in the axis's number format. */
export function valueLabel(v: number, fmt: AxisFormat): string {
  const r = Number(v.toPrecision(3));
  return formatTick(r, { ...fmt, scale: "linear" }, [r]);
}

/** Format a tick label (rich text: may contain ^{…} superscripts). */
export function formatTick(v: number, fmt: AxisFormat, ticks: number[]): string {
  let body: string;
  const nf = fmt.numberFormat ?? "auto";
  if (nf === "auto") {
    if (fmt.scale === "log10") {
      const e = Math.round(Math.log10(v));
      if (Math.abs(v - Math.pow(10, e)) < 1e-9 * Math.abs(v)) body = e >= 0 && e <= 3 ? String(Math.pow(10, e)) : `10^{${e}}`;
      else body = String(Number(v.toPrecision(6)));
    } else if (fmt.scale === "log2") body = String(Number(v.toPrecision(6)));
    else {
      const a = Math.abs(v);
      if (a !== 0 && ((a >= 1e6 && !(fmt.thousands && a < 1e15)) || a < 1e-4)) {
        const [m, e] = v.toExponential(2).split("e");
        body = `${Number(m)}×10^{${Number(e)}}`;
      } else body = String(Number(v.toPrecision(10)));
    }
    if (fmt.thousands) body = withThousands(body);
  } else if (nf === "decimal") {
    const d = fmt.decimals ?? autoDecimals(ticks);
    body = v.toFixed(d);
    if (fmt.thousands) body = withThousands(body);
  } else if (nf === "percent") {
    const d = fmt.decimals ?? Math.max(0, autoDecimals(ticks.map((t) => t * 100)));
    body = `${(v * 100).toFixed(d)}%`;
  } else if (nf === "scientific" || nf === "exponential") {
    const d = fmt.decimals ?? 1;
    const [m, e] = v.toExponential(d).split("e");
    body = v === 0 ? "0" : nf === "scientific" ? `${m}E${Number(e)}` : `${m}e${Number(e) >= 0 ? "+" : ""}${Number(e)}`;
  } else if (nf === "si") {
    body = siFormat(v, fmt.decimals);
  } else {
    // power of ten
    if (v === 0) body = "0";
    else {
      const e = Math.floor(Math.log10(Math.abs(v)) + 1e-12);
      const m = v / Math.pow(10, e);
      const d = fmt.decimals ?? 1;
      body = Math.abs(Math.abs(m) - 1) < 1e-9 ? `${m < 0 ? "-" : ""}10^{${e}}` : `${m.toFixed(d)}×10^{${e}}`;
    }
  }
  return `${fmt.prefix ?? ""}${body}${fmt.suffix ?? ""}`;
}
