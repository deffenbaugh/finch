import React from "react";
import { useStore, findTable } from "../store/project";
import { Check, Modal } from "./common";
import { findInTable, gridColumns, replaceInTable, type FindHit, type FindOptions } from "../lib/gridOps";
import { notify } from "../lib/actions";

/** Ask the data grid showing `tableId` to select a cell (see DataGrid's "grid-select" listener). */
export function selectGridCell(tableId: string, r: number, c: number) {
  window.dispatchEvent(new CustomEvent("grid-select", { detail: { tableId, r, c } }));
}

function describe(h: FindHit, t: { datasets: { title: string }[] }): string {
  if (h.where === "xTitle") return "X column title";
  if (h.where === "title") return `Title of data set ${h.ds + 1}`;
  if (h.where === "rowLabel") return `Row ${h.r + 1} label`;
  void t;
  return `Row ${h.r + 1}, column ${h.c}`;
}

/** Find & replace in the values, data-set titles and row labels of one table. */
export function FindReplaceDialog({ tableId, onClose }: { tableId: string; onClose: () => void }) {
  const t = useStore((s) => findTable(s.project, tableId));
  const [query, setQuery] = React.useState("");
  const [repl, setRepl] = React.useState("");
  const [opts, setOpts] = React.useState<FindOptions>({ matchCase: false, wholeCell: false, values: true, titles: true, rowLabels: true });
  const [at, setAt] = React.useState(-1);
  const hits = React.useMemo(() => (t ? findInTable(t, query, opts) : []), [t, query, opts]);
  if (!t) return null;
  const go = (i: number) => {
    if (!hits.length) return;
    const k = ((i % hits.length) + hits.length) % hits.length;
    setAt(k);
    const h = hits[k];
    if (h.where === "value" || h.where === "rowLabel") selectGridCell(tableId, h.r, h.c);
  };
  const replaceAll = () => {
    if (t.link) return notify(`“${t.name}” is linked to a file: edit the file, or unlink the table first.`);
    if (t.derived) return notify(`“${t.name}” is calculated from another table: edit that table, or make this one independent first.`);
    let res = { replaced: 0, skipped: 0 };
    useStore.getState().apply((d) => {
      const tt = d.tables.find((x) => x.id === tableId);
      if (tt) res = replaceInTable(tt, query, repl, opts);
    });
    notify(`Replaced ${res.replaced} match${res.replaced === 1 ? "" : "es"}${res.skipped ? ` · ${res.skipped} value${res.skipped === 1 ? " was" : "s were"} left unchanged because the result would not be a number` : ""}.`);
    setAt(-1);
  };
  const replaceOne = () => {
    if (t.link) return notify(`“${t.name}” is linked to a file: edit the file, or unlink the table first.`);
    if (t.derived) return notify(`“${t.name}” is calculated from another table: edit that table, or make this one independent first.`);
    const h = hits[at];
    if (!h) return go(0);
    useStore.getState().apply((d) => {
      const tt = d.tables.find((x) => x.id === tableId);
      if (!tt) return;
      // replace just this hit: run the replacement on a copy limited to the one place
      const only = structuredClone(tt);
      const r = replaceInTable(only, query, repl, opts);
      if (!r.replaced) return;
      if (h.where === "xTitle") tt.xTitle = only.xTitle;
      else if (h.where === "title") tt.datasets[h.ds].title = only.datasets[h.ds].title;
      else if (h.where === "rowLabel") tt.rowTitles[h.r] = only.rowTitles[h.r];
      else {
        const cd = gridColumns(tt)[h.c];
        if (cd?.kind === "x") tt.x[h.r] = only.x[h.r];
        else if (cd?.kind === "y") tt.datasets[cd.ds].values[cd.sub][h.r] = only.datasets[cd.ds].values[cd.sub][h.r];
      }
    });
  };
  const set = (patch: Partial<FindOptions>) => {
    setOpts({ ...opts, ...patch });
    setAt(-1);
  };
  return (
    <Modal
      title={`Find and replace in “${t.name}”`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button className="btn" disabled={!hits.length} onClick={() => go(at - 1)}>
            Previous
          </button>
          <button className="btn" disabled={!hits.length} onClick={() => go(at + 1)}>
            Next
          </button>
          <button className="btn" disabled={!hits.length} onClick={replaceOne}>
            Replace
          </button>
          <button className="btn btn-primary" disabled={!hits.length} onClick={replaceAll}>
            Replace all
          </button>
        </>
      }
    >
      <div className="space-y-2 p-4 text-[12.5px]">
        <label className="flex items-center gap-2">
          <span className="w-20 text-right text-[#546e7a]">Find</span>
          <input className="insp-input flex-1" autoFocus value={query} onChange={(e) => (setQuery(e.target.value), setAt(-1))} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), go(at + 1))} aria-label="Find" />
        </label>
        <label className="flex items-center gap-2">
          <span className="w-20 text-right text-[#546e7a]">Replace with</span>
          <input className="insp-input flex-1" value={repl} onChange={(e) => setRepl(e.target.value)} aria-label="Replace with" />
        </label>
        <div className="flex flex-wrap gap-x-4 pl-[88px]">
          <Check label="Match case" checked={opts.matchCase} onChange={(v) => set({ matchCase: v })} />
          <Check label="Whole cell" checked={opts.wholeCell} onChange={(v) => set({ wholeCell: v })} />
        </div>
        <div className="flex flex-wrap gap-x-4 pl-[88px]">
          <Check label="Values" checked={opts.values !== false} onChange={(v) => set({ values: v })} />
          <Check label="Titles" checked={opts.titles !== false} onChange={(v) => set({ titles: v })} />
          <Check label="Row labels" checked={opts.rowLabels !== false} onChange={(v) => set({ rowLabels: v })} />
        </div>
        <div className="pl-[88px] text-[11.5px] text-[#607d8b]">
          {query ? `${hits.length} match${hits.length === 1 ? "" : "es"}${at >= 0 && hits[at] ? ` · ${at + 1} of ${hits.length}: ${describe(hits[at], t)} “${hits[at].text}”` : ""}` : "Type the text or number to look for."}
        </div>
      </div>
    </Modal>
  );
}
