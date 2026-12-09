/** "Which test should I use?": answer a few questions, get an analysis and the table it needs. */
import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Modal } from "./common";
import { useStore } from "../store/project";
import { GUIDE, type GuideResult } from "../lib/testGuide";
import { ANALYSES } from "../lib/analyses";
import { TABLE_KIND_LABEL, newTable } from "../lib/factory";
import { addTable } from "../lib/actions";
import { nextTableName } from "./WelcomeModal";

export function TestGuide({ onClose }: { onClose: () => void }) {
  const [path, setPath] = React.useState<Array<{ q: string; a: number }>>([]);
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const step = path.length ? GUIDE[path[path.length - 1].q].answers[path[path.length - 1].a].next : "start";
  const result = typeof step === "string" ? null : step;
  const q = typeof step === "string" ? GUIDE[step] : null;
  const choose = (a: number) => setPath([...path, { q: q!.id, a }]);
  return (
    <Modal
      title="Which test should I use?"
      onClose={onClose}
      width={600}
      footer={
        <>
          {path.length > 0 && (
            <button className="btn mr-auto" onClick={() => setPath(path.slice(0, -1))}>
              <ChevronLeft size={12} className="mr-0.5 inline" /> Back
            </button>
          )}
          {path.length > 0 && (
            <button className="btn" onClick={() => setPath([])}>
              Start over
            </button>
          )}
          <button className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="p-4 text-[12.5px]">
        {path.length > 0 && (
          <ol className="mb-3 space-y-0.5 text-[11.5px] text-[#607d8b]">
            {path.map((p, i) => (
              <li key={i}>
                <button className="text-left hover:underline" title="Go back to this question" onClick={() => setPath(path.slice(0, i))}>
                  {GUIDE[p.q].question} <span className="font-medium text-[#22385a]">{GUIDE[p.q].answers[p.a].label}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {q && (
          <>
            <div className="mb-2 text-[14px] font-semibold text-[#1d3557]">{q.question}</div>
            {q.help && <p className="mb-2 text-[11.5px] leading-snug text-[#546e7a]">{q.help}</p>}
            <div className="flex flex-col gap-1.5">
              {q.answers.map((a, i) => (
                <button key={i} className="group flex items-center rounded border border-sp-border bg-white px-3 py-2 text-left hover:border-[#8fb3dc] hover:bg-[#f3f8fd]" onClick={() => choose(i)}>
                  <span className="flex-1">
                    <span className="block font-medium text-[#22385a]">{a.label}</span>
                    {a.hint && <span className="block text-[11.5px] text-[#7a8796]">{a.hint}</span>}
                  </span>
                  <ChevronRight size={14} className="text-[#a3afbc] group-hover:text-[#2f6db5]" />
                </button>
              ))}
            </div>
          </>
        )}
        {result && <Recommendation r={result} tableKind={selection?.type === "table" ? project.tables.find((t) => t.id === selection.id)?.kind : undefined} tableId={selection?.type === "table" ? selection.id : undefined} onDone={onClose} />}
      </div>
    </Modal>
  );
}

function Recommendation({ r, tableKind, tableId, onDone }: { r: GuideResult; tableKind?: string; tableId?: string; onDone: () => void }) {
  const info = ANALYSES.find((a) => a.type === r.analysis)!;
  const fits = !!tableKind && info.kinds.includes(tableKind as never);
  const { setDialog } = useStore.getState();
  const newOne = () => {
    const t = newTable(r.table, { name: nextTableName(useStore.getState().project.tables.map((x) => x.name)) });
    addTable(t, true);
    onDone();
    window.dispatchEvent(new CustomEvent("op-toast", { detail: `Enter your data, then choose Analyze ▸ ${info.label}` }));
  };
  return (
    <div className="rounded border border-[#cfe0d2] bg-[#f3faf4] p-3">
      <div className="text-[11.5px] uppercase tracking-wide text-[#5b7a62]">Suggested analysis</div>
      <div className="mb-1 text-[15px] font-semibold text-[#1f3d26]">{info.label}</div>
      <p className="mb-2 leading-snug text-[#2c4a33]">{r.why}</p>
      <p className="mb-2 text-[11.5px] text-[#456a4e]">
        Enter the data in a <b>{TABLE_KIND_LABEL[r.table]}</b> table{info.kinds.length > 1 ? ` (it also works on ${info.kinds.filter((k) => k !== r.table).map((k) => TABLE_KIND_LABEL[k]).join(", ")} tables)` : ""}.
        {r.also?.length ? ` Also useful: ${r.also.map((a) => ANALYSES.find((x) => x.type === a)?.label).join(", ")}.` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        {fits && tableId && (
          <button className="btn btn-primary" onClick={() => (onDone(), setDialog({ kind: "analyze", tableId, preset: r.analysis }))}>
            Analyze the selected table this way…
          </button>
        )}
        <button className={fits ? "btn" : "btn btn-primary"} onClick={newOne}>
          New {TABLE_KIND_LABEL[r.table]} table
        </button>
      </div>
    </div>
  );
}
