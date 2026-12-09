import React from "react";
import { Settings2, BarChart3, Asterisk, Ban, Copy, Download, MessageSquareText, Check, X, CircleHelp, ListChecks, Users } from "lucide-react";
import { useStore, findTable } from "../store/project";
import type { AnalysisSpec, InfoSheet } from "../types";
import { runAnalysis, type AssumptionCheck } from "../lib/analyses";
import { addPValueBrackets, excludeOutliers, notify } from "../lib/actions";
import { gridTsv, noteSheetViewed, sectionGrid, sheetCsvRows, sheetFileName } from "../lib/resultSheets";
import { rowsToCsv, saveFile } from "../lib/io";
import { getWorkflowPrefs, setWorkflowPrefs } from "../lib/workflowPrefs";
import { MenuButton } from "./Ribbon";
import { Modal } from "./common";
import { rCode } from "../lib/rcode";
import { TargetFindings } from "./ChecksPanel";
import { PowerDialog } from "./PowerDialog";
import { planFromResult } from "../lib/plan";
import { openTool } from "./ToolsHost";

/** How long changed values stay highlighted after the sheet is opened. */
const FLASH_MS = 4000;

/**
 * Which values changed since this sheet was last on screen. The note stays while the sheet is open;
 * the highlight fades after a few seconds. Nothing is stored in the project or its undo history.
 */
function useResultChanges(analysisId: string, grids: string[][][]) {
  const [changes, setChanges] = React.useState<{ cells: Set<string>; at: number; flash: boolean } | null>(null);
  const shownId = React.useRef<string | null>(null);
  React.useEffect(() => {
    const cells = noteSheetViewed(analysisId, grids);
    if (cells.size) setChanges({ cells, at: Date.now(), flash: true });
    else if (shownId.current !== analysisId) setChanges(null);
    shownId.current = analysisId;
  }, [analysisId, grids]);
  React.useEffect(() => {
    if (!changes?.flash) return;
    const t = window.setTimeout(() => setChanges((c) => (c ? { ...c, flash: false } : c)), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [changes]);
  return changes;
}

function AssumptionList({ items }: { items: AssumptionCheck[] }) {
  const [open, setOpen] = React.useState(true);
  const failed = items.filter((a) => a.ok === false).length;
  return (
    <div className="mb-5 rounded border border-[#d5dee9] bg-[#f8fafc]">
      <button className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] font-semibold text-[#22385a]" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ListChecks size={13} /> Check assumptions
        <span className="font-normal text-[#7a8796]">{failed ? `· ${failed} may not hold` : "· no problems found"}</span>
      </button>
      {open && (
        <ul className="selectable border-t border-[#e1e7ef] px-3 py-1.5">
          {items.map((a, i) => (
            <li key={i} className="flex items-start gap-2 py-0.5 text-[12px]">
              <span className="mt-[2px] shrink-0" aria-label={a.ok === true ? "met" : a.ok === false ? "may not hold" : "not checked"}>
                {a.ok === true ? <Check size={13} className="text-[#2e7d32]" /> : a.ok === false ? <X size={13} className="text-[#c62828]" /> : <CircleHelp size={13} className="text-[#7a8796]" />}
              </span>
              <span>
                <span className="font-medium text-[#22385a]">{a.name}</span>
                {a.detail && <span className="text-[#4f6479]"> — {a.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ResultsView({ analysis }: { analysis: AnalysisSpec }) {
  const project = useStore((s) => s.project);
  const t = findTable(project, analysis.tableId);
  // Results are derived data: recomputed whenever the linked table changes.
  const res = React.useMemo(() => runAnalysis(analysis, t), [analysis, t]);
  const graphs = project.graphs.filter((g) => g.tableId === analysis.tableId);
  const { setDialog, select } = useStore.getState();
  const [cellSel, setCellSel] = React.useState<CellSel | null>(null);
  React.useEffect(() => setCellSel(null), [analysis.id]);
  const grids = React.useMemo(() => res.sections.map(gridOf), [res]);
  const changes = useResultChanges(analysis.id, grids);
  const [showReport, setShowReport] = React.useState(getWorkflowPrefs().showReport);
  // ?rcode=1 opens the R script on load (deep link for automated visual checks)
  const [showR, setShowR] = React.useState(() => new URLSearchParams(window.location.search).get("rcode") === "1");
  const plan = React.useMemo(() => (res.error ? null : planFromResult(analysis, t)), [analysis, t, res]);
  const [showPlan, setShowPlan] = React.useState(() => new URLSearchParams(window.location.search).get("plan") === "1");
  const hasReport = res.sections.some((s) => !!s.reportSentence);
  const exportCsv = async () => {
    try {
      const path = await saveFile(rowsToCsv(sheetCsvRows(res)), `${sheetFileName(analysis.name)}.csv`, [{ name: "CSV", extensions: ["csv"] }], "text/csv");
      if (path) notify(`Exported ${path}`);
    } catch (e) {
      notify(`Export failed: ${(e as Error).message}`);
    }
  };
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
      {showR && <RCodeDialog analysis={analysis} onClose={() => setShowR(false)} />}
      {showPlan && plan && <PowerDialog plan={plan} onClose={() => setShowPlan(false)} />}
      <div className="flex shrink-0 items-center gap-3 border-b border-sp-border bg-[#f5f8fb] px-3 py-1 text-[12px]">
        <div className="min-w-[120px] flex-1 leading-tight">
          <div className="truncate font-semibold text-[#1d3557]" title={analysis.name}>{analysis.name}</div>
          <div className="truncate text-[10.5px] text-[#7a8796]" title={`These results are recalculated whenever the data in “${t?.name ?? "?"}” change`}>Updates automatically when “{t?.name ?? "?"}” changes</div>
        </div>
        <div className="flex shrink-0 gap-2">
          {res.brackets.length > 0 &&
            graphs
              .filter((g) => ["bar", "scatter", "box", "violin", "beforeAfter", "contingencyBar", "nestedScatter", "superplot"].includes(g.kind))
              .slice(0, 1)
              .map((g) => (
              <button key={g.id} className="btn flex h-[22px] items-center gap-1 !px-2" title={`Draw brackets with these P values on the graph “${g.name}”`} onClick={() => (addPValueBrackets(g.id), select({ type: "graph", id: g.id }))}>
                <Asterisk size={12} /> Add P values to graph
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
          {hasReport && (
            <button
              className={`btn flex h-[22px] items-center gap-1 !px-2 ${showReport ? "!bg-sp-select" : ""}`}
              title="Show a plain-language sentence for reporting each result"
              aria-pressed={showReport}
              onClick={() => (setShowReport(!showReport), setWorkflowPrefs({ showReport: !showReport }))}
            >
              <MessageSquareText size={12} /> {showReport ? "Hide" : "Show"} how to report
            </button>
          )}
          <MenuButton
            className="h-[22px]"
            icon={<Download size={12} />}
            label="Export"
            title="Copy or save the results, or get R code that repeats the analysis"
            items={[
              { label: "Copy all tables", hint: "paste into Excel / Word", onClick: () => copyGrids(res.sections.filter((x) => x.rows || x.table).map(gridOf), res.sections.filter((x) => x.rows || x.table).map((x) => x.title)) },
              { label: "Export as CSV file…", onClick: () => void exportCsv() },
              ...(!res.error && t ? [{ label: "R code for this analysis…", hint: "repeat it in R", onClick: () => setShowR(true) }] : []),
              { label: "Methods paragraph…", hint: "for a paper", onClick: () => openTool("methods", analysis.id) },
            ]}
          />
          {plan && (
            <button className="btn flex h-[22px] items-center gap-1 !px-2" title="How many subjects to detect an effect like this one in a new experiment" onClick={() => setShowPlan(true)}>
              <Users size={12} /> Plan next experiment
            </button>
          )}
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
        {changes && (
          <div role="status" className="mb-4 rounded border border-[#e6d38a] bg-[#fffbea] px-3 py-1.5 text-[12px] text-[#5d4a00]">
            Updated at {new Date(changes.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}: {changes.cells.size === 1 ? "1 value" : `${changes.cells.size} values`} changed since you last viewed this sheet
            {changes.flash ? " (highlighted)" : ""}.
          </div>
        )}
        <TargetFindings id={analysis.id} />
        {res.assumptions && res.assumptions.length > 0 && <AssumptionList items={res.assumptions} />}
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
            {(s.rows || s.table) && <CellTable grid={grids[i]} header={!!s.table} id={i} sel={cellSel} setSel={setCellSel} firstWide={!!s.rows} changed={changes?.flash ? changes.cells : undefined} />}
            {s.note && <div className="selectable mt-1 font-mono text-[11px] text-[#607d8b]">{s.note}</div>}
            {showReport && s.reportSentence && (
              <div className="mt-1.5 flex items-start gap-2 rounded border border-[#cfe0d2] bg-[#f3faf4] px-3 py-1.5 text-[12px] text-[#1f3d26]">
                <span className="selectable flex-1">{s.reportSentence}</span>
                <button className="flex shrink-0 items-center gap-1 rounded px-1 text-[10.5px] text-[#5b7a62] hover:bg-[#e2f0e4]" title="Copy this sentence" onClick={() => copyText(s.reportSentence!)}>
                  <Copy size={11} /> Copy
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

type Section = ReturnType<typeof runAnalysis>["sections"][number];
type CellSel = { id: number; r0: number; c0: number; r1: number; c1: number };

const gridOf = (s: Section): string[][] => sectionGrid(s);

/** The R script that repeats an analysis, with copy and save buttons. */
function RCodeDialog({ analysis, onClose }: { analysis: AnalysisSpec; onClose: () => void }) {
  const project = useStore((s) => s.project);
  const t = findTable(project, analysis.tableId);
  const r = React.useMemo(() => rCode(analysis, t), [analysis, t]);
  if (!r) return null;
  const save = async () => {
    try {
      const path = await saveFile(r.code, `${sheetFileName(analysis.name)}.R`, [{ name: "R script", extensions: ["R"] }], "text/plain");
      if (path) notify(`Saved ${path}`);
    } catch (e) {
      notify(`Couldn't save: ${(e as Error).message}`);
    }
  };
  return (
    <Modal
      title={`R code: ${analysis.name}`}
      onClose={onClose}
      width={760}
      footer={
        <>
          <button className="btn" onClick={() => copyText(r.code, "Copied the R script")}>
            <Copy size={12} className="mr-1 inline" /> Copy
          </button>
          <button className="btn" onClick={() => void save()}>
            <Download size={12} className="mr-1 inline" /> Save as .R file…
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="p-4">
        <p className="mb-2 text-[12px] text-[#4f6479]">
          This script repeats the analysis in R on exactly the values Finch used (excluded cells are left out). Paste it into R or RStudio to check a result or share how it was done.
          {r.packages.length > 0 && <> It uses the R packages {r.packages.join(", ")}.</>}
        </p>
        {r.notes.length > 0 && (
          <ul className="mb-2 list-disc rounded border border-[#e6d38a] bg-[#fffbea] py-1.5 pl-6 pr-3 text-[11.5px] text-[#5d4a00]">
            {r.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        )}
        <pre className="selectable max-h-[55vh] overflow-auto rounded border border-sp-border bg-[#f8fafc] p-3 font-mono text-[11px] leading-[1.45] text-[#1d2b3a]">{r.code}</pre>
      </div>
    </Modal>
  );
}

function copyText(text: string, message = "Copied the sentence") {
  pendingCopy = { text, html: text.includes("\n") ? `<meta charset='utf-8'><pre>${esc(text)}</pre>` : `<meta charset='utf-8'><p>${esc(text)}</p>` };
  const ok = document.execCommand("copy");
  if (!ok || pendingCopy) {
    pendingCopy = null;
    navigator.clipboard?.writeText(text).catch(() => {});
  }
  window.dispatchEvent(new CustomEvent("op-toast", { detail: message }));
}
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
// (guarded so the module can also be loaded outside a browser, e.g. by tests)
if (typeof document !== "undefined") document.addEventListener(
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

const NUM = String.raw`[<>≤≥]?\s*[-−+]?(?:\d[\d,]*\.?\d*|\.\d+)(?:[eE][-+]?\d+)?(?:\s*[×x]\s*10\^?[-−]?\d+)?%?`;
const NUMERIC_RE = new RegExp(String.raw`^(?:${NUM}(?:\s+to\s+${NUM})?(?:\s*\(\s*${NUM}(?:\s*,\s*${NUM})*\s*\))?|NaN|[-−+]?∞)$`);
/** Placeholders for "no value", which don't stop a column of numbers from lining up. */
const BLANK = new Set(["", "—", "–", "-"]);
/** "0.0002", "<0.0001", "-4.306 to 7.29", "11.2 (2, 30)", "12.5%": text that should line up like a number. */
export function isNumericText(v: string): boolean {
  return NUMERIC_RE.test(v.trim());
}

/** A read-only results table with spreadsheet-style cell selection. */
function CellTable({ grid, header, id, sel, setSel, firstWide, changed }: { grid: string[][]; header: boolean; id: number; sel: CellSel | null; setSel: (s: CellSel | null) => void; firstWide: boolean; changed?: Set<string> }) {
  const drag = React.useRef(false);
  React.useEffect(() => {
    const up = () => (drag.current = false);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);
  // A column is right-aligned (so decimals line up) when every non-empty body cell in it looks like a number.
  const numericCol = React.useMemo(() => {
    const body = grid.slice(header ? 1 : 0);
    const n = Math.max(0, ...grid.map((r) => r.length));
    return Array.from({ length: n }, (_, c) => {
      const vals = body.map((r) => (r[c] ?? "").trim()).filter((v) => !BLANK.has(v));
      return vals.length > 0 && vals.every(isNumericText);
    });
  }, [grid, header]);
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
        className={`cursor-cell select-none ${!th && c === 0 ? "text-[#37474f]" : th ? "" : "tabular-nums"} ${c > 0 && numericCol[c] ? "num" : ""} ${firstWide ? (c === 0 ? "min-w-[260px]" : "min-w-[160px] font-medium") : ""}`}
        style={on ? { background: th ? "var(--g-res-sel-th)" : "var(--g-res-sel)", boxShadow: "inset 0 0 0 1px #7aa3d6" } : changed?.has(`${id}:${r}:${c}`) ? { background: "#fff1a8", transition: "background 0.6s" } : undefined}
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
