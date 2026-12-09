/** Methods paragraph for a paper, written from the project's analyses and graphs. */
import React from "react";
import { Copy } from "lucide-react";
import { Modal } from "./common";
import { useStore } from "../store/project";
import { methodsText } from "../lib/methods";

export function MethodsDialog({ onClose, analysisId }: { onClose: () => void; analysisId?: string }) {
  const project = useStore((s) => s.project);
  const [onlyOne, setOnlyOne] = React.useState(!!analysisId);
  const m = React.useMemo(() => methodsText(project, onlyOne && analysisId ? [analysisId] : undefined), [project, onlyOne, analysisId]);
  const full = m.references.length ? `${m.paragraph}\n\nReferences\n${m.references.map((r, i) => `${i + 1}. ${r}`).join("\n")}` : m.paragraph;
  const copy = (text: string, what: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    window.dispatchEvent(new CustomEvent("op-toast", { detail: `Copied ${what}` }));
  };
  const name = analysisId ? project.analyses.find((a) => a.id === analysisId)?.name : undefined;
  return (
    <Modal
      title="Methods paragraph"
      onClose={onClose}
      width={680}
      footer={
        <>
          <button className="btn" onClick={() => copy(m.paragraph, "the paragraph")}>
            <Copy size={12} className="mr-1 inline" /> Copy paragraph
          </button>
          <button className="btn" onClick={() => copy(full, "the paragraph and references")}>
            Copy with references
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="p-4 text-[12.5px]">
        <p className="mb-2 text-[#546e7a]">
          A draft of the statistics section of your methods, written from {onlyOne && name ? `“${name}”` : "every analysis and graph in this project"}. Check it against what you did, and add what Finch can't know (sample-size planning, randomization, blinding,
          how many experiments were repeated).
        </p>
        {analysisId && (
          <label className="mb-2 flex items-center gap-2">
            <input type="checkbox" checked={onlyOne} onChange={(e) => setOnlyOne(e.target.checked)} />
            Only this analysis
          </label>
        )}
        <div className="selectable rounded border border-sp-border bg-[#f8fafc] p-3 leading-relaxed text-[#1d2b3a]">{m.paragraph}</div>
        {m.references.length > 0 && (
          <>
            <div className="mb-1 mt-3 font-semibold text-[#22385a]">References</div>
            <ol className="selectable list-decimal pl-5 text-[11.5px] leading-snug text-[#33475b]">
              {m.references.map((r) => (
                <li key={r} className="mb-0.5">
                  {r}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </Modal>
  );
}
