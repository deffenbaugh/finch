/**
 * SVG drawing of layout panels that are not graphs: data tables, analysis result tables, text boxes,
 * lines, arrows and other shapes. Everything is plain SVG (text stays text in PDF / SVG exports).
 */
import type React from "react";
import type { DataTable, LayoutContent, LayoutPanel, Project } from "../types";
import { runAnalysis, type ResultSheet } from "../lib/analyses";
import { tableCsvRows } from "../lib/templates";
import { CLOSED_SHAPES, lineEnds, polygonPoints } from "../lib/layoutGeometry";

type TextTable = { title?: string; blocks: Array<{ title?: string; rows: string[][]; head: boolean; note?: string }> };

/** Text rows of a data table as shown on a layout (headings first; excluded values marked with "*"). */
export function dataTableText(t: DataTable): TextTable {
  return { title: t.name, blocks: [{ rows: tableCsvRows(t), head: true }] };
}

/** Text blocks of analysis results (one block per section, or only section `section`). */
export function resultsText(r: ResultSheet, section?: number): TextTable {
  const secs = section != null && section >= 0 && r.sections[section] ? [r.sections[section]] : r.sections;
  return {
    title: r.title,
    blocks: secs.map((s) => {
      const rows: string[][] = [];
      let head = false;
      if (s.table) {
        rows.push(s.table.headers, ...s.table.rows);
        head = true;
      }
      for (const [k, v] of s.rows ?? []) rows.push([k, v]);
      return { title: s.title, rows, head, note: s.note };
    }),
  };
}

const DASH: Record<string, string | undefined> = { solid: undefined, dash: "6 4", longdash: "10 5", dot: "1.5 3", dashdot: "6 3 1.5 3" };

/** Approximate text width (points) for column sizing. */
const textW = (s: string, size: number) => s.length * size * 0.55;

function TableSvg({ data, pn, c }: { data: TextTable; pn: LayoutPanel; c: Extract<LayoutContent, { fontSize: number }> }) {
  const fs = c.fontSize;
  const lh = fs * 1.35;
  const pad = fs * 0.4;
  const nCols = Math.max(1, ...data.blocks.flatMap((b) => b.rows.map((r) => r.length)));
  const widths = Array.from({ length: nCols }, (_, j) => Math.max(fs * 1.5, ...data.blocks.flatMap((b) => b.rows.map((r) => textW(r[j] ?? "", fs) + 2 * pad))));
  const naturalW = widths.reduce((a, b) => a + b, 0);
  const lines: React.ReactNode[] = [];
  let y = 0;
  const weight = c.bold ? "bold" : "normal";
  if (data.title) {
    y += lh;
    lines.push(
      <text key="t" x={0} y={y - lh * 0.3} fontWeight="bold" fontSize={fs * 1.1}>
        {data.title}
      </text>,
    );
  }
  data.blocks.forEach((b, bi) => {
    if (b.title) {
      y += lh;
      lines.push(
        <text key={`bt${bi}`} x={0} y={y - lh * 0.3} fontWeight="bold">
          {b.title}
        </text>,
      );
    }
    const top = y;
    b.rows.forEach((r, ri) => {
      y += lh;
      let xx = 0;
      r.forEach((cell, j) => {
        const numeric = cell !== "" && !Number.isNaN(Number(cell.replace(/\*$/, "")));
        lines.push(
          <text key={`c${bi}-${ri}-${j}`} x={numeric ? xx + widths[j] - pad : xx + pad} y={y - lh * 0.3} textAnchor={numeric ? "end" : "start"} fontWeight={b.head && ri === 0 ? "bold" : weight}>
            {cell}
          </text>,
        );
        xx += widths[j];
      });
      if (b.head && ri === 0) lines.push(<line key={`hl${bi}`} x1={0} x2={naturalW} y1={y + lh * 0.05} y2={y + lh * 0.05} stroke={c.color} strokeWidth={0.6} />);
    });
    if (b.rows.length) {
      lines.push(<line key={`tl${bi}`} x1={0} x2={naturalW} y1={top + 1} y2={top + 1} stroke={c.color} strokeWidth={0.8} />);
      lines.push(<line key={`bl${bi}`} x1={0} x2={naturalW} y1={y + lh * 0.2} y2={y + lh * 0.2} stroke={c.color} strokeWidth={0.8} />);
    }
    if (b.note) {
      y += lh;
      lines.push(
        <text key={`n${bi}`} x={0} y={y - lh * 0.1} fontStyle="italic" fontSize={fs * 0.9}>
          {b.note}
        </text>,
      );
    }
    y += lh * 0.5;
  });
  // shrink (never enlarge) so the whole table fits the panel
  const s = Math.min(1, pn.w / Math.max(1, naturalW), pn.h / Math.max(1, y));
  return (
    <g transform={`translate(${pn.x} ${pn.y}) scale(${Math.round(s * 1000) / 1000})`} fontFamily={c.fontFamily} fontSize={fs} fill={c.color} fontStyle={c.italic ? "italic" : undefined}>
      {lines}
    </g>
  );
}

function ShapeSvg({ pn, c }: { pn: LayoutPanel; c: Extract<LayoutContent, { kind: "shape" }> }) {
  const dash = DASH[c.dash];
  const fill = c.fill === "none" || !CLOSED_SHAPES.includes(c.shape) ? "none" : c.fill;
  const fillOpacity = fill !== "none" && c.fillOpacity != null && c.fillOpacity < 1 ? Math.max(0, c.fillOpacity) : undefined;
  const common = { fill, fillOpacity, stroke: c.color, strokeWidth: c.width, strokeDasharray: dash, strokeLinejoin: "round" as const };
  if (c.shape === "rect") return <rect x={pn.x} y={pn.y} width={pn.w} height={pn.h} {...common} />;
  if (c.shape === "roundRect") {
    const r = Math.max(0, Math.min(c.radius ?? Math.min(pn.w, pn.h) * 0.15, pn.w / 2, pn.h / 2));
    return <rect x={pn.x} y={pn.y} width={pn.w} height={pn.h} rx={r} ry={r} {...common} />;
  }
  if (c.shape === "ellipse") return <ellipse cx={pn.x + pn.w / 2} cy={pn.y + pn.h / 2} rx={pn.w / 2} ry={pn.h / 2} {...common} />;
  if (c.shape === "triangle" || c.shape === "diamond" || c.shape === "star" || c.shape === "hexagon") {
    const pts = polygonPoints(c.shape, pn.w, pn.h, c.flip)
      .map((p) => `${Math.round((pn.x + p.x) * 100) / 100},${Math.round((pn.y + p.y) * 100) / 100}`)
      .join(" ");
    return <polygon points={pts} {...common} />;
  }
  if (c.shape === "bracket" || c.shape === "brace") {
    // open shapes spanning the panel's width; the arms point down (up when flipped)
    const top = c.flip ? pn.y + pn.h : pn.y;
    const bot = c.flip ? pn.y : pn.y + pn.h;
    const { x, w } = pn;
    let d: string;
    if (c.shape === "bracket") d = `M${x},${bot} L${x},${top} L${x + w},${top} L${x + w},${bot}`;
    else {
      // a horizontal curly brace: ends at the arms' level, the middle tip on the other side
      const mid = (top + bot) / 2;
      const q = Math.min(w / 4, Math.abs(bot - top) * 2);
      d = `M${x},${bot} Q${x},${mid} ${x + q},${mid} L${x + w / 2 - q},${mid} Q${x + w / 2},${mid} ${x + w / 2},${top} Q${x + w / 2},${mid} ${x + w / 2 + q},${mid} L${x + w - q},${mid} Q${x + w},${mid} ${x + w},${bot}`;
    }
    return <path d={d} {...common} fill="none" />;
  }
  const [{ x: x1, y: y1 }, { x: x2, y: y2 }] = lineEnds(pn, c);
  // arrowheads are drawn as triangles (not SVG markers), so every program shows them the same way
  const head = (fx: number, fy: number, tx: number, ty: number) => {
    const L = Math.max(6, c.width * 4);
    const a = Math.atan2(ty - fy, tx - fx);
    const p = (ang: number) => `${tx - L * Math.cos(ang)},${ty - L * Math.sin(ang)}`;
    return <polygon points={`${tx},${ty} ${p(a + 0.4)} ${p(a - 0.4)}`} fill={c.color} />;
  };
  const shorten = Math.max(6, c.width * 4) * 0.8;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const end = c.shape === "arrow" || c.shape === "doubleArrow";
  const start = c.shape === "doubleArrow";
  return (
    <g>
      <line x1={start ? x1 + ux * shorten : x1} y1={start ? y1 + uy * shorten : y1} x2={end ? x2 - ux * shorten : x2} y2={end ? y2 - uy * shorten : y2} stroke={c.color} strokeWidth={c.width} strokeDasharray={dash} />
      {end && head(x1, y1, x2, y2)}
      {start && head(x2, y2, x1, y1)}
    </g>
  );
}

function TextSvg({ pn, c }: { pn: LayoutPanel; c: Extract<LayoutContent, { kind: "text" }> }) {
  const lines = c.text.split("\n");
  const lh = c.fontSize * 1.25;
  const x = c.align === "start" ? pn.x + 4 : c.align === "end" ? pn.x + pn.w - 4 : pn.x + pn.w / 2;
  return (
    <g>
      {c.box && <rect x={pn.x} y={pn.y} width={pn.w} height={pn.h} fill="#ffffff" stroke={c.color} strokeWidth={0.75} />}
      <text x={x} y={pn.y + 4 + c.fontSize} fontFamily={c.fontFamily} fontSize={c.fontSize} fill={c.color} fontWeight={c.bold ? "bold" : undefined} fontStyle={c.italic ? "italic" : undefined} textAnchor={c.align}>
        {lines.map((l, i) => (
          <tspan key={i} x={x} dy={i === 0 ? 0 : lh}>
            {l || " "}
          </tspan>
        ))}
      </text>
    </g>
  );
}

/** One non-graph panel. Returns null for panels whose table or analysis no longer exists. */
export function LayoutContentSvg({ pn, project }: { pn: LayoutPanel; project: Project }) {
  const c = pn.content;
  if (!c) return null;
  if (c.kind === "shape") return <ShapeSvg pn={pn} c={c} />;
  if (c.kind === "text") return <TextSvg pn={pn} c={c} />;
  if (c.kind === "table") {
    const t = project.tables.find((x) => x.id === c.tableId);
    return t ? <TableSvg data={dataTableText(t)} pn={pn} c={c} /> : null;
  }
  const a = project.analyses.find((x) => x.id === c.analysisId);
  const t = a && project.tables.find((x) => x.id === a.tableId);
  if (!a || !t) return null;
  let r: ResultSheet;
  try {
    r = runAnalysis(a, t);
  } catch {
    return null;
  }
  return <TableSvg data={resultsText(r, c.section)} pn={pn} c={c} />;
}
