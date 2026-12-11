/**
 * Journal figure specifications and a checker that reads an exported figure (its SVG) at its final printed
 * size: text sizes, line widths, fonts, width and height. Specifications change: each one carries the page
 * to check, and the checker's messages say "check the journal's current instructions" where it matters.
 */
import type { GraphFormat, GraphSpec } from "../types";
import { MM_PER_PT, svgSize } from "./export";
import { autoGraphTitleSize } from "./styles";

export interface JournalSpec {
  id: string;
  name: string;
  /** Usual figure widths. */
  widths: { label: string; mm: number }[];
  /** Any width between these is accepted (otherwise the figure should match one of `widths`). */
  widthRange?: [number, number];
  maxHeightMm?: number;
  minFontPt: number;
  maxFontPt?: number;
  /** Font families accepted (lower case); undefined = any sans-serif is fine. */
  fonts?: string[];
  /** Resolution for images (dpi). */
  dpi: number;
  maxDpi?: number;
  /** Where the specification comes from. */
  source: string;
  /** true when the numbers come from secondary sources rather than the journal's own page. */
  unconfirmed?: boolean;
}

/** Thinnest line that prints reliably (general printing advice, not a journal rule). */
export const MIN_LINE_PT = 0.25;

export const JOURNALS: JournalSpec[] = [
  {
    id: "generic",
    name: "Typical journal",
    widths: [
      { label: "Single column (85 mm)", mm: 85 },
      { label: "1.5 columns (114 mm)", mm: 114 },
      { label: "Double column (174 mm)", mm: 174 },
      { label: "Double column (180 mm)", mm: 180 },
    ],
    minFontPt: 6,
    maxHeightMm: 225,
    dpi: 600,
    source: "Common requirements: text at least 6 pt at final size, 300–600 dpi.",
  },
  {
    id: "nature",
    name: "Nature",
    widths: [
      { label: "Single column (89 mm)", mm: 89 },
      { label: "1.5 columns (120 mm)", mm: 120 },
      { label: "1.5 columns (136 mm)", mm: 136 },
      { label: "Double column (183 mm)", mm: 183 },
    ],
    maxHeightMm: 170,
    minFontPt: 5,
    maxFontPt: 7,
    fonts: ["arial", "helvetica"],
    dpi: 300,
    source: "https://www.nature.com/nature/for-authors/final-submission",
  },
  {
    id: "cell",
    name: "Cell Press (Cell, Molecular Cell…)",
    widths: [
      { label: "Single column (85 mm)", mm: 85 },
      { label: "1.5 columns (114 mm)", mm: 114 },
      { label: "Full width (174 mm)", mm: 174 },
    ],
    minFontPt: 6,
    fonts: ["arial", "helvetica"],
    dpi: 300,
    source: "https://www.cell.com/information-for-authors/figure-guidelines",
    unconfirmed: true,
  },
  {
    id: "pnas",
    name: "PNAS",
    widths: [
      { label: "Single column (87 mm)", mm: 87 },
      { label: "1.5 columns (114 mm)", mm: 114 },
      { label: "Double column (178 mm)", mm: 178 },
    ],
    maxHeightMm: 225,
    minFontPt: 6,
    dpi: 600,
    source: "PNAS author template: figures 8.7, 11.4 or 17.8 cm wide; text no smaller than 6 pt.",
  },
  {
    id: "plos",
    name: "PLOS journals",
    widths: [
      { label: "Narrow (85 mm)", mm: 85 },
      { label: "Text width (132 mm)", mm: 132 },
      { label: "Page width (190 mm)", mm: 190 },
    ],
    widthRange: [66.8, 190.5],
    maxHeightMm: 222.25,
    minFontPt: 8,
    maxFontPt: 12,
    fonts: ["arial", "times", "times new roman", "symbol"],
    dpi: 300,
    maxDpi: 600,
    source: "https://journals.plos.org/plosone/s/figures",
  },
];

export interface FigureFacts {
  widthMm: number;
  heightMm: number;
  /** Text sizes at final size (pt), one per text element. */
  fontPts: number[];
  /** Line widths at final size (pt). */
  linePts: number[];
  fonts: string[];
}

/** What an SVG measures once printed `widthMm` wide (null = at the size it is drawn). */
export function figureFacts(svg: string, widthMm: number | null): FigureFacts {
  const { w, h } = svgSize(svg);
  const scale = widthMm ? widthMm / MM_PER_PT / w : 1;
  const nums = (re: RegExp) => [...svg.matchAll(re)].map((m) => Number(m[1]) * scale).filter((v) => Number.isFinite(v) && v > 0);
  // text elements carry their size; strokes that are not drawn ("none", transparent) are left out
  const fontPts = nums(/<text[^>]*?font-size="([\d.]+)"/g).concat(nums(/<tspan[^>]*?font-size="([\d.]+)"/g));
  const linePts = [...svg.matchAll(/<(?:line|path|polyline|rect|circle|ellipse|polygon)\b([^>]*)>/g)]
    .map((m) => m[1])
    .filter((a) => /stroke="(?!none|transparent)[^"]+"/.test(a) && !/stroke-opacity="0"/.test(a))
    .map((a) => /stroke-width="([\d.]+)"/.exec(a))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => Number(m[1]) * scale)
    .filter((v) => v > 0);
  const fonts = [...new Set([...svg.matchAll(/font-family="([^"]+)"/g)].map((m) => m[1].split(",")[0].replace(/['"]/g, "").trim()))];
  return { widthMm: w * scale * MM_PER_PT, heightMm: h * scale * MM_PER_PT, fontPts, linePts, fonts };
}

export interface FigureIssue {
  level: "ok" | "warning" | "problem";
  text: string;
}

const r1 = (v: number) => (Math.round(v * 10) / 10).toString();

/** Check a figure against a journal's specification. */
export function checkFigure(svg: string, spec: JournalSpec, widthMm: number | null, dpi?: number): FigureIssue[] {
  const f = figureFacts(svg, widthMm);
  const out: FigureIssue[] = [];
  // width
  const near = spec.widths.find((x) => Math.abs(x.mm - f.widthMm) <= 1.5);
  if (spec.widthRange) {
    if (f.widthMm < spec.widthRange[0] - 0.5 || f.widthMm > spec.widthRange[1] + 0.5) out.push({ level: "problem", text: `${r1(f.widthMm)} mm wide: ${spec.name} accepts ${r1(spec.widthRange[0])}–${r1(spec.widthRange[1])} mm.` });
    else out.push({ level: "ok", text: `${r1(f.widthMm)} mm wide (accepted: ${r1(spec.widthRange[0])}–${r1(spec.widthRange[1])} mm).` });
  } else if (near) out.push({ level: "ok", text: `${r1(f.widthMm)} mm wide: ${near.label.toLowerCase()}.` });
  else out.push({ level: "warning", text: `${r1(f.widthMm)} mm wide, which is not a standard ${spec.name} width (${spec.widths.map((x) => `${x.mm}`).join(", ")} mm). Choose one under “Figure width”.` });
  // height
  if (spec.maxHeightMm) {
    if (f.heightMm > spec.maxHeightMm + 0.5) out.push({ level: "problem", text: `${r1(f.heightMm)} mm tall: the most ${spec.name} allows is ${r1(spec.maxHeightMm)} mm. Make the graph less tall.` });
    else out.push({ level: "ok", text: `${r1(f.heightMm)} mm tall (at most ${r1(spec.maxHeightMm)} mm).` });
  }
  // text
  if (f.fontPts.length) {
    const lo = Math.min(...f.fontPts);
    const hi = Math.max(...f.fontPts);
    const small = f.fontPts.filter((v) => v < spec.minFontPt - 0.05).length;
    const big = spec.maxFontPt ? f.fontPts.filter((v) => v > spec.maxFontPt! + 0.05).length : 0;
    const range = lo === hi ? `${r1(lo)} pt` : `${r1(lo)}–${r1(hi)} pt`;
    if (small) out.push({ level: "problem", text: `${small} text item${small === 1 ? " is" : "s are"} smaller than ${spec.minFontPt} pt at this size (smallest ${r1(lo)} pt). Use “Fit text and lines” or larger fonts.` });
    if (big) out.push({ level: "warning", text: `${big} text item${big === 1 ? " is" : "s are"} larger than ${spec.maxFontPt} pt at this size (largest ${r1(hi)} pt).` });
    if (!small && !big) out.push({ level: "ok", text: `Text is ${range} (${spec.minFontPt}${spec.maxFontPt ? `–${spec.maxFontPt}` : "+"} pt).` });
  }
  // lines
  if (f.linePts.length) {
    const thin = f.linePts.filter((v) => v < MIN_LINE_PT - 0.005).length;
    if (thin) out.push({ level: "warning", text: `${thin} line${thin === 1 ? " is" : "s are"} thinner than ${MIN_LINE_PT} pt at this size (thinnest ${Math.min(...f.linePts).toFixed(2)} pt) and may not print.` });
    else out.push({ level: "ok", text: `Lines are at least ${Math.min(...f.linePts).toFixed(2)} pt.` });
  }
  // fonts
  if (spec.fonts) {
    const bad = f.fonts.filter((x) => !spec.fonts!.includes(x.toLowerCase()));
    if (bad.length) out.push({ level: "warning", text: `Font ${bad.join(", ")}: ${spec.name} asks for ${spec.fonts.map((x) => x.replace(/\b\w/g, (c) => c.toUpperCase())).join(", ")}.` });
    else out.push({ level: "ok", text: `Font: ${f.fonts.join(", ")}.` });
  }
  // resolution
  if (dpi !== undefined) {
    if (dpi < spec.dpi) out.push({ level: "problem", text: `${dpi} dpi is below the ${spec.dpi} dpi ${spec.name} asks for.` });
    else if (spec.maxDpi && dpi > spec.maxDpi) out.push({ level: "warning", text: `${dpi} dpi is above ${spec.maxDpi} dpi; ${spec.name} may resize the file. Choose ${spec.maxDpi} dpi.` });
    else out.push({ level: "ok", text: `${dpi} dpi (at least ${spec.dpi}).` });
  }
  return out;
}

/**
 * Format changes that make a graph come out at `widthMm` with its body text at `textPt`, drawn at final size
 * (no scaling on export): the plot area is resized and every font size is set in proportion to the body
 * text. `measure` renders the graph with a format and returns its SVG size in points.
 */
export function fitFormat(g: GraphSpec, widthMm: number, textPt: number, measure: (f: GraphFormat) => { w: number; h: number }, maxHeightMm?: number, maxFontPt?: number): GraphFormat {
  const f: GraphFormat = structuredClone(g.format);
  const k = textPt / f.fontSize;
  const scaleFont = (v: number | null | undefined) => (v == null ? v : Math.round(v * k * 10) / 10);
  f.fontSize = textPt;
  f.titleFontSize = scaleFont(f.titleFontSize) ?? null;
  // the graph title is drawn 3 pt above the body text unless set; keep it within the journal's largest size
  if (maxFontPt && f.title.trim() && (f.titleFontSize ?? autoGraphTitleSize(textPt)) > maxFontPt) f.titleFontSize = maxFontPt;
  f.legendFontSize = scaleFont(f.legendFontSize) ?? null;
  for (const ax of [f.xAxis, f.yAxis, f.y2Axis]) {
    if (!ax) continue;
    ax.titleFontSize = scaleFont(ax.titleFontSize) ?? null;
    ax.labelFontSize = scaleFont(ax.labelFontSize) ?? null;
  }
  // lines: keep them visible at final size
  f.axisThickness = Math.max(f.axisThickness, 0.5);
  const target = widthMm / MM_PER_PT;
  const aspect = f.height / f.width;
  for (let i = 0; i < 6; i++) {
    const s = measure(f);
    const dw = target - s.w;
    if (Math.abs(dw) < 0.5) break;
    f.width = Math.max(40, f.width + dw);
    f.height = Math.max(40, f.width * aspect);
  }
  if (maxHeightMm) {
    const maxH = maxHeightMm / MM_PER_PT;
    for (let i = 0; i < 4; i++) {
      const s = measure(f);
      if (s.h <= maxH) break;
      f.height = Math.max(40, f.height - (s.h - maxH) - 1);
    }
  }
  f.width = Math.round(f.width * 10) / 10;
  f.height = Math.round(f.height * 10) / 10;
  return f;
}

/** Body-text size to aim for: the middle of the journal's range, or 1 pt above its minimum. */
export function targetTextPt(spec: JournalSpec): number {
  return spec.maxFontPt ? Math.min(spec.maxFontPt, Math.max(spec.minFontPt + 1, Math.round((spec.minFontPt + spec.maxFontPt) / 2))) : Math.max(7, spec.minFontPt + 1);
}
