/**
 * Publication export: SVG (true vectors), PDF (vector via svg2pdf.js) and
 * 600-DPI PNG (with a pHYs chunk so image editors read the resolution).
 */
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { saveFile } from "./io";

// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function elementToSvgString(el: ReactElement): string {
  // control characters (e.g. pasted into a title) are not allowed in XML and would make the file unreadable
  let s = renderToStaticMarkup(el).replace(XML_INVALID, "");
  if (!s.includes("xmlns=")) s = s.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n${s}`;
}

export function svgSize(svg: string): { w: number; h: number } {
  const vb = /viewBox="([\d.\s-]+)"/.exec(svg);
  if (vb) {
    const [, , w, h] = vb[1].trim().split(/\s+/).map(Number);
    return { w, h };
  }
  return { w: 400, h: 300 };
}

/** Express the root SVG size in points so editors (Illustrator, Inkscape) import at true size. */
function withPointUnits(svg: string): string {
  const { w, h } = svgSize(svg);
  return svg.replace(/<svg([^>]*?)\swidth="[^"]*"\sheight="[^"]*"/, `<svg$1 width="${w}pt" height="${h}pt"`);
}

const MONO_FONTS = /^(courier|courier new|menlo|monaco|consolas|andale mono|lucida console|sf mono|monospace)$/;
const SERIF_FONTS = /^(times|times new roman|georgia|garamond|cambria|palatino|palatino linotype|book antiqua|baskerville|hoefler text|didot|constantia|serif)$/;

/**
 * The PDF standard font closest to a screen font: monospaced → Courier, serif → Times,
 * everything else (Arial, Helvetica, Calibri, Verdana, …) → Helvetica.
 */
export function pdfFontFor(family: string): "helvetica" | "times" | "courier" {
  const first = (family.split(",")[0] ?? "").trim().replace(/^['"]|['"]$/g, "").toLowerCase();
  if (MONO_FONTS.test(first)) return "courier";
  if (SERIF_FONTS.test(first)) return "times";
  return "helvetica";
}

/** Map screen fonts to PDF standard-14 fonts (keeps text as real, selectable text). */
export function pdfFonts(svg: string): string {
  return svg.replace(/font-family="([^"]*)"/g, (_m, fam: string) => `font-family="${pdfFontFor(fam.replace(/&quot;/g, '"').replace(/&#x27;/g, "'"))}"`);
}

export async function svgToPdfBytes(svg: string): Promise<Uint8Array> {
  const { w, h } = svgSize(svg);
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  const doc = new jsPDF({ unit: "pt", format: [w, h], orientation: w > h ? "landscape" : "portrait", compress: true });
  const el = new DOMParser().parseFromString(pdfFonts(svg), "image/svg+xml").documentElement as unknown as SVGElement;
  // svg2pdf needs the element in the DOM for computed styles
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-99999px;top:0;";
  host.appendChild(el);
  document.body.appendChild(host);
  try {
    await svg2pdf(el, doc, { x: 0, y: 0, width: w, height: h });
  } finally {
    host.remove();
  }
  return new Uint8Array(doc.output("arraybuffer"));
}

// ---------------- PNG with DPI metadata

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function insertPhys(png: Uint8Array, dpi: number): Uint8Array {
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  dv.setUint32(8, ppm);
  dv.setUint32(12, ppm);
  chunk[16] = 1; // unit: metre
  dv.setUint32(17, crc32(chunk.subarray(4, 17)));
  // Insert right after IHDR (8-byte signature + 25-byte IHDR chunk)
  const at = 33;
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, at), 0);
  out.set(chunk, at);
  out.set(png.subarray(at), at + chunk.length);
  return out;
}

/** Draw an SVG on a white canvas at the given resolution (the SVG's size is in points, 72 per inch). */
export async function svgToCanvas(svg: string, dpi: number): Promise<HTMLCanvasElement> {
  const { w, h } = svgSize(svg);
  const scale = dpi / 72;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d")!;
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Could not rasterize SVG"));
      img.src = url;
    });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(url);
  }
  return canvas;
}

export async function svgToPngBytes(svg: string, dpi = 600): Promise<Uint8Array> {
  const canvas = await svgToCanvas(svg, dpi);
  const blob: Blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))), "image/png"));
  return insertPhys(new Uint8Array(await blob.arrayBuffer()), dpi);
}

export type ExportFormat = "svg" | "pdf" | "png";

/** Render an element to file contents for the given format. */
export async function renderForExport(el: ReactElement, format: ExportFormat): Promise<string | Uint8Array> {
  const svg = elementToSvgString(el);
  if (format === "svg") return withPointUnits(svg);
  if (format === "pdf") return svgToPdfBytes(svg);
  return svgToPngBytes(svg, 600);
}

export async function exportElement(el: ReactElement, baseName: string, format: ExportFormat): Promise<string | null> {
  const svg = elementToSvgString(el);
  const safe = baseName.replace(/[^\w\- ]+/g, "_").trim() || "graph";
  if (format === "svg") return saveFile(withPointUnits(svg), `${safe}.svg`, [{ name: "SVG image", extensions: ["svg"] }], "image/svg+xml");
  if (format === "pdf") return saveFile(await svgToPdfBytes(svg), `${safe}.pdf`, [{ name: "PDF document", extensions: ["pdf"] }], "application/pdf");
  return saveFile(await svgToPngBytes(svg, 600), `${safe}.png`, [{ name: "PNG image (600 DPI)", extensions: ["png"] }], "image/png");
}

// ---------------- export size presets for journals

export interface JournalPreset {
  id: string;
  label: string;
  /** Figure width in millimetres. */
  widthMm: number;
}

/** Usual figure widths: single column, 1.5 columns, and the two common double-column widths. */
export const JOURNAL_WIDTHS: JournalPreset[] = [
  { id: "single", label: "Single column (85 mm)", widthMm: 85 },
  { id: "oneHalf", label: "1.5 columns (114 mm)", widthMm: 114 },
  { id: "double174", label: "Double column (174 mm)", widthMm: 174 },
  { id: "double180", label: "Double column (180 mm)", widthMm: 180 },
];

export const JOURNAL_DPIS = [300, 600, 1200] as const;

export const MM_PER_PT = 25.4 / 72;

/**
 * Give an SVG document a new physical size (width in mm, height in proportion): its viewBox is kept, so
 * everything scales together, and width / height are written in points.
 */
export function resizeSvg(svg: string, widthMm: number): { svg: string; wPt: number; hPt: number } {
  const { w, h } = svgSize(svg);
  const wPt = widthMm / MM_PER_PT;
  const hPt = (h / w) * wPt;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const out = svg.replace(/<svg([^>]*?)>/, (_m, attrs: string) => {
    let a = attrs.replace(/\swidth="[^"]*"/, "").replace(/\sheight="[^"]*"/, "");
    if (!/viewBox=/.test(a)) a += ` viewBox="0 0 ${w} ${h}"`;
    return `<svg${a} width="${r(wPt)}" height="${r(hPt)}">`;
  });
  return { svg: out, wPt, hPt };
}

/** Pixel size of an export: width in mm at a resolution in dots per inch. */
export function pixelSize(widthMm: number, aspect: number, dpi: number): { w: number; h: number } {
  const w = Math.round((widthMm / 25.4) * dpi);
  return { w, h: Math.max(1, Math.round(w * aspect)) };
}
