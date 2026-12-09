import React from "react";
import { Modal, Select, TextInput } from "./common";
import { flushChanges, logRows, useChangeLog, type ChangeEntry } from "../lib/changeLog";
import { rowsToCsv, saveFile } from "../lib/io";
import { useStore } from "../store/project";

const KIND_LABEL: Record<ChangeEntry["kind"], string> = { data: "Data", analysis: "Analysis", graph: "Graph", project: "Project" };
const KIND_COLOR: Record<ChangeEntry["kind"], string> = { data: "#1565c0", analysis: "#6a1b9a", graph: "#2e7d32", project: "#607d8b" };

/** The project's change history: every edit with its time, newest first; data edits list old → new values. */
export function ChangeHistory({ onClose }: { onClose: () => void }) {
  React.useEffect(() => flushChanges(), []);
  const entries = useChangeLog((s) => s.entries);
  const name = useStore((s) => s.project.name);
  const [kind, setKind] = React.useState<"all" | ChangeEntry["kind"]>("all");
  const [q, setQ] = React.useState("");
  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return entries
      .map((e, i) => ({ e, i }))
      .filter(({ e }) => (kind === "all" || e.kind === kind) && (!needle || e.what.toLowerCase().includes(needle) || (e.details ?? []).some((d) => d.toLowerCase().includes(needle))))
      .reverse();
  }, [entries, kind, q]);
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });
  const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  let lastDay = "";
  return (
    <Modal
      title="Change history"
      onClose={onClose}
      width={720}
      footer={
        <>
          <span className="mr-auto self-center text-[11.5px] text-[#7a8796]">
            {entries.length} change{entries.length === 1 ? "" : "s"} recorded · saved with the project
          </span>
          <button className="btn" disabled={!entries.length} onClick={() => saveFile(rowsToCsv(logRows(entries)), `${name} history.csv`, [{ name: "CSV", extensions: ["csv"] }], "text/csv")}>
            Export as CSV…
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="p-4 text-[12.5px]">
        <p className="mb-2 text-[#546e7a]">Every change to this project, newest first. Undoing a change adds an entry rather than erasing one, so the record stays complete. Changed values are listed with their old and new values.</p>
        <div className="mb-2 flex items-center gap-2">
          <Select
            label="Show"
            value={kind}
            onChange={setKind}
            options={[{ value: "all", label: "All changes" }, ...(Object.keys(KIND_LABEL) as ChangeEntry["kind"][]).map((k) => ({ value: k, label: `${KIND_LABEL[k]} only` }))]}
            width={150}
          />
          <TextInput value={q} onChange={setQ} placeholder="Search (a table, a cell like “B row 3”, a value…)" width={340} />
        </div>
        <div className="max-h-[440px] overflow-auto rounded border border-sp-border" role="log" aria-label="Change history">
          {!shown.length && <div className="p-4 text-center text-[#7a8796]">{entries.length ? "No change matches." : "No changes yet. Edits made from now on are recorded here."}</div>}
          {shown.map(({ e, i }) => {
            const d = day(e.time);
            const head = d !== lastDay ? ((lastDay = d), <div className="sticky top-0 bg-[#eef2f7] px-2 py-0.5 text-[11px] font-semibold text-[#546e7a]">{d}</div>) : null;
            return (
              <React.Fragment key={i}>
                {head}
                <div className="flex gap-2 border-b border-[#eef1f5] px-2 py-1">
                  <span className="w-[84px] shrink-0 whitespace-nowrap tabular-nums text-[#7a8796]">{time(e.time)}</span>
                  <span className="w-[58px] shrink-0 text-[11px] font-semibold" style={{ color: KIND_COLOR[e.kind] }}>
                    {KIND_LABEL[e.kind]}
                  </span>
                  <div className="min-w-0">
                    <div>{e.what}</div>
                    {e.details?.length ? <div className="text-[11px] text-[#607d8b]">{e.details.join(" · ")}</div> : null}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
