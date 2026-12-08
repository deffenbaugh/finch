/**
 * User-level actions for data import / export and layouts (kept apart from actions.ts): import with
 * preview, dropping files on the window, the project workbook, sized / TIFF / PowerPoint / Word exports
 * of graphs and layouts, and layout pages and panels.
 */
import React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useStore, findGraph, findLayout, findTable } from "../store/project";
import type { LayoutContent, LayoutShapeKind, LayoutSpec, Project } from "../types";
import { LINEAR_SHAPES } from "./layoutGeometry";
import { notify, openPaths, resultsForTable } from "./actions";
import { openFile, pickDirectory, saveFile, writeToPath } from "./io";
import { elementToSvgString, pdfFonts, resizeSvg, svgSize, svgToCanvas, svgToPngBytes, MM_PER_PT } from "./export";
import { encodeTiff, type TiffCompression } from "./tiff";
import { buildDocx, buildPptx, type DocItem, type OfficePicture } from "./officeExport";
import { projectWorkbook } from "./workbook";
import { runAnalysis } from "./analyses";
import { uid } from "./ids";
import { GraphView } from "../graph/GraphView";
import { LayoutPage, pageCount, pageSize } from "../components/LayoutPage";
import { openImportPreview } from "../components/DataIoHost";
import { isExcelName } from "./importer";

const st = () => useStore.getState();
const DATA_EXT = /\.(csv|tsv|txt|tab|dat|xlsx|xlsm|xls|ods)$/i;

// ---------------------------------------------------------------- import

/** File ▸ Import: pick a CSV / TSV / text / Excel file and open the import preview. */
export async function importWithPreview() {
  const f = await openFile([{ name: "Data (CSV, TSV, text, Excel)", extensions: ["csv", "tsv", "txt", "tab", "dat", "xlsx", "xlsm", "xls", "ods"] }], true);
  if (!f?.bytes) return;
  if (!f.bytes.length) return notify(`${f.name} is empty.`);
  openImportPreview(f.name, f.bytes);
}

/** Files dropped on the window: data files open the import preview, project files open. */
export async function openDroppedPaths(paths: string[]) {
  const data = paths.find((p) => DATA_EXT.test(p));
  if (data) {
    try {
      const b64 = await invoke<string>("read_binary_file", { path: data });
      const s = atob(b64);
      const bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
      openImportPreview(data.split("/").pop() ?? data, bytes);
    } catch (e) {
      notify(`Couldn't read ${data.split("/").pop()}: ${(e as Error).message}`);
    }
    return;
  }
  if (paths.some((p) => /\.(finch|json)$/i.test(p))) return openPaths(paths);
  if (paths.length) notify("Drop a CSV, text or Excel file to import it, or a Finch project to open it.");
}

/** Listen for files dropped on the window. Returns a function that stops listening. */
export async function installFileDrop(): Promise<(() => void) | undefined> {
  if (isTauri()) {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    return getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "drop") openDroppedPaths(e.payload.paths);
    });
  }
  if (typeof window === "undefined") return undefined;
  const over = (e: DragEvent) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  };
  const drop = async (e: DragEvent) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    if (!DATA_EXT.test(file.name) && !isExcelName(file.name)) return notify("Drop a CSV, text or Excel file to import it.");
    openImportPreview(file.name, new Uint8Array(await file.arrayBuffer()));
  };
  window.addEventListener("dragover", over);
  window.addEventListener("drop", drop);
  return () => {
    window.removeEventListener("dragover", over);
    window.removeEventListener("drop", drop);
  };
}

// ---------------------------------------------------------------- workbook

/** Export every table and every analysis's results into one Excel workbook. */
export async function exportProjectWorkbook() {
  const p = st().project;
  try {
    const path = await saveFile(projectWorkbook(p), `${p.name || "Finch project"}.xlsx`, [{ name: "Excel workbook", extensions: ["xlsx"] }]);
    if (path) notify(`Exported ${p.tables.length} table${p.tables.length === 1 ? "" : "s"} and ${p.analyses.length} result sheet${p.analyses.length === 1 ? "" : "s"}: ${path}`);
  } catch (e) {
    notify(`Export failed: ${(e as Error).message}`);
  }
}

// ---------------------------------------------------------------- graphs and layouts as pictures

export type ExportTarget = { kind: "graph"; graphId: string } | { kind: "layout"; layoutId: string } | { kind: "allGraphs" };

/** One picture to export: its name and its SVG document (size in points). */
export interface Picture {
  name: string;
  svg: string;
}

export function graphPicture(p: Project, graphId: string): Picture | null {
  const g = findGraph(p, graphId);
  const t = g && findTable(p, g.tableId);
  if (!g || !t) return null;
  return { name: g.name, svg: elementToSvgString(React.createElement(GraphView, { graph: g, table: t, results: resultsForTable(p, t.id) })) };
}

export function layoutPictures(p: Project, l: LayoutSpec): Picture[] {
  const n = pageCount(l);
  return Array.from({ length: n }, (_, i) => ({
    name: n > 1 ? `${l.name} page ${i + 1}` : l.name,
    svg: elementToSvgString(React.createElement(LayoutPage, { layout: l, project: p, standalone: true, pageIndex: i })),
  }));
}

export function targetPictures(p: Project, target: ExportTarget): Picture[] {
  if (target.kind === "graph") {
    const pic = graphPicture(p, target.graphId);
    return pic ? [pic] : [];
  }
  if (target.kind === "layout") {
    const l = findLayout(p, target.layoutId);
    return l ? layoutPictures(p, l) : [];
  }
  return p.graphs.map((g) => graphPicture(p, g.id)).filter((x): x is Picture => !!x);
}

export type PictureFormat = "png" | "tiff" | "svg" | "pdf";

export interface PictureOptions {
  format: PictureFormat;
  /** Width of the figure in mm (null = the size it has in Finch). */
  widthMm: number | null;
  dpi: number;
  compression: TiffCompression;
}

/** Bytes (or text) of one picture in the chosen format and size. */
export async function renderPicture(svg0: string, o: PictureOptions): Promise<string | Uint8Array> {
  const { w } = svgSize(svg0);
  const sized = o.widthMm ? resizeSvg(svg0, o.widthMm).svg : svg0;
  // raster resolution so the pixel width is (width in inches × dpi)
  const effDpi = o.widthMm ? (o.dpi * (o.widthMm / MM_PER_PT)) / w : o.dpi;
  if (o.format === "svg") {
    const { wPt, hPt } = resizeSvg(svg0, o.widthMm ?? w * MM_PER_PT);
    return sized.replace(/<svg([^>]*?)\swidth="[^"]*"\sheight="[^"]*"/, `<svg$1 width="${Math.round(wPt * 1000) / 1000}pt" height="${Math.round(hPt * 1000) / 1000}pt"`);
  }
  if (o.format === "pdf") return pdfPages([svg0], o.widthMm);
  if (o.format === "png") {
    const png = await svgToPngBytes(svg0, effDpi);
    return o.widthMm ? fixPngDpi(png, o.dpi) : png;
  }
  const canvas = await svgToCanvas(svg0, effDpi);
  const ctx = canvas.getContext("2d")!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return encodeTiff(img.data, canvas.width, canvas.height, { dpi: o.dpi, compression: o.compression });
}

/** Rewrite the resolution stored in a PNG's pHYs chunk (svgToPngBytes writes the drawing resolution). */
function fixPngDpi(png: Uint8Array, dpi: number): Uint8Array {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  // pHYs is right after IHDR (see insertPhys in export.ts): length(4) "pHYs"(4) x(4) y(4) unit(1) crc(4)
  const at = 33;
  if (String.fromCharCode(...png.subarray(at + 4, at + 8)) !== "pHYs") return png;
  const out = png.slice();
  const ov = new DataView(out.buffer);
  const ppm = Math.round(dpi / 0.0254);
  ov.setUint32(at + 8, ppm);
  ov.setUint32(at + 12, ppm);
  // CRC over type + data
  let c = 0xffffffff;
  for (let i = at + 4; i < at + 17; i++) {
    c ^= out[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  ov.setUint32(at + 17, (c ^ 0xffffffff) >>> 0);
  void dv;
  return out;
}

/** One PDF with a page per SVG (vector; standard PDF fonts). */
export async function pdfPages(svgs: string[], widthMm: number | null = null): Promise<Uint8Array> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  let doc: InstanceType<typeof jsPDF> | null = null;
  for (const svg of svgs) {
    const s = svgSize(svg);
    const scale = widthMm ? widthMm / MM_PER_PT / s.w : 1;
    const w = s.w * scale;
    const h = s.h * scale;
    if (!doc) doc = new jsPDF({ unit: "pt", format: [w, h], orientation: w > h ? "landscape" : "portrait", compress: true });
    else doc.addPage([w, h], w > h ? "landscape" : "portrait");
    const el = new DOMParser().parseFromString(pdfFonts(svg), "image/svg+xml").documentElement as unknown as SVGElement;
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-99999px;top:0;";
    host.appendChild(el);
    document.body.appendChild(host);
    try {
      await svg2pdf(el, doc, { x: 0, y: 0, width: w, height: h });
    } finally {
      host.remove();
    }
  }
  if (!doc) throw new Error("Nothing to export.");
  return new Uint8Array(doc.output("arraybuffer"));
}

const EXT: Record<PictureFormat, { ext: string; name: string; mime: string }> = {
  png: { ext: "png", name: "PNG image", mime: "image/png" },
  tiff: { ext: "tif", name: "TIFF image", mime: "image/tiff" },
  svg: { ext: "svg", name: "SVG image", mime: "image/svg+xml" },
  pdf: { ext: "pdf", name: "PDF document", mime: "application/pdf" },
};

const safeName = (s: string) => s.replace(/[^\w\- ]+/g, "_").trim() || "graph";

/** File name of page i (0-based) of a multi-page export: "Name.png" for page 1, then "Name-p2.png"… */
export function pageFileName(base: string, i: number, ext: string): string {
  return i === 0 ? `${base}.${ext}` : `${base}-p${i + 1}.${ext}`;
}

/** Path for page i (0-based) next to the file chosen for page 1: "/x/Fig.png", 1 → "/x/Fig-p2.png". */
export function pageSiblingPath(firstPath: string, i: number): string {
  if (i === 0) return firstPath;
  const slash = firstPath.lastIndexOf("/");
  const dot = firstPath.lastIndexOf(".");
  return dot > slash + 1 ? `${firstPath.slice(0, dot)}-p${i + 1}${firstPath.slice(dot)}` : `${firstPath}-p${i + 1}`;
}

/** Export a graph, a layout (every page) or all graphs with the chosen format, size and resolution. */
export async function exportPictures(target: ExportTarget, o: PictureOptions) {
  const p = st().project;
  const pics = targetPictures(p, target);
  if (!pics.length) return notify("Nothing to export.");
  const f = EXT[o.format];
  try {
    // a layout with several pages as PDF: one file, one page each
    if (o.format === "pdf" && target.kind === "layout" && pics.length > 1) {
      const path = await saveFile(await pdfPages(pics.map((x) => x.svg), o.widthMm), `${safeName(findLayout(p, target.layoutId)!.name)}.pdf`, [{ name: f.name, extensions: [f.ext] }], f.mime);
      if (path) notify(`Exported ${pics.length} pages: ${path}`);
      return;
    }
    // a layout with several pages as PNG / TIFF / SVG: one file per page, "Name.png", "Name-p2.png"…
    if (target.kind === "layout" && pics.length > 1) {
      const base = safeName(findLayout(p, target.layoutId)!.name);
      const first = await saveFile(await renderPicture(pics[0].svg, o), pageFileName(base, 0, f.ext), [{ name: f.name, extensions: [f.ext] }], f.mime);
      if (!first) return;
      for (let i = 1; i < pics.length; i++) {
        const data = await renderPicture(pics[i].svg, o);
        if (isTauri()) await writeToPath(pageSiblingPath(first, i), data);
        else await saveFile(data, pageFileName(base, i, f.ext), [{ name: f.name, extensions: [f.ext] }], f.mime);
      }
      notify(`Exported ${pics.length} pages: ${first} (and the files ending in -p2${pics.length > 2 ? ` to -p${pics.length}` : ""})`);
      return;
    }
    if (pics.length === 1) {
      const path = await saveFile(await renderPicture(pics[0].svg, o), `${safeName(pics[0].name)}.${f.ext}`, [{ name: f.name, extensions: [f.ext] }], f.mime);
      if (path) notify(`Exported ${o.format.toUpperCase()}: ${path}`);
      return;
    }
    if (!isTauri()) {
      for (const pic of pics) await saveFile(await renderPicture(pic.svg, o), `${safeName(pic.name)}.${f.ext}`, [{ name: f.name, extensions: [f.ext] }], f.mime);
      return;
    }
    const dir = await pickDirectory(`Choose a folder for ${pics.length} ${o.format.toUpperCase()} files`);
    if (!dir) return;
    const used = new Set<string>();
    for (const pic of pics) {
      let base = safeName(pic.name);
      while (used.has(base)) base += "_";
      used.add(base);
      await writeToPath(`${dir}/${base}.${f.ext}`, await renderPicture(pic.svg, o));
    }
    notify(`Exported ${pics.length} files to ${dir}`);
  } catch (e) {
    notify(`Export failed: ${(e as Error).message}`);
  }
}

/** High-resolution PNG (and the SVG) of each picture, for Office documents. */
async function officePictures(pics: Picture[], dpi: number, withSvg: boolean): Promise<OfficePicture[]> {
  const out: OfficePicture[] = [];
  for (const pic of pics) {
    const { w, h } = svgSize(pic.svg);
    out.push({ title: pic.name, png: await svgToPngBytes(pic.svg, dpi), svg: withSvg ? resizeSvg(pic.svg, w * MM_PER_PT).svg : undefined, wPt: w, hPt: h });
  }
  return out;
}

/** PowerPoint: one slide per graph (or layout page), as a 300-dpi PNG that also carries the vector SVG. */
export async function exportPowerPoint(target: ExportTarget, opts: { dpi?: number } = {}) {
  const p = st().project;
  const pics = targetPictures(p, target);
  if (!pics.length) return notify("Nothing to export.");
  try {
    const bytes = buildPptx(await officePictures(pics, opts.dpi ?? 300, true), { title: p.name });
    const base = target.kind === "layout" ? findLayout(p, target.layoutId)!.name : target.kind === "graph" ? pics[0].name : `${p.name} graphs`;
    const path = await saveFile(bytes, `${safeName(base)}.pptx`, [{ name: "PowerPoint presentation", extensions: ["pptx"] }], "application/vnd.openxmlformats-officedocument.presentationml.presentation");
    if (path) notify(`Exported ${pics.length} slide${pics.length === 1 ? "" : "s"}: ${path}`);
  } catch (e) {
    notify(`Export failed: ${(e as Error).message}`);
  }
}

/** Word: each graph (or layout page) with a numbered caption; optionally every analysis's results as Word tables. */
export async function exportWord(target: ExportTarget, opts: { results?: boolean; dpi?: number } = {}) {
  const p = st().project;
  const pics = targetPictures(p, target);
  if (!pics.length && !opts.results) return notify("Nothing to export.");
  try {
    const items: DocItem[] = (await officePictures(pics, opts.dpi ?? 300, false)).map((x) => ({ kind: "picture" as const, ...x }));
    if (opts.results) {
      // results of the analyses behind the exported graphs (all analyses for "all graphs")
      const tableIds = new Set(target.kind === "allGraphs" ? p.tables.map((t) => t.id) : target.kind === "graph" ? [findGraph(p, target.graphId)?.tableId] : (findLayout(p, target.layoutId)?.panels ?? []).map((pn) => findGraph(p, pn.graphId)?.tableId));
      for (const a of p.analyses) {
        if (!tableIds.has(a.tableId)) continue;
        const t = findTable(p, a.tableId);
        if (!t) continue;
        try {
          const r = runAnalysis(a, t);
          items.push({ kind: "results", title: a.name, subtitle: r.subtitle, sections: r.sections });
        } catch {
          /* an analysis that can't run is left out */
        }
      }
    }
    const base = target.kind === "layout" ? findLayout(p, target.layoutId)!.name : target.kind === "graph" ? pics[0]?.name ?? "Results" : `${p.name} graphs`;
    const path = await saveFile(buildDocx(items, { title: p.name }), `${safeName(base)}.docx`, [{ name: "Word document", extensions: ["docx"] }], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    if (path) notify(`Exported to Word: ${path}`);
  } catch (e) {
    notify(`Export failed: ${(e as Error).message}`);
  }
}

/** What "export" acts on for the current selection (graph, layout, or the first graph of a table / results). */
export function currentExportTarget(): ExportTarget | null {
  const { project: p, selection: s } = st();
  if (s?.type === "layout") return { kind: "layout", layoutId: s.id };
  if (s?.type === "graph") return { kind: "graph", graphId: s.id };
  const tableId = s?.type === "table" ? s.id : s?.type === "analysis" ? p.analyses.find((a) => a.id === s.id)?.tableId : undefined;
  const g = tableId ? p.graphs.find((x) => x.tableId === tableId) : undefined;
  return g ? { kind: "graph", graphId: g.id } : p.graphs.length ? { kind: "allGraphs" } : null;
}

// ---------------------------------------------------------------- layout pages and panels

const editLayout = (layoutId: string, fn: (l: LayoutSpec, d: Project) => void, key?: string) =>
  st().apply((d) => {
    const l = d.layouts.find((x) => x.id === layoutId);
    if (l) fn(l, d);
  }, key);

/** Add an empty page after the last one. Returns the new page's index. */
export function addLayoutPage(layoutId: string): number {
  let n = 0;
  editLayout(layoutId, (l) => {
    n = pageCount(l);
    l.pages = n + 1;
  });
  return n;
}

/** Remove a page and everything on it; later pages move up. */
export function removeLayoutPage(layoutId: string, page: number) {
  editLayout(layoutId, (l) => {
    const n = pageCount(l);
    if (n <= 1) return;
    l.panels = l.panels.filter((p) => (p.page ?? 0) !== page).map((p) => ((p.page ?? 0) > page ? { ...p, page: (p.page ?? 0) - 1 } : p));
    l.pages = n - 1;
  });
}

/** Move panels to another page (adding pages as needed). */
export function movePanelsToPage(layoutId: string, panelIds: string[], page: number) {
  editLayout(layoutId, (l) => {
    const target = Math.max(0, page);
    l.panels.forEach((p) => panelIds.includes(p.id) && (p.page = target));
    l.pages = Math.max(pageCount(l), target + 1);
  });
}

/** Default content for a new text box, shape, table or results panel. */
export function newContent(kind: "text" | "table" | "results" | LayoutShapeKind, ref = ""): LayoutContent {
  const font = { fontSize: 9, fontFamily: "Arial", color: "#000000" };
  if (kind === "text") return { kind: "text", text: "Text", align: "start", box: false, ...font, fontSize: 12 };
  if (kind === "table") return { kind: "table", tableId: ref, ...font };
  if (kind === "results") return { kind: "results", analysisId: ref, ...font };
  return { kind: "shape", shape: kind, color: "#000000", width: 1.25, dash: "solid", fill: "none" };
}

/** Size of a new item placed with a click (not drawn by dragging). */
export function defaultContentSize(content: LayoutContent, page: { w: number; h: number }): { w: number; h: number } {
  if (content.kind === "shape") {
    if (LINEAR_SHAPES.includes(content.shape)) return { w: 100, h: 0.01 };
    if (content.shape === "bracket" || content.shape === "brace") return { w: 120, h: 14 };
    if (content.shape === "rect" || content.shape === "roundRect") return { w: 120, h: 80 };
    return { w: 80, h: 80 };
  }
  if (content.kind === "text") return { w: 180, h: 40 };
  return { w: Math.min(360, page.w - 96), h: 220 };
}

/**
 * Put a text box, shape, data table or result table on a page. Returns the panel id.
 * `at` gives its box; without it the item gets a default size near the top third of the page.
 */
export function addLayoutContent(layoutId: string, page: number, content: LayoutContent, at?: { x: number; y: number; w: number; h: number; flip?: boolean; reverse?: boolean }): string {
  const id = uid("pn");
  editLayout(layoutId, (l) => {
    const { w: pw, h: ph } = pageSize(l);
    const r = (v: number) => Math.round(v * 10) / 10;
    let c = content;
    let box: { x: number; y: number; w: number; h: number };
    if (at) {
      box = { x: r(at.x), y: r(at.y), w: Math.max(0.01, r(at.w)), h: Math.max(0.01, r(at.h)) };
      if (c.kind === "shape" && (at.flip || at.reverse)) c = { ...c, flip: !!at.flip, reverse: !!at.reverse };
    } else {
      const size = defaultContentSize(content, { w: pw, h: ph });
      const n = l.panels.filter((p) => (p.page ?? 0) === page && p.content).length;
      box = { x: Math.round(pw / 2 - size.w / 2 + n * 12), y: Math.round(ph / 3 + n * 12), w: size.w, h: size.h };
    }
    l.panels.push({ id, graphId: "", ...box, page, content: c });
    l.pages = Math.max(pageCount(l), page + 1);
  });
  return id;
}

/** Change a content panel's settings (font, text, color…). */
export function updatePanelContent(layoutId: string, panelId: string, patch: Partial<LayoutContent>) {
  editLayout(
    layoutId,
    (l) => {
      const p = l.panels.find((x) => x.id === panelId);
      if (p?.content) p.content = { ...p.content, ...patch } as LayoutContent;
    },
    `content-${panelId}-${Object.keys(patch).join(",")}`,
  );
}

/** Page-aware auto-arrange (one implementation, in actions.ts; re-exported here for the layout view). */
export { arrangePanels, panelsPerPage, autoArrangeLayout as arrangeLayoutPages } from "./actions";
