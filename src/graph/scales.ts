import { scaleLinear, scaleLog, scaleSymlog } from "d3-scale";
import type { AxisFormat, AxisScale } from "../types";
import { dateTicks, formatDate } from "./dates";

/** True for logarithmic axes (log 10 / log 2), which cannot show values ≤ 0. A symmetric log axis can. */
export function isLogScale(scale: AxisScale | undefined): boolean {
  return scale === "log10" || scale === "log2";
}

/** Symmetric log transform: sign(v)·log10(1 + |v| / c) (linear near 0, logarithmic far from it). */
export function symlog(v: number, c = 1): number {
  return Math.sign(v) * Math.log10(1 + Math.abs(v) / c);
}
export function symlogInverse(t: number, c = 1): number {
  return Math.sign(t) * c * (Math.pow(10, Math.abs(t)) - 1);
}
const symC = (fmt: AxisFormat) => (fmt.symlogConstant && fmt.symlogConstant > 0 && Number.isFinite(fmt.symlogConstant) ? fmt.symlogConstant : 1);

/** Nice end for a symmetric log axis: 0, or ± c × a power of ten, at or beyond v. */
function symlogNice(v: number, c: number, up: boolean): number {
  if (v === 0) return 0;
  const a = Math.abs(v);
  if (a <= c) return Math.sign(v) * c;
  const k = Math.log10(a / c);
  const e = (v > 0) === up ? Math.ceil(k - 1e-9) : Math.floor(k + 1e-9);
  return Math.sign(v) * c * Math.pow(10, Math.max(0, e));
}

function symlogDomain(fmt: AxisFormat, dataLo: number, dataHi: number, opts: BuildOpts): [number, number] {
  const c = symC(fmt);
  let lo = Number.isFinite(dataLo) ? Math.max(-1e300, dataLo) : 0;
  let hi = Number.isFinite(dataHi) ? Math.min(1e300, dataHi) : 1;
  if (!fmt.auto) {
    lo = Math.min(fmt.min, fmt.max);
    hi = Math.max(fmt.min, fmt.max);
    if (!Number.isFinite(lo)) lo = 0;
    if (!Number.isFinite(hi) || hi <= lo) hi = lo + c;
    return [lo, hi];
  }
  if (opts.includeZero) (lo = Math.min(0, lo)), (hi = Math.max(0, hi));
  if (hi === lo) (lo = Math.min(lo, 0)), (hi = Math.max(hi, 0) || c);
  lo = lo < 0 ? symlogNice(lo, c, false) : 0;
  hi = hi > 0 ? symlogNice(hi, c, true) : 0;
  if (hi <= lo) hi = lo + c;
  const t0 = symlog(lo, c);
  const t1 = symlog(hi, c);
  if (opts.headroom) hi = symlogInverse(t1 + (t1 - t0) * opts.headroom, c);
  if (opts.headroomLow) lo = symlogInverse(t0 - (t1 - t0) * opts.headroomLow, c);
  return [lo, hi];
}

/** Ticks of a symmetric log axis: 0 and ± c × powers of ten (thinned to fit), with 2–9 × minor ticks. */
function symlogTicks(fmt: AxisFormat, lo: number, hi: number, length: number, vertical: boolean): { major: number[]; minor: number[] } {
  const c = symC(fmt);
  const maxAbs = Math.max(Math.abs(lo), Math.abs(hi));
  const eMax = maxAbs > c ? Math.floor(Math.log10(maxAbs / c) + 1e-9) : 0;
  const room = Math.max(2, Math.floor(length / (vertical ? 18 : 34)));
  const cand: number[] = [];
  for (let e = 0; e <= Math.min(eMax, 600); e++) cand.push(c * Math.pow(10, e));
  const all = [0, ...cand, ...cand.map((v) => -v)].filter((v) => v >= lo - 1e-9 * Math.abs(lo || 1) && v <= hi + 1e-9 * Math.abs(hi || 1));
  const step = Math.max(1, Math.ceil(all.length / room));
  const major: number[] = [];
  const minor: number[] = [];
  for (const v of all) {
    const e = v === 0 ? 0 : Math.round(Math.log10(Math.abs(v) / c));
    (e % step === 0 ? major : minor).push(v);
  }
  if (fmt.minorCount > 0)
    for (let e = 0; e <= Math.min(eMax, 600); e++)
      for (let k = 2; k <= 9; k++)
        for (const sgn of [1, -1]) {
          const v = sgn * k * c * Math.pow(10, e);
          if (v >= lo && v <= hi) minor.push(v);
        }
  return { major: major.sort((a, b) => a - b), minor };
}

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
  /** Extra room below the data (fraction of the range); used for brackets on reversed axes. */
  headroomLow?: number;
  pad?: number;
  tickCount?: number;
  /** Smallest positive data value (log axes ignore values ≤ 0). */
  minPositive?: number;
}

/** Resolve the axis domain (auto or manual) from the data extent. */
function resolveDomain(fmt: AxisFormat, dataLo: number, dataHi: number, opts: BuildOpts): [number, number] {
  const log = isLogScale(fmt.scale);
  const base = fmt.scale === "log2" ? 2 : 10;
  // keep extents well inside the double range so padding, headroom and ticks cannot overflow
  const LIM = 1e300;
  let lo = Number.isFinite(dataLo) ? Math.max(-LIM, Math.min(LIM, dataLo)) : dataLo;
  let hi = Number.isFinite(dataHi) ? Math.max(-LIM, Math.min(LIM, dataHi)) : dataHi;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = log ? 1 : 0;
    hi = log ? 100 : 1;
  }
  if (!log) {
    // subnormal or vanishing spans (e.g. 1e-310..2e-310) cannot be divided into ticks: treat as one value
    const mag = Math.max(Math.abs(lo), Math.abs(hi));
    if (hi !== lo && (hi - lo < 1e-290 || hi - lo <= mag * 1e-13)) hi = lo;
    if (Math.abs(lo) < 1e-290) lo = 0;
    if (Math.abs(hi) < 1e-290) hi = 0;
  }
  if (!fmt.auto) {
    lo = Math.min(fmt.min, fmt.max);
    hi = Math.max(fmt.min, fmt.max);
    if (log) {
      if (!(lo > 0)) lo = 1e-3;
      if (!(hi > lo)) hi = lo * base;
      lo = Math.max(1e-300, lo);
      hi = Math.min(1e300, Math.max(hi, lo * base));
    } else {
      if (!Number.isFinite(lo)) lo = 0;
      if (!Number.isFinite(hi)) hi = lo + 1;
      if (!(hi - lo > Math.max(Math.abs(lo), Math.abs(hi)) * 1e-13) || hi - lo < 1e-290) hi = lo + (Math.abs(lo) > 1e6 ? Math.abs(lo) * 0.1 : 1);
    }
    return [lo, hi];
  }
  if (log) {
    if (!(lo > 0)) lo = opts.minPositive && Number.isFinite(opts.minPositive) ? opts.minPositive : hi > 0 ? hi / base : 1;
    lo = Math.max(1e-300, lo);
    hi = Math.min(1e300, hi > lo ? hi : lo * base);
    lo = Math.pow(base, Math.floor(Math.log(lo) / Math.log(base) + 1e-9));
    hi = Math.pow(base, Math.ceil(Math.log(hi) / Math.log(base) - 1e-9));
    if (opts.headroom) hi *= Math.pow(base, Math.ceil(opts.headroom * 2));
    if (opts.headroomLow) lo = Math.max(1e-300, lo / Math.pow(base, Math.ceil(opts.headroomLow * 2)));
    if (hi <= lo) hi = lo * base;
    return [lo, hi];
  }
  if (opts.includeZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (hi === lo) {
    // a single value: a unit range, or a range proportional to the value for very large or small values
    const u = Math.abs(lo) > 1e6 || (lo !== 0 && Math.abs(lo) < 1e-3) ? Math.abs(lo) * 0.1 : 1;
    hi = lo + u;
    lo = lo - (opts.includeZero ? 0 : u);
    if (opts.includeZero) {
      lo = Math.min(0, lo);
      hi = Math.max(0, hi);
    }
  }
  // data that never go below zero (times, doses, concentrations) never get a negative axis from padding
  const nonNegative = lo >= 0;
  if (opts.pad && hi > lo) {
    const span = hi - lo;
    if (!(opts.includeZero && lo === 0)) lo -= span * opts.pad;
    hi += span * opts.pad;
    if (nonNegative) lo = Math.max(0, lo);
  }
  if (opts.headroom) hi = hi + (hi - lo) * opts.headroom;
  if (opts.headroomLow) lo = lo - (hi - lo) * opts.headroomLow;
  let [nlo, nhi] = scaleLinear().domain([lo, hi]).nice(opts.tickCount ?? 6).domain() as [number, number];
  if (nonNegative && !opts.headroomLow && nlo < 0) nlo = 0;
  return [nlo, nhi];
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

/**
 * Log-axis ticks. Without a fixed interval, labelled powers are thinned (every 2nd, 3rd, … power)
 * so that they fit along `length` points; the skipped powers stay as minor ticks.
 */
function logTicks(fmt: AxisFormat, lo: number, hi: number, length = Infinity, vertical = true): { major: number[]; minor: number[] } {
  const base = fmt.scale === "log2" ? 2 : 10;
  const eps = (hi - lo) * 1e-9;
  const e0 = Math.ceil(Math.log(lo) / Math.log(base) - 1e-9);
  const e1 = Math.floor(Math.log(hi) / Math.log(base) + 1e-9);
  const fixed = fmt.major && fmt.major >= 1 ? Math.round(fmt.major) : 0;
  const room = Math.max(2, Math.floor(length / (vertical ? 18 : 30)));
  const step = fixed || Math.max(1, Math.ceil((e1 - e0 + 1) / room));
  const major: number[] = [];
  const minor: number[] = [];
  const first = fixed ? e0 : Math.ceil(e0 / step) * step;
  for (let e = first; e <= e1; e += step) major.push(Math.pow(base, e));
  if (!fixed && step > 1) for (let e = e0; e <= e1; e++) if ((e - first) % step !== 0) minor.push(Math.pow(base, e));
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
  if (fmt.scale === "symlog") {
    const domain = symlogDomain(fmt, dataLo, dataHi, opts);
    let [r0, r1] = vertical ? [length, 0] : [0, length];
    if (fmt.reverse) [r0, r1] = [r1, r0];
    const s = scaleSymlog().constant(symC(fmt)).domain(domain).range([r0, r1]);
    const t = symlogTicks(fmt, domain[0], domain[1], length, vertical);
    return { map: (v) => s(v), domain, major: t.major, minor: t.minor, log: false };
  }
  const domain = resolveDomain(fmt, dataLo, dataHi, opts);
  const [lo, hi] = domain;
  const log = isLogScale(fmt.scale);
  // Pixel range: vertical axes run bottom (length) → top (0)
  let r0 = vertical ? length : 0;
  let r1 = vertical ? 0 : length;
  if (fmt.reverse) [r0, r1] = [r1, r0];

  if (log) {
    const base = fmt.scale === "log2" ? 2 : 10;
    const s = scaleLog().base(base).domain([lo, hi]).range([r0, r1]);
    const t = logTicks(fmt, lo, hi, length, vertical);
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
  if (fmt.numberFormat === "date" && !(fmt.major && fmt.major > 0)) {
    // date axis: ticks on whole days, weeks, months or years
    const major = dateTicks(lo, hi, Math.max(2, Math.round(length / (vertical ? 30 : 70))), fmt.dateBase ?? "spreadsheet");
    if (major.length) return { map: (v) => s(v), domain, major, minor: [], log: false };
  }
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

/** Power of ten and mantissa of a value (1 ≤ |mantissa| < 10), robust to rounding (9.9999999 → 1 × 10^(e+1)). */
function splitExp(v: number): { m: number; e: number } {
  let e = Math.floor(Math.log10(Math.abs(v)) + 1e-12);
  let m = Number((v / Math.pow(10, e)).toPrecision(12));
  if (Math.abs(m) >= 10) {
    e += 1;
    m = Number((v / Math.pow(10, e)).toPrecision(12));
  }
  return { m, e };
}

/** Fewest mantissa decimals (0–8) that show each of the values exactly in a×10^b form. */
function mantissaDecimals(vals: number[]): number {
  return autoDecimals(vals.filter((v) => v !== 0 && Number.isFinite(v)).map((v) => splitExp(v).m));
}

const SI = ["p", "n", "µ", "m", "", "k", "M", "G", "T"];
const siExp = (v: number) => Math.max(-4, Math.min(4, Math.floor(Math.log10(Math.abs(v)) / 3 + 1e-12)));
/** 1500 → "1.5k", 0.002 → "2m", using SI prefixes from pico to tera. */
export function siFormat(v: number, decimals: number | null): string {
  if (v === 0) return "0";
  const e3 = siExp(v);
  const m = v / Math.pow(1000, e3);
  const s = decimals !== null ? m.toFixed(decimals) : String(Number(m.toPrecision(3)));
  return s + SI[e3 + 4];
}

/** SI label with automatic precision: enough decimals that every tick is shown exactly (trailing zeros dropped). */
function siAuto(v: number, ticks: number[]): string {
  if (v === 0) return "0";
  const d = autoDecimals([...ticks, v].filter((t) => t !== 0 && Number.isFinite(t)).map((t) => Number((t / Math.pow(1000, siExp(t))).toPrecision(12))));
  const e3 = siExp(v);
  return String(Number((v / Math.pow(1000, e3)).toFixed(d))) + SI[e3 + 4];
}

/** A data value shown as a label (heat-map cells, pie slices): 3 significant digits in the axis's number format. */
export function valueLabel(v: number, fmt: AxisFormat): string {
  const r = Number(v.toPrecision(3));
  return formatTick(r, { ...fmt, scale: "linear" }, [r]);
}

/** Format a tick label (rich text: may contain ^{…} superscripts). */
export function formatTick(v: number, fmt: AxisFormat, ticks: number[], opts: { percentAxis?: boolean } = {}): string {
  let body: string;
  const nf = fmt.numberFormat ?? "auto";
  const all = ticks.includes(v) ? ticks : [...ticks, v];
  if (nf === "date") return `${fmt.prefix ?? ""}${formatDate(v, fmt.dateFormat ?? "auto", fmt.dateBase ?? "spreadsheet", ticks)}${fmt.suffix ?? ""}`;
  if (nf === "auto") {
    if (fmt.scale === "log10") {
      const e = Math.round(Math.log10(v));
      if (Math.abs(v - Math.pow(10, e)) < 1e-9 * Math.abs(v)) body = e >= 0 && e <= 3 ? String(Math.pow(10, e)) : `10^{${e}}`;
      else body = String(Number(v.toPrecision(6)));
    } else if (fmt.scale === "log2") body = String(Number(v.toPrecision(6)));
    else {
      const a = Math.abs(v);
      if (a !== 0 && ((a >= 1e6 && !(fmt.thousands && a < 1e15)) || a < 1e-4)) {
        // precision from the tick step, so neighbouring ticks never share a label
        const { m, e } = splitExp(v);
        const d = mantissaDecimals(all.filter((t) => Math.abs(t) >= 1e6 || (t !== 0 && Math.abs(t) < 1e-4)));
        body = `${Number(m.toFixed(d))}×10^{${e}}`;
      } else body = String(Number(v.toPrecision(10)));
    }
    if (fmt.thousands) body = withThousands(body);
  } else if (nf === "decimal") {
    const d = fmt.decimals ?? autoDecimals(ticks);
    body = v.toFixed(d);
    if (fmt.thousands) body = withThousands(body);
  } else if (nf === "percent") {
    // values that are already percentages (a 0–100 axis) are not multiplied by 100 again
    const k = opts.percentAxis ? 1 : 100;
    const d = fmt.decimals ?? Math.max(0, autoDecimals(ticks.map((t) => t * k)));
    body = `${(v * k).toFixed(d)}%`;
  } else if (nf === "scientific" || nf === "exponential") {
    if (v === 0) body = "0";
    else {
      const { m, e } = splitExp(v);
      const ms = m.toFixed(fmt.decimals ?? mantissaDecimals(all));
      body = nf === "scientific" ? `${ms}E${e}` : `${ms}e${e >= 0 ? "+" : ""}${e}`;
    }
  } else if (nf === "si") {
    body = fmt.decimals !== null && fmt.decimals !== undefined ? siFormat(v, fmt.decimals) : siAuto(v, ticks);
  } else {
    // power of ten
    if (v === 0) body = "0";
    else {
      const { m, e } = splitExp(v);
      const d = fmt.decimals ?? mantissaDecimals(all);
      body = Math.abs(Math.abs(m) - 1) < 1e-9 ? `${m < 0 ? "-" : ""}10^{${e}}` : `${m.toFixed(d)}×10^{${e}}`;
    }
  }
  return `${fmt.prefix ?? ""}${body}${fmt.suffix ?? ""}`;
}
