import React from "react";
import { Check, Field, Modal, Select } from "./common";
import { JOURNAL_DPIS, JOURNAL_WIDTHS } from "../lib/export";
import type { ExportTarget, PictureFormat } from "../lib/dataActions";
import type { TiffCompression } from "../lib/tiff";
import { useStore, findLayout } from "../store/project";
import { pageCount } from "./LayoutPage";

export type { ExportTarget };

type Kind = PictureFormat | "pptx" | "docx";

/** Export options: format (PNG, TIFF, SVG, PDF, PowerPoint, Word), journal figure width and resolution. */
export function ExportDialog({ target, onClose }: { target: ExportTarget; onClose: () => void }) {
  const [kind, setKind] = React.useState<Kind>("tiff");
  const [size, setSize] = React.useState<string>("single");
  const [dpi, setDpi] = React.useState<number>(600);
  const [compression, setCompression] = React.useState<TiffCompression>("lzw");
  const [results, setResults] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const preset = JOURNAL_WIDTHS.find((p) => p.id === size);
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
      width={460}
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
          <Field label="Figure width">
            <Select value={size} onChange={setSize} options={[{ value: "actual", label: "As drawn in Finch" }, ...JOURNAL_WIDTHS.map((p) => ({ value: p.id, label: p.label }))]} width={200} />
          </Field>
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
        {kind === "pptx" && <p className="mt-2 text-[11.5px] text-[#607d8b]">One slide per graph or page: a 300-dpi picture that also carries the vector drawing.</p>}
      </div>
    </Modal>
  );
}
