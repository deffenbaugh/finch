import React from "react";
import { Check, Field, Modal, Select } from "./common";
import { JOURNAL_DPIS, svgSize } from "../lib/export";
import { checkFigure, fitFormat, JOURNALS, targetTextPt, type FigureIssue } from "../lib/journals";
import { CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import type { ExportTarget, PictureFormat } from "../lib/dataActions";
import type { TiffCompression } from "../lib/tiff";
import { useStore, findLayout, findGraph } from "../store/project";
import { pageCount } from "./LayoutPage";

export type { ExportTarget };

type Kind = PictureFormat | "pptx" | "docx";

/** Export options: format (PNG, TIFF, SVG, PDF, PowerPoint, Word), journal figure width and resolution. */
export function ExportDialog({ target, onClose }: { target: ExportTarget; onClose: () => void }) {
  const [kind, setKind] = React.useState<Kind>("tiff");
  const [journalId, setJournalId] = React.useState<string>(() => localStorage.getItem("finch.journal") ?? "generic");
  const journal = JOURNALS.find((j) => j.id === journalId) ?? JOURNALS[0];
  const [size, setSize] = React.useState<string>(() => String(journal.widths[0].mm));
  const [dpi, setDpi] = React.useState<number>(600);
  const chooseJournal = (id: string) => {
    const j = JOURNALS.find((x) => x.id === id) ?? JOURNALS[0];
    localStorage.setItem("finch.journal", j.id);
    setJournalId(j.id);
    setSize(String(j.widths[0].mm));
    setDpi((d) => (d < j.dpi ? j.dpi : j.maxDpi && d > j.maxDpi ? j.maxDpi : d));
  };
  const [compression, setCompression] = React.useState<TiffCompression>("lzw");
  const [results, setResults] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const preset = size === "actual" ? undefined : { widthMm: Number(size) };
  const project = useStore((st) => st.project);
  const [issues, setIssues] = React.useState<FigureIssue[] | null>(null);
  const vector = kind === "pdf" || kind === "svg";
  React.useEffect(() => {
    if (kind === "pptx" || kind === "docx") return setIssues(null);
    let live = true;
    import("../lib/dataActions").then((m) => {
      const pic = m.targetPictures(project, target)[0];
      if (live) setIssues(pic ? checkFigure(pic.svg, journal, preset?.widthMm ?? null, vector ? undefined : dpi) : null);
    });
    return () => {
      live = false;
    };
  }, [project, target, journal, size, dpi, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const graph = target.kind === "graph" ? findGraph(project, target.graphId) : undefined;
  const fit = async () => {
    if (!graph) return;
    const m = await import("../lib/dataActions");
    const widthMm = preset?.widthMm ?? journal.widths[0].mm;
    const measure = (f: typeof graph.format) => {
      const q = structuredClone(useStore.getState().project);
      const g = q.graphs.find((x) => x.id === graph.id)!;
      g.format = f;
      return svgSize(m.graphPicture(q, graph.id)!.svg);
    };
    const f = fitFormat(graph, widthMm, targetTextPt(journal), measure, journal.maxHeightMm, journal.maxFontPt);
    useStore.getState().apply((d) => {
      const g = d.graphs.find((x) => x.id === graph.id);
      if (g) g.format = f;
    });
    setSize("actual");
  };
  const raster = kind === "png" || kind === "tiff";
  const go = async () => {
    setBusy(true);
    try {
      const m = await import("../lib/dataActions");
      if (kind === "pptx") await m.exportPowerPoint(target);
      else if (kind === "docx") await m.exportWord(target, { results });
      else await m.exportPictures(target, { format: kind, widthMm: preset?.widthMm ?? null, dpi, compression });
      onClose();
    } finally {
      setBusy(false);
    }
  };
  const layout = useStore((st) => (target.kind === "layout" ? findLayout(st.project, target.layoutId) : undefined));
  const nPages = layout ? pageCount(layout) : 1;
  const what = target.kind === "graph" ? "the graph" : target.kind === "layout" ? "the layout (every page)" : "every graph";
  return (
    <Modal
      title="Export"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={go}>
            {busy ? "Exporting…" : "Export…"}
          </button>
        </>
      }
    >
      <div className="p-4 text-[12.5px]">
        <p className="mb-2 text-[#546e7a]">Exports {what}.</p>
        <Field label="Format">
          <Select
            value={kind}
            onChange={setKind}
            options={[
              { value: "tiff", label: "TIFF image" },
              { value: "png", label: "PNG image" },
              { value: "pdf", label: "PDF (vector)" },
              { value: "svg", label: "SVG (vector)" },
              { value: "pptx", label: "PowerPoint (.pptx)" },
              { value: "docx", label: "Word (.docx)" },
            ]}
            width={200}
          />
        </Field>
        {kind !== "pptx" && kind !== "docx" && (
          <>
            <Field label="Journal">
              <Select value={journal.id} onChange={chooseJournal} options={JOURNALS.map((j) => ({ value: j.id, label: j.name }))} width={200} />
            </Field>
            <Field label="Figure width">
              <Select value={size} onChange={setSize} options={[{ value: "actual", label: "As drawn in Finch" }, ...journal.widths.map((p) => ({ value: String(p.mm), label: p.label }))]} width={200} />
            </Field>
          </>
        )}
        {raster && (
          <Field label="Resolution">
            <Select value={dpi} onChange={setDpi} options={JOURNAL_DPIS.map((d) => ({ value: d, label: `${d} dpi` }))} width={200} />
          </Field>
        )}
        {kind === "tiff" && (
          <Field label="Compression">
            <Select value={compression} onChange={setCompression} options={[{ value: "lzw", label: "LZW (lossless, smaller)" }, { value: "none", label: "None" }]} width={200} />
          </Field>
        )}
        {kind === "docx" && <Check label="Also add the analysis results as tables" checked={results} onChange={setResults} />}
        {raster && preset && (
          <p className="mt-2 text-[11.5px] text-[#607d8b]">
            {preset.widthMm} mm wide at {dpi} dpi = {Math.round((preset.widthMm / 25.4) * dpi)} pixels across. Text and lines scale with the figure.
          </p>
        )}
        {nPages > 1 && kind !== "pptx" && kind !== "docx" && (
          <p className="mt-2 text-[11.5px] text-[#607d8b]">
            {kind === "pdf" ? `One PDF with ${nPages} pages.` : `${nPages} files, one per page: the name you choose, then the same name ending in -p2${nPages > 2 ? ` to -p${nPages}` : ""}.`}
          </p>
        )}
        {issues && (
          <div className="mt-3 rounded border border-sp-border bg-[#f8fafc] p-2">
            <div className="mb-1 flex items-center">
              <span className="font-semibold">Figure check: {journal.name}</span>
              {graph && issues.some((i) => i.level !== "ok" && /text|line|tall/i.test(i.text)) && (
                <button className="btn ml-auto h-[22px] !px-2" onClick={fit} title="Resize the graph so it is drawn at this width, with text and lines at the journal's sizes">
                  Fit text and lines
                </button>
              )}
            </div>
            <ul className="space-y-0.5 text-[11.5px]" aria-label="Figure check">
              {issues.map((i, k) => (
                <li key={k} className="flex items-start gap-1.5">
                  {i.level === "ok" ? <CheckCircle2 size={13} className="mt-[1px] shrink-0 text-[#2e7d32]" /> : i.level === "warning" ? <AlertTriangle size={13} className="mt-[1px] shrink-0 text-[#b26a00]" /> : <XCircle size={13} className="mt-[1px] shrink-0 text-[#c62828]" />}
                  <span>{i.text}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-[10.5px] text-[#7a8796]">
              {journal.unconfirmed ? "Based on published summaries of the guidelines; " : ""}Requirements change: check the journal's current instructions{/^https?:/.test(journal.source) ? ` (${journal.source.replace(/^https?:\/\//, "")})` : ""}.
            </p>
          </div>
        )}
        {kind === "pptx" && <p className="mt-2 text-[11.5px] text-[#607d8b]">One slide per graph or page: a 300-dpi picture that also carries the vector drawing.</p>}
      </div>
    </Modal>
  );
}
