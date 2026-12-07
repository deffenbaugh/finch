import React from "react";
import { Settings2, BarChart3, Asterisk, Ban, Copy } from "lucide-react";
import { useStore, findTable } from "../store/project";
import type { AnalysisSpec, InfoSheet } from "../types";
import { runAnalysis } from "../lib/analyses";
import { addPValueBrackets, excludeOutliers } from "../lib/actions";

export function ResultsView({ analysis }: { analysis: AnalysisSpec }) {
  const project = useStore((s) => s.project);
  const t = findTable(project, analysis.tableId);
  // Results are derived data: recomputed whenever the linked table changes.
  const res = React.useMemo(() => runAnalysis(analysis, t), [analysis, t]);
  const graphs = project.graphs.filter((g) => g.tableId === analysis.tableId);
  const { setDialog, select } = useStore.getState();
  const [cellSel, setCellSel] = React.useState<CellSel | null>(null);
  React.useEffect(() => setCellSel(null), [analysis.id]);
  // ⌘C / Edit ▸ Copy with cells selected → tab-separated text + HTML table.
  React.useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      if (!cellSel) return;
      const a = document.activeElement as HTMLElement | null;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      const sec = res.sections[cellSel.id];
      if (!sec) return;
      const g = gridOf(sec);
      const [r0, r1] = [Math.min(cellSel.r0, cellSel.r1), Math.max(cellSel.r0, cellSel.r1)];
      const [c0, c1] = [Math.min(cellSel.c0, cellSel.c1), Math.max(cellSel.c0, cellSel.c1)];
      const sub = g.slice(r0, r1 + 1).map((r) => r.slice(c0, c1 + 1));
      e.preventDefault();
      e.clipboardData?.setData("text/plain", gridTsv(sub));
      e.clipboardData?.setData("text/html", gridHtml([sub]));
    };
    const onKey = (e: KeyboardEvent) => {
      if (!cellSel || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "a") return;
      const a = document.activeElement as HTMLElement | null;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      const g = gridOf(res.sections[cellSel.id]);
      e.preventDefault();
      setCellSel({ id: cellSel.id, r0: 0, c0: 0, r1: g.length - 1, c1: Math.max(...g.map((r) => r.length)) - 1 });
    };
    document.addEventListener("copy", onCopy);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("copy", onCopy);
      window.removeEventListener("keydown", onKey);
    };
  }, [cellSel, res]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-sp-border bg-[#f5f8fb] px-3 py-1.5 text-[12px]">
        <span className="font-semibold text-[#1d3557]">{analysis.name}</span>
        <span className="text-[#7a8796]">· auto-updates when “{t?.name ?? "?"}” changes</span>
        <div className="ml-auto flex gap-2">
          {res.brackets.length > 0 &&
            graphs
              .filter((g) => ["bar", "scatter", "box", "violin", "beforeAfter", "contingencyBar", "nestedScatter", "superplot"].includes(g.kind))
              .slice(0, 1)
              .map((g) => (
              <button key={g.id} className="btn flex h-[22px] items-center gap-1 !px-2" onClick={() => (addPValueBrackets(g.id), select({ type: "graph", id: g.id }))}>
                <Asterisk size={12} /> Add P values to “{g.name}”
              </button>
            ))}
          {analysis.type === "outliers" && t && (
            <button className="btn flex h-[22px] items-center gap-1 !px-2" onClick={() => excludeOutliers(t.id, analysis.options.outlierMethod ?? "rout", analysis.options.outlierQ, analysis.options.datasets)}>
              <Ban size={12} /> Exclude these outliers in the data table
            </button>
          )}
          {graphs[0] && (
            <button className="btn flex h-[22px] items-center gap-1 !px-2" onClick={() => select({ type: "graph", id: graphs[0].id })}>
              <BarChart3 size={12} /> View graph
            </button>
          )}
          <button className="btn flex h-[22px] items-center gap-1 !px-2" title="Copy every results table (tab-separated + formatted table)" onClick={() => copyGrids(res.sections.filter((x) => x.rows || x.table).map(gridOf), res.sections.filter((x) => x.rows || x.table).map((x) => x.title))}>
            <Copy size={12} /> Copy all
          </button>
          <button className="btn flex h-[22px] items-center gap-1 !px-2" onClick={() => t && setDialog({ kind: "analyze", tableId: t.id, editId: analysis.id })}>
            <Settings2 size={12} /> Parameters
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-auto bg-white p-5" onPointerDown={(e) => !(e.target as HTMLElement).closest("td,th") && setCellSel(null)}>
        <div className="selectable mb-1 text-[15px] font-semibold text-[#1d3557]">{res.title}</div>
        <div className="selectable mb-4 text-[12px] text-[#607d8b]">{res.subtitle}</div>
        {res.error && <div className="mb-4 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">{res.error}</div>}
        {res.warning && <div className="selectable mb-4 rounded border border-[#c9d7e8] bg-[#f2f7fd] px-3 py-2 text-[12px] text-[#23405f]">ⓘ {res.warning}</div>}
        {res.sections.map((s, i) => (
          <div key={i} className="mb-5">
            <div className="mb-1.5 flex items-center gap-2 text-[12.5px] font-semibold text-[#22385a]">
              {s.title}
              {(s.rows || s.table) && (
                <button className="flex items-center gap-1 rounded px-1 text-[10.5px] font-normal text-[#7a8796] opacity-60 hover:bg-[#e8eef5] hover:opacity-100" title="Copy this table (pastes into Excel / Numbers / Word as cells)" onClick={() => copyGrids([gridOf(s)])}>
                  <Copy size={11} /> Copy
                </button>
              )}
            </div>
            {(s.rows || s.table) && <CellTable grid={gridOf(s)} header={!!s.table} id={i} sel={cellSel} setSel={setCellSel} firstWide={!!s.rows} />}
            {s.note && <div className="selectable mt-1 font-mono text-[11px] text-[#607d8b]">{s.note}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

type Section = ReturnType<typeof runAnalysis>["sections"][number];
type CellSel = { id: number; r0: number; c0: number; r1: number; c1: number };

function gridOf(s: Section): string[][] {
  if (s.table) return [s.table.headers.map(String), ...s.table.rows.map((r) => r.map((c) => String(c ?? "")))];
  return (s.rows ?? []).map(([k, v]) => [String(k ?? ""), String(v ?? "")]);
}
const gridTsv = (g: string[][]) => g.map((r) => r.map((c) => c.replace(/[\t\n]/g, " ")).join("\t")).join("\n");
const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function gridHtml(grids: string[][][], titles?: string[]) {
  return (
    "<meta charset='utf-8'>" +
    grids
      .map(
        (g, i) =>
          (titles?.[i] ? `<p><b>${esc(titles[i])}</b></p>` : "") +
          `<table border="1" cellspacing="0" cellpadding="3" style="border-collapse:collapse;font-family:Arial;font-size:10pt">` +
          g.map((r) => "<tr>" + r.map((c) => `<td>${esc(c)}</td>`).join("") + "</tr>").join("") +
          "</table>",
      )
      .join("<br>")
  );
}

let pendingCopy: { text: string; html: string } | null = null;
document.addEventListener(
  "copy",
  (e) => {
    if (!pendingCopy) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData?.setData("text/plain", pendingCopy.text);
    e.clipboardData?.setData("text/html", pendingCopy.html);
    pendingCopy = null;
  },
  true,
);

/** Copy whole result tables (Copy / Copy all buttons). */
function copyGrids(grids: string[][][], titles?: string[]) {
  const text = grids.map((g, i) => (titles?.[i] ? titles[i] + "\n" : "") + gridTsv(g)).join("\n\n");
  pendingCopy = { text, html: gridHtml(grids, titles) };
  const ok = document.execCommand("copy");
  if (!ok || pendingCopy) {
    pendingCopy = null;
    navigator.clipboard?.writeText(text).catch(() => {});
  }
  window.dispatchEvent(new CustomEvent("op-toast", { detail: grids.length > 1 ? "Copied all results tables" : "Copied the table" }));
}

/** A read-only results table with spreadsheet-style cell selection. */
function CellTable({ grid, header, id, sel, setSel, firstWide }: { grid: string[][]; header: boolean; id: number; sel: CellSel | null; setSel: (s: CellSel | null) => void; firstWide: boolean }) {
  const drag = React.useRef(false);
  React.useEffect(() => {
    const up = () => (drag.current = false);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);
  const inSel = (r: number, c: number) =>
    sel?.id === id && r >= Math.min(sel.r0, sel.r1) && r <= Math.max(sel.r0, sel.r1) && c >= Math.min(sel.c0, sel.c1) && c <= Math.max(sel.c0, sel.c1);
  const down = (e: React.PointerEvent, r: number, c: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    drag.current = true;
    if (e.shiftKey && sel?.id === id) setSel({ ...sel, r1: r, c1: c });
    else setSel({ id, r0: r, c0: c, r1: r, c1: c });
  };
  const enter = (r: number, c: number) => {
    if (drag.current && sel?.id === id) setSel({ ...sel, r1: r, c1: c });
  };
  const cell = (r: number, c: number, v: string, th: boolean) => {
    const Tag = th ? "th" : "td";
    const on = inSel(r, c);
    return (
      <Tag
        key={c}
        onPointerDown={(e) => down(e, r, c)}
        onPointerEnter={() => enter(r, c)}
        className={`cursor-cell select-none ${!th && c === 0 ? "text-[#37474f]" : th ? "" : "tabular-nums"} ${firstWide ? (c === 0 ? "min-w-[260px]" : "min-w-[160px] font-medium") : ""}`}
        style={on ? { background: th ? "var(--g-res-sel-th)" : "var(--g-res-sel)", boxShadow: "inset 0 0 0 1px #7aa3d6" } : undefined}
      >
        {v}
      </Tag>
    );
  };
  return (
    <table className="res-table">
      {header && grid[0] && (
        <thead>
          <tr>{grid[0].map((h, c) => cell(0, c, h, true))}</tr>
        </thead>
      )}
      <tbody>
        {grid.slice(header ? 1 : 0).map((row, j) => (
          <tr key={j}>{row.map((v, c) => cell(j + (header ? 1 : 0), c, v, false))}</tr>
        ))}
      </tbody>
    </table>
  );
}

export function InfoView({ info }: { info: InfoSheet }) {
  const apply = useStore((s) => s.apply);
  const set = (k: keyof InfoSheet, v: string) => apply((d) => void ((d.infos.find((x) => x.id === info.id)! as unknown as Record<string, string>)[k] = v), `info-${info.id}-${k}`);
  const row = (label: string, k: keyof InfoSheet, type = "text") => (
    <div className="mb-3 grid grid-cols-[150px_1fr] items-center gap-3">
      <label className="text-right text-[12px] text-[#3b4a5c]">{label}</label>
      <input type={type} className="insp-input h-[26px] text-[13px]" value={info[k] as string} onChange={(e) => set(k, e.target.value)} />
    </div>
  );
  return (
    <div className="h-full overflow-auto bg-white p-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 text-[15px] font-semibold text-[#1d3557]">Notes: {info.name}</div>
        {row("Experiment title", "title")}
        {row("Date", "date", "date")}
        {row("Experimenter", "experimenter")}
        <div className="mb-3 grid grid-cols-[150px_1fr] gap-3">
          <label className="pt-1 text-right text-[12px] text-[#3b4a5c]">Protocol</label>
          <textarea className="insp-input min-h-[110px] py-1 text-[13px]" value={info.protocol} onChange={(e) => set("protocol", e.target.value)} />
        </div>
        <div className="mb-3 grid grid-cols-[150px_1fr] gap-3">
          <label className="pt-1 text-right text-[12px] text-[#3b4a5c]">Notes</label>
          <textarea className="insp-input min-h-[220px] py-1 text-[13px]" value={info.notes} onChange={(e) => set("notes", e.target.value)} />
        </div>
      </div>
    </div>
  );
}
