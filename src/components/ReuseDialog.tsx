import React from "react";
import { Modal, Select, TextInput, TableIcon } from "./common";
import { useStore } from "../store/project";
import { commitPendingEdits } from "../lib/editing";
import { notify, promptSaveChanges } from "../lib/actions";
import { openFile } from "../lib/io";
import { isExcelName, readWorkbook, sheetRows, textRows, workbookSheets } from "../lib/importer";
import { parseTableCsv } from "../lib/templates";
import { reuseProject, type ReuseChoice } from "../lib/reuse";

/**
 * Reuse this project on new data: every analysis, graph and layout is kept, and each table is kept, emptied
 * for new values, or filled from a file. The result is a new, unsaved project; the original file is untouched.
 */
export function ReuseDialog({ onClose }: { onClose: () => void }) {
  const p = useStore((s) => s.project);
  const tables = p.tables.filter((t) => !t.derived);
  const [choices, setChoices] = React.useState<Record<string, ReuseChoice>>(() => Object.fromEntries(tables.map((t) => [t.id, { mode: "clear" } as ReuseChoice])));
  const [name, setName] = React.useState(`${p.name} (new data)`);
  const choose = async (id: string, mode: string) => {
    if (mode !== "file") return setChoices({ ...choices, [id]: { mode } as ReuseChoice });
    const t = tables.find((x) => x.id === id)!;
    const f = await openFile([{ name: "Data (CSV, TSV, Excel)", extensions: ["csv", "tsv", "txt", "xlsx", "xls"] }], true);
    if (!f?.bytes) return;
    try {
      let rows: string[][];
      if (isExcelName(f.name)) {
        const wb = readWorkbook(f.bytes);
        rows = sheetRows(wb, workbookSheets(wb)[0]);
      } else rows = textRows(f.bytes, { encoding: "auto", delimiter: "auto" }).rows;
      const content = parseTableCsv(rows, t.kind);
      if (!content.datasets.length) throw new Error("no data columns were found");
      setChoices({ ...choices, [id]: { mode: "file", content, fileName: f.name } });
    } catch (e) {
      notify(`Couldn't read ${f.name}: ${(e as Error).message}`);
    }
  };
  const summary = (id: string): string => {
    const c = choices[id];
    const t = tables.find((x) => x.id === id)!;
    if (c.mode === "keep") return "Keeps its values.";
    if (c.mode === "clear") return `Values emptied, ready for new ones; titles${t.kind === "xy" ? ", X values" : ""} and row titles stay.`;
    const titles = c.content.datasets.map((d) => d.title);
    const matched = t.datasets.filter((d) => titles.includes(d.title)).map((d) => d.title);
    const added = titles.filter((x) => !t.datasets.some((d) => d.title === x));
    const missing = t.datasets.filter((d) => !titles.includes(d.title)).map((d) => d.title);
    return [
      `${c.fileName}: ${c.content.nRows} rows, ${titles.length} data sets.`,
      matched.length ? `Matched by title: ${matched.join(", ")}.` : "",
      added.length ? `New: ${added.join(", ")}.` : "",
      missing.length ? `Not in the file${matched.length ? "" : " (filled by position)"}: ${missing.join(", ")}.` : "",
      c.content.ignored.count ? `${c.content.ignored.count} cells with text will be blank.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  };
  const create = async () => {
    commitPendingEdits();
    const next = reuseProject(useStore.getState().project, choices, name.trim() || "Untitled");
    if (!(await promptSaveChanges("starting the project with new data"))) return;
    useStore.getState().load(next, null);
    onClose();
    notify(`“${next.name}” is ready: ${next.analyses.length} analyses and ${next.graphs.length} graphs will update as you enter the new data. Save it under a new name.`);
  };
  return (
    <Modal
      title="Reuse this project with new data"
      onClose={onClose}
      width={680}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={create}>
            Create the new project
          </button>
        </>
      }
    >
      <div className="space-y-3 p-4 text-[12.5px]">
        <p className="text-[#546e7a]">
          Makes a new, unsaved project with the same analyses, graphs, layouts and notes, so a repeated experiment is analyzed and drawn exactly like this one. The current file is not changed.
        </p>
        <div className="flex items-center gap-2">
          <span className="w-[110px]">New project name</span>
          <TextInput label="New project name" value={name} onChange={setName} width={320} />
        </div>
        <div className="divide-y divide-[#eef1f5] rounded border border-sp-border">
          {tables.map((t) => (
            <div key={t.id} className="flex items-start gap-2 px-2 py-1.5">
              <TableIcon kind={t.kind} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{t.name}</div>
                <div className="text-[11.5px] text-[#607d8b]">{summary(t.id)}</div>
              </div>
              <Select
                label={`What to do with ${t.name}`}
                value={choices[t.id].mode === "file" ? "file" : choices[t.id].mode}
                onChange={(v: string) => void choose(t.id, v)}
                options={[
                  { value: "clear", label: "Empty it" },
                  { value: "file", label: "Fill from a file…" },
                  { value: "keep", label: "Keep the values" },
                ]}
                width={150}
              />
            </div>
          ))}
        </div>
        {p.tables.some((t) => t.derived) && <p className="text-[11.5px] text-[#607d8b]">Calculated tables follow their source tables.</p>}
        <p className="text-[11.5px] text-[#607d8b]">Files are matched to the table by data-set titles (the same layout as Share ▸ Data table as CSV, or a blank template).</p>
      </div>
    </Modal>
  );
}
