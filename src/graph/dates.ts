/**
 * Date / time axes. Dates are stored as plain numbers: spreadsheet serial days (day 1 = 1900-01-01,
 * fractions are times of day; the default) or seconds since 1970-01-01 ("unix"). All calendar
 * arithmetic is done in UTC so a graph looks the same in every time zone.
 */
import type { DateFormat } from "../types";

export type DateBase = "spreadsheet" | "unix";

const DAY = 86400000;
/** Serial day number of 1970-01-01 in the spreadsheet (1900) date system. */
const SERIAL_1970 = 25569;

export function dateToMs(v: number, base: DateBase = "spreadsheet"): number {
  return base === "unix" ? v * 1000 : (v - SERIAL_1970) * DAY;
}

export function msToDate(ms: number, base: DateBase = "spreadsheet"): number {
  return base === "unix" ? ms / 1000 : ms / DAY + SERIAL_1970;
}

type Step = { unit: "ms" | "day" | "week" | "month" | "year"; k: number; approx: number };
const H = 3600000;
const STEPS: Step[] = [
  ...[1000, 5000, 15000, 30000, 60000, 300000, 900000, 1800000, H, 3 * H, 6 * H, 12 * H].map((k) => ({ unit: "ms" as const, k, approx: k })),
  { unit: "day", k: 1, approx: DAY },
  { unit: "day", k: 2, approx: 2 * DAY },
  { unit: "week", k: 1, approx: 7 * DAY },
  { unit: "week", k: 2, approx: 14 * DAY },
  ...[1, 2, 3, 6].map((k) => ({ unit: "month" as const, k, approx: k * 30.44 * DAY })),
  ...[1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].map((k) => ({ unit: "year" as const, k, approx: k * 365.25 * DAY })),
];

/** The tick step (in ms, approximate for months and years) chosen for a span: at most `count` ticks. */
function chooseStep(spanMs: number, count: number): Step {
  const want = spanMs / Math.max(1, count);
  return STEPS.find((s) => s.approx >= want) ?? STEPS[STEPS.length - 1];
}

/** Tick positions (in the stored date units) between lo and hi, on calendar boundaries (days, weeks, months, years). */
export function dateTicks(lo: number, hi: number, count: number, base: DateBase = "spreadsheet"): number[] {
  let a = dateToMs(Math.min(lo, hi), base);
  let b = dateToMs(Math.max(lo, hi), base);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return [];
  // keep inside the range JavaScript dates can represent
  const LIM = 8.64e15;
  a = Math.max(-LIM, a);
  b = Math.min(LIM, b);
  if (b <= a) return [msToDate(a, base)];
  const step = chooseStep(b - a, count);
  const out: number[] = [];
  const push = (ms: number) => ms >= a - 1 && ms <= b + 1 && out.push(msToDate(ms, base));
  if (step.unit === "ms" || step.unit === "day") {
    const k = step.unit === "day" ? step.k * DAY : step.k;
    for (let t = Math.ceil(a / k) * k; t <= b && out.length < 1000; t += k) push(t);
  } else if (step.unit === "week") {
    // weeks start on Monday (1970-01-01 was a Thursday, so Mondays are 4 days after multiples of 7 days)
    const k = 7 * DAY * step.k;
    const mon = 4 * DAY;
    for (let t = Math.ceil((a - mon) / k) * k + mon; t <= b && out.length < 1000; t += k) push(t);
  } else {
    const d = new Date(a);
    let y = d.getUTCFullYear();
    let m = step.unit === "month" ? Math.floor(d.getUTCMonth() / step.k) * step.k : 0;
    if (step.unit === "year") y = Math.floor(y / step.k) * step.k;
    for (let guard = 0; guard < 2000; guard++) {
      // (Date.UTC maps years 0–99 to 1900–1999, so the year is set separately)
      const dd = new Date(0);
      dd.setUTCFullYear(y, m, 1);
      const t = dd.getTime();
      if (t > b) break;
      push(t);
      if (step.unit === "month") {
        m += step.k;
        if (m >= 12) (y += Math.floor(m / 12)), (m %= 12);
      } else y += step.k;
    }
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Label of one date value. `ticks` (the axis's other ticks) picks the automatic style. */
export function formatDate(v: number, fmt: DateFormat = "auto", base: DateBase = "spreadsheet", ticks: number[] = []): string {
  const ms = dateToMs(v, base);
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return String(v);
  const d = new Date(ms);
  const Y = d.getUTCFullYear();
  const M = d.getUTCMonth();
  const D = d.getUTCDate();
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${d.getUTCSeconds() ? `:${pad(d.getUTCSeconds())}` : ""}`;
  const iso = `${Y}-${pad(M + 1)}-${pad(D)}`;
  let f = fmt;
  if (f === "auto") {
    const sorted = [...ticks].sort((p, q) => p - q);
    const stepMs = sorted.length > 1 ? Math.abs(dateToMs(sorted[1], base) - dateToMs(sorted[0], base)) : DAY;
    const spanMs = sorted.length > 1 ? dateToMs(sorted[sorted.length - 1], base) - dateToMs(sorted[0], base) : 0;
    f = stepMs >= 360 * DAY ? "year" : stepMs >= 28 * DAY ? "monthYear" : stepMs >= DAY ? "iso" : spanMs < DAY ? "time" : "dateTime";
  }
  switch (f) {
    case "dmy":
      return `${pad(D)}/${pad(M + 1)}/${Y}`;
    case "mdy":
      return `${pad(M + 1)}/${pad(D)}/${Y}`;
    case "dayMonth":
      return `${D} ${MONTHS[M]}`;
    case "monthYear":
      return `${MONTHS[M]} ${Y}`;
    case "month":
      return MONTHS[M];
    case "year":
      return String(Y);
    case "time":
      return time;
    case "dateTime":
      return `${iso} ${time}`;
    default:
      return iso;
  }
}

export const DATE_FORMATS: Array<{ value: DateFormat; label: string }> = [
  { value: "auto", label: "Automatic" },
  { value: "iso", label: "2024-03-15" },
  { value: "dmy", label: "15/03/2024" },
  { value: "mdy", label: "03/15/2024" },
  { value: "dayMonth", label: "15 Mar" },
  { value: "monthYear", label: "Mar 2024" },
  { value: "month", label: "Mar" },
  { value: "year", label: "2024" },
  { value: "time", label: "14:30" },
  { value: "dateTime", label: "2024-03-15 14:30" },
];
